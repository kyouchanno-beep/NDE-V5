import {
  buildBackstageOffscreenInput,
  computeProductionStateDigest,
  extractCuratorChatTurns,
} from "./isolation";
import type {
  BackstageOffscreenInput,
  BrainReunionCandidate,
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
 * Strictly extracts ONLY what is actually present in production ledgers:
 * - `macro.characterArcs`
 * - `macro.relationNotes`
 * - `macro.dormantFacts` + `micro.recentFacts`
 * - `macro.clocks` & `macro.hardLedgers`
 * - `chat` floor recency
 *
 * Explicitly enumerates `missingInformation` for every actor and overall readiness
 * (`grounded_ready` | `partial_gaps` | `insufficient_cannot_simulate`) —
 * NEVER invents character goals, blind spots, or resources!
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
    firstSeenFloor: number;
    lastSeenFloor: number;
    arcNotes: string[];
    relationNotes: string[];
    factSummaries: string[];
    clockTitles: string[];
    hardLedgerTitles: string[];
  }

  const accMap = new Map<string, ActorAccumulator>();
  const ensure = (rawName: string, floor: number): ActorAccumulator | null => {
    const name = rawName.trim();
    if (isPlayerName(name)) return null;
    const existing = accMap.get(name);
    if (existing) {
      existing.firstSeenFloor = Math.min(existing.firstSeenFloor, floor);
      existing.lastSeenFloor = Math.max(existing.lastSeenFloor, floor);
      return existing;
    }
    const created: ActorAccumulator = {
      name,
      firstSeenFloor: floor,
      lastSeenFloor: floor,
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
      const a = ensure(ent, f.floor);
      if (a && a.factSummaries.length < 4 && !a.factSummaries.includes(f.fact)) {
        a.factSummaries.push(`[F${f.floor}] ${f.fact}`);
      }
    }
  }

  for (const rn of macro.relationNotes || []) {
    if (!rn || !rn.subject) continue;
    const a = ensure(rn.subject, rn.floor);
    if (a && !a.relationNotes.includes(rn.note)) {
      a.relationNotes.push(`[F${rn.floor}${rn.status === "superseded" ? "·旧" : ""}] ${rn.note}`);
    }
  }

  for (const arc of macro.characterArcs || []) {
    if (!arc || !arc.name) continue;
    const name = arc.name.trim();
    if (isPlayerName(name)) continue;
    const a = accMap.get(name) ?? ensure(name, 0);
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

  // Check recent chat mentions to refine lastSeenFloor
  for (const t of turns) {
    for (const a of accMap.values()) {
      if (t.prose.includes(a.name)) {
        a.firstSeenFloor = Math.min(a.firstSeenFloor, t.floor);
        a.lastSeenFloor = Math.max(a.lastSeenFloor, t.floor);
      }
    }
  }

  const activeClocks = (macro.clocks || []).filter((c) => c.status === "ticking");
  const activeHardLedgers = (macro.hardLedgers || []).filter((h) => h.status === "active");

  // Link active clocks & hardLedgers strictly by explicit name/party match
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
      const floorsSinceLastSeen = Math.max(0, baseFloor - a.lastSeenFloor);
      const likelyOffscreen = floorsSinceLastSeen >= 4;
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

      let readiness: DerivedOffscreenActorEvidence["readiness"] = "insufficient_context";
      const evidenceDimensions =
        (a.arcNotes.length > 0 ? 1 : 0) +
        (a.relationNotes.length > 0 ? 1 : 0) +
        (a.factSummaries.length > 0 ? 1 : 0) +
        (a.clockTitles.length > 0 || a.hardLedgerTitles.length > 0 ? 1 : 0);

      if (evidenceDimensions >= 3) {
        readiness = "grounded_candidate";
      } else if (evidenceDimensions >= 2) {
        readiness = "partial_evidence";
      }

      return {
        id: slugify("DRV_ACT", a.name),
        name: a.name,
        firstSeenFloor: a.firstSeenFloor,
        lastSeenFloor: a.lastSeenFloor,
        floorsSinceLastSeen,
        likelyOffscreen,
        evidencedArcNotes: a.arcNotes,
        evidencedRelationNotes: a.relationNotes,
        evidencedFactSummaries: a.factSummaries,
        linkedClockTitles: a.clockTitles,
        linkedHardLedgerTitles: a.hardLedgerTitles,
        missingInformation,
        readiness,
      };
    })
    .sort((a, b) => {
      const rank = { grounded_candidate: 0, partial_evidence: 1, insufficient_context: 2 };
      return rank[a.readiness] - rank[b.readiness] || b.floorsSinceLastSeen - a.floorsSinceLastSeen;
    });

  const globalMissingInformation: string[] = [];
  if (!micro.inWorldTimeAnchor?.trim()) {
    globalMissingInformation.push("缺少故事内明确时间锚点（inWorldTimeAnchor 为空），难以校准真实流逝时间。");
  }
  if ((macro.characterArcs || []).length === 0) {
    globalMissingInformation.push("当前快照未携带 characterArcs，人物独立目标与内在张力需人工补充或等待后续模型提取。");
  }
  if (actors.length === 0) {
    globalMissingInformation.push("当前快照未提取出任何非主角实体，无法进行场外生态推演。");
  }

  const groundedCount = actors.filter((a) => a.readiness === "grounded_candidate").length;
  const partialCount = actors.filter((a) => a.readiness === "partial_evidence").length;

  let overallReadiness: DerivedOffscreenContextReport["overallReadiness"] =
    "insufficient_cannot_simulate";
  let summaryReason = "";

  if (groundedCount > 0) {
    overallReadiness = "grounded_ready";
    summaryReason = `已从真实状态账提取 ${actors.length} 位人物依据，其中 ${groundedCount} 位具备较完整的动机/关系/事实或时钟支撑，可作为未来模型场外推演的输入候选。`;
  } else if (partialCount > 0) {
    overallReadiness = "partial_gaps";
    summaryReason = `已提取 ${actors.length} 位人物（${partialCount} 位具备部分依据），但普遍存在目标、资源或时间锚点缺口；未来模型推演时须显式受限于缺口并允许保守留白。`;
  } else {
    overallReadiness = "insufficient_cannot_simulate";
    summaryReason = `当前快照缺乏足够的场外人物动机、关系或事实依据（${actors.length} 位实体均未达推演门槛），系统诚实判定为「依据不足，暂不推演」。`;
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
    schemaVersion: "curator_offscreen_v2",
    chatBindingKey: source.chatBindingKey,
    derivedEvidence: deriveOffscreenContextFromSnapshot(source),
    demoActors: source.demoOffscreenActors ? [...source.demoOffscreenActors] : [],
    runs: [],
    reunionCandidates: [],
  };
}

