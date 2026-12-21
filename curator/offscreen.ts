import {
  buildBackstageOffscreenInput,
  computeProductionStateDigest,
  extractCuratorChatTurns,
} from "./isolation";
import type {
  BackstageOffscreenInput,
  BrainReunionCandidate,
  CharacterPresenceState,
  CuratorSourceBundle,
  DerivedOffscreenActorEvidence,
  DerivedOffscreenContextReport,
  OffscreenAttentionDecision,
  OffscreenEcologyStore,
  OffscreenEvolutionItem,
  OffscreenSimulationRun,
  ProductionIsolationReceipt,
} from "./types";

function slugify(prefix: string, raw: string): string {
  let h = 2166136261;
  for (let i = 0; i < raw.length; i++) {
    h ^= raw.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `${prefix}_${(h >>> 0).toString(36)}`;
}

/**
 * Evidence-grounded offscreen context extractor for real production `NdeV5State` + `chat`
 * (including imported `NdeEvalSnapshotV1`).
 *
 * Strictly separates TWO orthogonal dimensions:
 * 1) Archived material richness (`materialReadiness`: characterArcs, relationNotes, facts, clocks, hardLedgers)
 * 2) Physical presence & current whereabouts (`presenceAssessment`, `whereaboutsKnown`)
 *
 * Hard Architectural Rules (Round-3 Audit):
 * - NEVER infers offscreen status from floor count (e.g. "4 floors unseen = offscreen")!
 * - NEVER assumes bare name mention in chat prose proves the character is physically onstage!
 * - Allows `"explicitly_onstage"`, `"explicitly_offscreen"`, `"recently_mentioned"`, and `"unknown"`.
 * - NEVER invents character goals, blind spots, or resources!
 */
export function deriveOffscreenContextFromSnapshot(
  source: CuratorSourceBundle
): DerivedOffscreenContextReport {
  const macro = source.state.macro;
  const micro = source.state.micro;
  const turns = extractCuratorChatTurns(source.chat);
  const baseFloor =
    turns.length > 0 ? turns[turns.length - 1].floor : Math.max(0, micro.lastSyncedFloor || 0);
  const userNorm = source.userName.trim().toLowerCase();

  const isPlayerName = (raw: string): boolean => {
    const low = raw.trim().toLowerCase();
    return !low || low === userNorm || low === "玩家" || low === "主角" || low === "pc" || low === "你";
  };

  interface ActorAccumulator {
    name: string;
    firstMentionedFloor: number;
    lastMentionedFloor: number;
    hasTextOrFactMention: boolean;
    arcNotes: string[];
    relationNotes: string[];
    factSummaries: string[];
    clockTitles: string[];
    hardLedgerTitles: string[];
  }

  const accMap = new Map<string, ActorAccumulator>();
  const ensure = (
    rawName: string,
    floor: number,
    fromTextOrFact: boolean
  ): ActorAccumulator | null => {
    const name = rawName.trim();
    if (isPlayerName(name)) return null;
    const existing = accMap.get(name);
    if (existing) {
      if (fromTextOrFact) {
        existing.firstMentionedFloor = existing.hasTextOrFactMention
          ? Math.min(existing.firstMentionedFloor, floor)
          : floor;
        existing.lastMentionedFloor = existing.hasTextOrFactMention
          ? Math.max(existing.lastMentionedFloor, floor)
          : floor;
        existing.hasTextOrFactMention = true;
      }
      return existing;
    }
    const created: ActorAccumulator = {
      name,
      firstMentionedFloor: fromTextOrFact ? floor : 0,
      lastMentionedFloor: fromTextOrFact ? floor : 0,
      hasTextOrFactMention: fromTextOrFact,
      arcNotes: [],
      relationNotes: [],
      factSummaries: [],
      clockTitles: [],
      hardLedgerTitles: [],
    };
    accMap.set(name, created);
    return created;
  };

  const allFacts = [
    ...(Array.isArray(macro.dormantFacts) ? macro.dormantFacts : []),
    ...(Array.isArray(micro.recentFacts) ? micro.recentFacts : []),
  ];

  for (const f of allFacts) {
    if (!f || !f.fact) continue;
    for (const ent of f.involvedEntities || []) {
      const a = ensure(ent, f.floor, true);
      if (a && a.factSummaries.length < 4 && !a.factSummaries.includes(f.fact)) {
        a.factSummaries.push(`[F${f.floor}] ${f.fact}`);
      }
    }
  }

  for (const rn of macro.relationNotes || []) {
    if (!rn || !rn.subject) continue;
    const a = ensure(rn.subject, rn.floor, true);
    if (a && !a.relationNotes.includes(rn.note)) {
      a.relationNotes.push(`[F${rn.floor}${rn.status === "superseded" ? "·旧" : ""}] ${rn.note}`);
    }
  }

  for (const arc of macro.characterArcs || []) {
    if (!arc || !arc.name) continue;
    const a = accMap.get(arc.name.trim()) ?? ensure(arc.name, 0, false);
    if (!a) continue;
    const note = [
      arc.armor ? `外在盔甲：${arc.armor}` : "",
      arc.fracture ? `内在裂隙：${arc.fracture}` : "",
      arc.shiftEvidence ? `近期变化依据：${arc.shiftEvidence}` : "",
      arc.nextCatalyst ? `幕后催化：${arc.nextCatalyst}` : "",
    ]
      .filter(Boolean)
      .join("；");
    if (note && !a.arcNotes.includes(note)) {
      a.arcNotes.push(note);
    }
  }

  // Record factual chat mentions strictly as mention telemetry (NEVER ruling physical onstage presence!)
  for (const t of turns) {
    if (t.sourceKind !== "chat_prose") continue;
    for (const a of accMap.values()) {
      if (t.prose.includes(a.name)) {
        a.firstMentionedFloor = a.hasTextOrFactMention
          ? Math.min(a.firstMentionedFloor, t.floor)
          : t.floor;
        a.lastMentionedFloor = a.hasTextOrFactMention
          ? Math.max(a.lastMentionedFloor, t.floor)
          : t.floor;
        a.hasTextOrFactMention = true;
      }
    }
  }

  const activeClocks = (macro.clocks || []).filter((c) => c.status === "ticking");
  const activeHardLedgers = (macro.hardLedgers || []).filter((h) => h.status === "active");

  for (const a of accMap.values()) {
    for (const clk of activeClocks) {
      const blob = `${clk.title} ${clk.onstage_sign} ${clk.secret_consequence} ${clk.spilloverHint || ""}`;
      if (blob.includes(a.name)) {
        a.clockTitles.push(`${clk.title}（${clk.progress}/${clk.maxSteps}）`);
      }
    }
    for (const hl of activeHardLedgers) {
      const partyMatch = (hl.parties || []).some((p) => p.includes(a.name) || a.name.includes(p));
      const textMatch = `${hl.title} ${hl.onstageBoundary} ${hl.backstageVerdict || ""}`.includes(a.name);
      if (partyMatch || textMatch) {
        a.hardLedgerTitles.push(hl.title);
      }
    }
  }

  const actors: DerivedOffscreenActorEvidence[] = Array.from(accMap.values())
    .map((a) => {
      const floorsSinceLastMention = a.hasTextOrFactMention
        ? Math.max(0, baseFloor - a.lastMentionedFloor)
        : baseFloor;
      const missingInformation: string[] = [];

      if (a.arcNotes.length === 0) {
        missingInformation.push("缺少该人物的独立弧光/内在动机记录（characterArcs 为空）");
      }
      if (a.relationNotes.length === 0) {
        missingInformation.push("缺少该人物与主角的关系分寸注记（relationNotes 无条目）");
      }
      if (a.clockTitles.length === 0 && a.hardLedgerTitles.length === 0) {
        missingInformation.push("未绑定活跃世界时钟或硬底账约束，缺乏明确的外部期限/筹码依据");
      }
      if (a.factSummaries.length === 0) {
        missingInformation.push("事实账中缺少该人物的落地事件依据");
      }

      // Presence & whereabouts are strictly separated from archived material richness!
      // Production NdeV5State has no structured physical-presence field, so deterministic extraction
      // NEVER guesses `explicitly_offscreen` from floor count and NEVER assumes name mention = onstage!
      const presenceAssessment: CharacterPresenceState = a.hasTextOrFactMention
        ? "recently_mentioned"
        : "unknown";
      const presenceRationale = a.hasTextOrFactMention
        ? `最近在 F${a.lastMentionedFloor} 文本或记录中出现提及（距今 ${floorsSinceLastMention} 楼）；仅凭姓名出现不能断定人仍在现场，亦不按未出现楼层数推断离场。`
        : "现有状态账仅含背景/弧光条目，缺少明确的在场、离场或近期文本提及记录。";
      const whereaboutsKnown = false;
      missingInformation.push(
        "缺少明确在场/离场与当前下落依据（需由正文处境或后续模型结合剧情判断，不按楼层数裁决）"
      );

      let materialReadiness: DerivedOffscreenActorEvidence["materialReadiness"] =
        "insufficient_materials";
      const evidenceDimensions =
        (a.arcNotes.length > 0 ? 1 : 0) +
        (a.relationNotes.length > 0 ? 1 : 0) +
        (a.factSummaries.length > 0 ? 1 : 0) +
        (a.clockTitles.length > 0 || a.hardLedgerTitles.length > 0 ? 1 : 0);

      if (evidenceDimensions >= 3) {
        materialReadiness = "rich_materials";
      } else if (evidenceDimensions >= 2) {
        materialReadiness = "partial_materials";
      }

      return {
        id: slugify("DRV_ACT", a.name),
        name: a.name,
        firstMentionedFloor: a.firstMentionedFloor,
        lastMentionedFloor: a.lastMentionedFloor,
        floorsSinceLastMention,
        presenceAssessment,
        presenceRationale,
        whereaboutsKnown,
        evidencedArcNotes: a.arcNotes,
        evidencedRelationNotes: a.relationNotes,
        evidencedFactSummaries: a.factSummaries,
        linkedClockTitles: a.clockTitles,
        linkedHardLedgerTitles: a.hardLedgerTitles,
        missingInformation,
        materialReadiness,
      };
    })
    .sort((a, b) => {
      const rank = { rich_materials: 0, partial_materials: 1, insufficient_materials: 2 };
      return rank[a.materialReadiness] - rank[b.materialReadiness] || b.lastMentionedFloor - a.lastMentionedFloor;
    });

  const globalMissingInformation: string[] = [];
  if (!micro.inWorldTimeAnchor?.trim()) {
    globalMissingInformation.push("缺少故事内明确时间锚点（inWorldTimeAnchor 为空），难以校准真实流逝时间。");
  }
  if ((macro.characterArcs || []).length === 0) {
    globalMissingInformation.push("当前快照未携带 characterArcs，人物独立目标与内在张力需等待模型从正文归纳或人工补充。");
  }
  if (actors.length === 0) {
    globalMissingInformation.push("当前快照未提取出任何非主角实体，无法进行场外生态推演。");
  } else {
    globalMissingInformation.push("当前生产状态账不含结构化在场/离场位置字段，各人物实际下落与是否在场需待模型结合上下文判断。");
  }

  const richCount = actors.filter((a) => a.materialReadiness === "rich_materials").length;
  const partialCount = actors.filter((a) => a.materialReadiness === "partial_materials").length;
  const confirmedOffscreenCount = actors.filter((a) => a.whereaboutsKnown).length;

  let overallReadiness: DerivedOffscreenContextReport["overallReadiness"] =
    "insufficient_cannot_simulate";
  let summaryReason = "";

  if (richCount > 0 && confirmedOffscreenCount > 0) {
    overallReadiness = "grounded_ready";
    summaryReason = `已提取 ${actors.length} 位人物材料（${richCount} 位材料较充分，${confirmedOffscreenCount} 位下落明确），可供未来模型推演。`;
  } else if (richCount > 0) {
    overallReadiness = "materials_ready_whereabouts_pending";
    summaryReason = `已从生产状态账提取 ${actors.length} 位人物（${richCount} 位归档材料较充分），但当前物理在场/离场状态均未由确定性字段证实（不按未出现楼层数猜测离场），推演前须由上下文或模型先确认实际处境与时间跨度。`;
  } else if (partialCount > 0) {
    overallReadiness = "partial_gaps";
    summaryReason = `已提取 ${actors.length} 位人物（${partialCount} 位具备部分归档材料），且普遍缺少明确下落与时间依据；未来模型推演须受限于缺口并允许保守留白。`;
  } else {
    overallReadiness = "insufficient_cannot_simulate";
    summaryReason = `当前快照缺乏足够的场外人物材料与处境依据（${actors.length} 位实体均未达推演门槛），系统诚实判定为「依据不足，暂不推演」。`;
  }

  return {
    baseFloor,
    inWorldTimeAnchor: micro.inWorldTimeAnchor || "",
    overallReadiness,
    summaryReason,
    actors,
    activeClocksCount: activeClocks.length,
    activeHardLedgersCount: activeHardLedgers.length,
    globalMissingInformation,
  };
}

export function createInitialOffscreenStore(source: CuratorSourceBundle): OffscreenEcologyStore {
  return {
    schemaVersion: "curator_offscreen_v3",
    chatBindingKey: source.chatBindingKey,
    derivedEvidence: deriveOffscreenContextFromSnapshot(source),
    demoActors: source.demoOffscreenActors ? [...source.demoOffscreenActors] : [],
    runs: [],
    reunionCandidates: [],
  };
}

/**
 * Builds the authorized Track B backstage prompt for future Curator model evaluation.
 */
export function buildOffscreenEcologyPrompt(input: BackstageOffscreenInput): {
  systemPrompt: string;
  userPrompt: string;
} {
  const systemPrompt = [
    "你是 NDE V5.4「场外生态推演官（Track B · Isolated Backstage World Simulator）」。",
    "本通道与玩家侧世界绘卷物理隔离。你的输出仅保存在幕后隔离草稿区，严禁直接写回生产 recentFacts / MacroBoard / Brain / Sync / @D0。",
    "",
    "【核心原则】",
    "1. 你推演的是“曾经遇见的人在离开玩家视野后过着自己的人生”，而不是“专门围绕主角演戏的后台剧本”。",
    "2. 严禁按“多少楼未出现”裁决离场，也严禁仅凭名字被提及就假定人物仍在现场；必须先结合实际处境、告别/转场事实与时间条件判断人物是否确实处于场外。",
    "3. 严禁套用任何机械天数公式；一切变化必须有真实人物动机、资源、信息盲区与世界状态的因果依据。",
    "4. 若某个角色的独立目标、实际去向或时间流逝依据不足，必须诚实输出 `insufficient_info`（暂不推演），严禁凭空编造人物设定。",
    "5. 若某条场外变化适合未来重逢，只生成隔离区 `BrainReunionCandidate` 草案，保留玩家真实的介入、交锋或善后入口。",
  ].join("\n");

  const clocksText =
    input.activeClocks
      .map(
        (c) =>
          `- [${c.id}] ${c.title}（${c.progress}/${c.maxSteps} · ${c.status}）| 台面征兆：${c.onstageSign} | 幕后后果：${c.secretConsequence}`
      )
      .join("\n") || "（无活跃时钟）";

  const derivedActorsText =
    input.derivedEvidence.actors
      .map(
        (a) =>
          `- ${a.name}（最近提及 F${a.lastMentionedFloor} · 距今 ${a.floorsSinceLastMention} 楼 · 材料完整度=${a.materialReadiness} · 在场判断=${a.presenceAssessment} · 下落明确=${a.whereaboutsKnown ? "是" : "否"}）\n` +
          `  在场说明：${a.presenceRationale}\n` +
          `  弧光依据：${a.evidencedArcNotes.join("；") || "（缺失）"}\n` +
          `  关系依据：${a.evidencedRelationNotes.join("；") || "（缺失）"}\n` +
          `  事实依据：${a.evidencedFactSummaries.slice(0, 2).join("；") || "（缺失）"}\n` +
          `  绑定时钟/硬底账：${[...a.linkedClockTitles, ...a.linkedHardLedgerTitles].join("；") || "（无）"}\n` +
          `  明确信息缺口：${a.missingInformation.join("；") || "无"}`
      )
      .join("\n") || "（未从状态账提取到场外人物依据）";

  const demoSection =
    input.demoActorDossiers.length > 0
      ? [
          "",
          "【补充示例人物档案（仅内置演示场景携带，真实存档默认为空）】",
          input.demoActorDossiers
            .map(
              (a) =>
                `- ${a.name}（明确离场 F${a.departedAtFloor} · ${a.lastKnownLocation}）目标：${a.ownGoals.join("；")}｜盲区：${a.blindSpots.join("；")}｜未竟牵连：${a.unresolvedStakesWithPc.join("；") || "无"}`
            )
            .join("\n"),
        ].join("\n")
      : "";

  const userPrompt = [
    `基准楼层：F${input.baseFloor} · 故事内时间锚点：${input.inWorldTimeAnchor || "未标注"} · 推演跨度：${input.elapsedTimeLabel}`,
    `上下文证据就绪评估：${input.derivedEvidence.overallReadiness} — ${input.derivedEvidence.summaryReason}`,
    `全局缺失项：${input.derivedEvidence.globalMissingInformation.join("；") || "无"}`,
    "",
    "【幕后暗库摘要（仅 Track B 可见）】",
    input.backstageVaultSummary || "（空）",
    "",
    "【活跃时钟】",
    clocksText,
    "",
    "【从生产状态账直接提取的归档材料与在场状态（材料与下落分开评估）】",
    derivedActorsText,
    demoSection,
    "",
    "请严格依据已有证据输出隔离区 OffscreenSimulationProposal（若下落或动机依据不足请诚实标注 insufficient_info）。",
  ].join("\n");

  return { systemPrompt, userPrompt };
}

export interface OffscreenSimulationProposal {
  runId: string;
  elapsedTimeLabel: string;
  runMode: OffscreenSimulationRun["runMode"];
  attentionPlan: OffscreenAttentionDecision[];
  evolutions: OffscreenEvolutionItem[];
  reunionCandidates: BrainReunionCandidate[];
}

export function commitOffscreenSimulationProposal(
  source: CuratorSourceBundle,
  existingStore: OffscreenEcologyStore,
  proposal: OffscreenSimulationProposal
): {
  store: OffscreenEcologyStore;
  run: OffscreenSimulationRun;
} {
  const digestBefore = computeProductionStateDigest(source.state);
  const derivedEvidence = deriveOffscreenContextFromSnapshot(source);
  const backstageInput = buildBackstageOffscreenInput(
    source,
    derivedEvidence,
    existingStore.demoActors,
    proposal.elapsedTimeLabel
  );
  const promptPreview = buildOffscreenEcologyPrompt(backstageInput);

  const safeEvolutions: OffscreenEvolutionItem[] = proposal.evolutions.map((ev) => ({
    ...ev,
    runId: proposal.runId,
    epistemicTier: "backstage_unrevealed",
    promotedToChronicle: false,
  }));

  const safeCandidates: BrainReunionCandidate[] = proposal.reunionCandidates
    .slice(0, 2)
    .map((c) => ({
      ...c,
      reviewStatus: "quarantined_draft",
    }));

  const digestAfter = computeProductionStateDigest(source.state);
  const isolationReceipt: ProductionIsolationReceipt = {
    runId: proposal.runId,
    checkedAt: Date.now(),
    productionStateDigestBefore: digestBefore,
    productionStateDigestAfter: digestAfter,
    productionStateMutated: digestBefore !== digestAfter,
    writtenProductionFields: [],
  };

  const run: OffscreenSimulationRun = {
    runId: proposal.runId,
    timestamp: Date.now(),
    baseFloor: backstageInput.baseFloor,
    elapsedTimeLabel: proposal.elapsedTimeLabel,
    runMode: proposal.runMode,
    attentionPlan: proposal.attentionPlan,
    evolutions: safeEvolutions,
    reunionCandidates: safeCandidates,
    isolationReceipt,
    promptPreview,
  };

  const mergedCandidates = [
    ...safeCandidates,
    ...existingStore.reunionCandidates.filter(
      (old) => !safeCandidates.some((n) => n.targetFocus === old.targetFocus)
    ),
  ].slice(0, 8);

  return {
    store: {
      ...existingStore,
      derivedEvidence,
      runs: [run, ...existingStore.runs].slice(0, 10),
      reunionCandidates: mergedCandidates,
    },
    run,
  };
}

export function runDeterministicOffscreenReadinessCheck(
  source: CuratorSourceBundle,
  existingStore: OffscreenEcologyStore,
  elapsedTimeLabel: string
): {
  store: OffscreenEcologyStore;
  run: OffscreenSimulationRun;
} {
  const derived = deriveOffscreenContextFromSnapshot(source);
  const runId = slugify("OFF_CHK", `${source.chatBindingKey}_${elapsedTimeLabel}_${Date.now()}`);

  const attentionPlan: OffscreenAttentionDecision[] = derived.actors.map((a) => {
    if (a.materialReadiness === "rich_materials") {
      return {
        actorId: a.id,
        actorName: a.name,
        action: a.whereaboutsKnown ? "simulate" : "light_check",
        rationale: a.whereaboutsKnown
          ? `归档材料较充分且去向明确；待接入真实模型后可作为主推演对象。`
          : `归档材料较充分（弧光 ${a.evidencedArcNotes.length}、关系 ${a.evidencedRelationNotes.length}、事实 ${a.evidencedFactSummaries.length}），但当前物理在场/离场未由结构化字段证实，须先由上下文核实处境再推演。`,
        origin: "deterministic_readiness_check",
      };
    }
    if (a.materialReadiness === "partial_materials") {
      return {
        actorId: a.id,
        actorName: a.name,
        action: "light_check",
        rationale: `仅有部分归档材料，且下落未明（${a.missingInformation[0] || "缺独立动机"}）；离线确定性层不编造具体去向。`,
        origin: "deterministic_readiness_check",
      };
    }
    return {
      actorId: a.id,
      actorName: a.name,
      action: "cannot_simulate",
      rationale: `归档材料与下落依据均不足（${a.missingInformation.slice(0, 2).join("；")}），按原则诚实留白。`,
      origin: "deterministic_readiness_check",
    };
  });

  const evolutions: OffscreenEvolutionItem[] = [
    {
      id: slugify("ABST", runId),
      runId,
      actorIds: derived.actors.map((a) => a.id),
      actorNames: derived.actors.map((a) => a.name),
      title:
        derived.overallReadiness === "insufficient_cannot_simulate"
          ? "依据不足 · 诚实留白（未触发场外编造）"
          : "已完成真实快照归档材料与在场缺口核验（离线层不编造剧情）",
      elapsedTimeLabel,
      derivedFrom: {
        goals: derived.actors.flatMap((a) => a.evidencedArcNotes).slice(0, 4),
        resources: derived.actors
          .flatMap((a) => [...a.linkedClockTitles, ...a.linkedHardLedgerTitles])
          .slice(0, 4),
        information: derived.actors.flatMap((a) => a.evidencedRelationNotes).slice(0, 4),
        elapsedTime: elapsedTimeLabel,
      },
      offscreenChange:
        derived.overallReadiness === "insufficient_cannot_simulate"
          ? `${derived.summaryReason} 缺失信息：${derived.globalMissingInformation.join("；") || "场外角色材料与下落依据不足"}。`
          : `${derived.summaryReason} 确定性层仅完成归档材料提取、下落缺口标注与 Track B Prompt 组装，不按楼层数推断离场，亦不用模板替代未来模型推演。`,
      participationPolicy: "insufficient_info",
      futurePlayerEntryHook:
        "可检视下方归档材料、在场/下落缺口与 Track B Prompt 预览；待获准执行真实模型实验后，由模型结合实际处境生成场外提案。",
      discoverableCues: [],
      epistemicTier: "backstage_unrevealed",
      promotedToChronicle: false,
      origin: "deterministic_abstention",
    },
  ];

  return commitOffscreenSimulationProposal(source, existingStore, {
    runId,
    elapsedTimeLabel,
    runMode: "insufficient_context_abstained",
    attentionPlan,
    evolutions,
    reunionCandidates: [],
  });
}

export function updateReunionCandidateStatus(
  store: OffscreenEcologyStore,
  candidateId: string,
  status: BrainReunionCandidate["reviewStatus"]
): OffscreenEcologyStore {
  return {
    ...store,
    reunionCandidates: store.reunionCandidates.map((c) =>
      c.id === candidateId ? { ...c, reviewStatus: status } : c
    ),
  };
}