/**
 * Builds the authorized Track B backstage prompt for future Curator model evaluation.
 * Instructs the model to derive offscreen life from evidence (never mechanical formulas)
 * and explicitly permits `insufficient_info` / `quiet_skip` when evidence is lacking.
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
    "2. 严禁套用任何机械天数公式（例如每满 X 天必推进 Y 格或强制触发不可逆灾难）；一切变化必须有真实人物动机、资源、信息盲区与世界状态的因果依据。",
    "3. 若某个角色的独立目标、去向、筹码或时间流逝依据不足，必须诚实输出 `insufficient_info`（暂不推演），严禁凭空编造人物设定。",
    "4. 注意力分配必须克制：只对与当前故事存在未竟牵连或活跃冲突的人物投入推演，无关路人标记 `quiet_skip`。",
    "5. 若某条场外变化适合未来重逢，只生成隔离区 `BrainReunionCandidate` 草案，保留玩家真实的介入/交锋/善后入口。",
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
          `- ${a.name}（末见 F${a.lastSeenFloor} · 距今 ${a.floorsSinceLastSeen} 楼 · 就绪度=${a.readiness}）\n` +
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
                `- ${a.name}（离场 F${a.departedAtFloor} · ${a.lastKnownLocation}）目标：${a.ownGoals.join("；")}｜盲区：${a.blindSpots.join("；")}｜未竟牵连：${a.unresolvedStakesWithPc.join("；") || "无"}`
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
    "【从生产状态账直接提取的场外证据】",
    derivedActorsText,
    demoSection,
    "",
    "请严格依据已有证据输出隔离区 OffscreenSimulationProposal（若依据不足请诚实标注 insufficient_info）。",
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

/**
 * Deterministic validation & quarantined commit layer for Track B.
 * Enforces:
 * - Zero mutation of `source.state` (verified by before/after full SHA-like state digest)
 * - Every evolution record locked to `epistemicTier: "backstage_unrevealed"` and `promotedToChronicle: false`
 * - Every reunion candidate locked to `quarantined_draft` on initial commit (never auto-injected into Brain/@D0)
 */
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

  // Enforce hard quarantine invariants on every evolution & reunion candidate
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

/**
 * Deterministic evidence-readiness check & honest abstention for real imported snapshots
 * when no live Curator model is connected (or when snapshot evidence is insufficient).
 * NEVER invents offscreen stories or character goals!
 */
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
    if (a.readiness === "grounded_candidate") {
      return {
        actorId: a.id,
        actorName: a.name,
        action: "simulate",
        rationale: `已具备 ${a.evidencedArcNotes.length} 条弧光、${a.evidencedRelationNotes.length} 条关系、${a.evidencedFactSummaries.length} 条事实与 ${a.linkedClockTitles.length + a.linkedHardLedgerTitles.length} 条时钟/底账依据；待接入真实模型后可作为主推演对象。`,
        origin: "deterministic_readiness_check",
      };
    }
    if (a.readiness === "partial_evidence") {
      return {
        actorId: a.id,
        actorName: a.name,
        action: "light_check",
        rationale: `仅有部分状态账依据，存在信息缺口（${a.missingInformation[0] || "缺独立目标"}）；离线确定性层不编造具体去向。`,
        origin: "deterministic_readiness_check",
      };
    }
    return {
      actorId: a.id,
      actorName: a.name,
      action: "cannot_simulate",
      rationale: `依据不足（${a.missingInformation.slice(0, 2).join("；")}），按原则诚实留白，不伪造场外剧情。`,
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
          : "已完成真实快照证据提取 · 等待授权模型推演（离线层不编造剧情）",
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
          ? `${derived.summaryReason} 缺失信息：${derived.globalMissingInformation.join("；") || "场外角色目标与关系依据不足"}。`
          : `${derived.summaryReason} 确定性层仅完成证据提取与 Track B Prompt 组装，绝不用固定天数公式或模板替代未来模型推演。`,
      participationPolicy: "insufficient_info",
      futurePlayerEntryHook:
        "可检视下方真实提取的场外证据与 Track B Prompt 预览；待获准执行真实模型实验后，由模型基于这些证据生成场外提案。",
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
