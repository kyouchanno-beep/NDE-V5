import { normalizeVolumeTitle } from "./state";
import type { BridgePayload, NdeV5State, SparkItem, TidalPhase } from "./types";

const TIDAL_LABELS: Record<TidalPhase, string> = {
  seeding: "蓄水铺垫（忌突兀硬刷外部大危机；初遇期放慢立住人物脾性、处境规则与试探边界，已有交集或交锋后则借日常共事沉淀默契羁绊，或表面缓和、暗中摸底换牌，顺手最多轻落 1 枚细痕）",
  rising: "涨潮发酵（气氛出现空档时，可让旧账、暗线或言行反差露一点苗头，借外部事态或室内话锋制造轻中度试探与筹码推拉）",
  peak: "洪峰质变（前期铺垫已熟透，支持外部正面交锋或室内深度交底摊牌，允许关系防线与局势发生不可逆推进）",
  aftermath: "退潮余波（大事或交锋刚落，切忌仓促抛新危机；放慢呼吸写透善后清点、互露软肋、沉淀新关系常态，或表面休兵、暗中重洗筹码）",
};

const URGENCY_LABELS: Record<SparkItem["urgency"], string> = {
  casual: "轻量切口·顺手可融",
  brewing: "发酵中·有空档可轻渗",
  ready: "外界已就绪·节奏空档可自然浮现",
};

export interface CompiledCompass {
  d0Text: string;
  selectedSparkIds: string[];
  stagedTraceId?: string | null;
}

const NEGATIVE_SPOILER_BAN_RE =
  /(?:严禁|不可|不要|切忌|切勿|禁止|绝不|不得|不能|尚未到|勿在台前).{0,14}(?:点破|剧透|揭穿|揭露|揭开|透露|说出|暴露|挑明|拆穿|道出|戳破|知晓)/;

/**
 * Strips negative "do not reveal [secret]" White-Bear spoiler clauses or parentheticals
 * from live onstage strings (`onstageDirection`, `onstage_spark`, `characterStance`, `ambientTrace.motif`).
 */
export function stripNegativeSpoilerBans(raw: string | undefined | null): string {
  const src = String(raw || "").trim();
  if (!src || !NEGATIVE_SPOILER_BAN_RE.test(src)) return src;
  let cleaned = src.replace(/[（(][^（）()]*[）)]/g, (m) =>
    NEGATIVE_SPOILER_BAN_RE.test(m) ? "" : m
  );
  if (NEGATIVE_SPOILER_BAN_RE.test(cleaned)) {
    const clauses = cleaned
      .split(/(?<=[。；;！!？?，,])\s*/)
      .map((c) => c.trim())
      .filter((c) => c && !NEGATIVE_SPOILER_BAN_RE.test(c));
    cleaned = clauses.join("");
  }
  return cleaned.replace(/[，,；;、\s]+$/, "").trim();
}

/**
 * Deterministic Zero-Leak @D0 Compiler (Firewall):
 * - Physically NEVER reads `backstageVault`, `latestBrainNotes`, `secret_truth`, or `secret_consequence`.
 * - Respects Partner's `KEEP_BLANK` routing (yields 100% stage to foreground & main preset during dense scenes).
 * - Respects Partner's verbatim `pick` ID (and explicit one-shot manual stage-up) while skipping any `blockedLeak` spark.
 * - Automatically mutes stale `onstageDirection` when Sync detects a time/location scene shift during Brain cooldown.
 * - Passes optional in-scene `characterStance` (What attitude/motivation, NEVER acting instructions How).
 * - Strips negative "do not reveal [secret entity]" White-Bear leaks from live onstage fields (`onstageDirection`, `onstage_spark`, `characterStance`, `ambientTrace`, `nonSpoilerGuard`).
 */
export function compileAdvisoryCompass(
  state: NdeV5State,
  options: { hasExplicitDirectorNote?: boolean } = {}
): CompiledCompass {
  if (!state.enabled || !state.macro.initialized) {
    return { d0Text: "", selectedSparkIds: [], stagedTraceId: null };
  }

  // Partner explicitly judged current scene is dense/intimate -> yield 100% stage to foreground
  if (state.micro.nextD0Action === "keep_blank") {
    return { d0Text: "", selectedSparkIds: [], stagedTraceId: null };
  }

  const { arcWave, sparks, clocks, pacingNote, onstageDirection, ambientTrace } = state.macro;
  const ecg = state.micro.tensionHistory || [];
  const lastThree = ecg.slice(-3);
  const needsBreathingDip =
    lastThree.length === 3 && lastThree.every((x) => x.level === "peak" || x.level === "friction");

  // Eligible sparks: available AND not suspended for backstage leak
  // Sort order: urgency first, then fewest exposures
  const urgencyWeight: Record<SparkItem["urgency"], number> = { ready: 3, brewing: 2, casual: 1 };
  const candidates = sparks
    .filter(
      (s) =>
        s.status === "available" &&
        !s.blockedLeak &&
        s.onstage_spark &&
        stripNegativeSpoilerBans(s.onstage_spark)
    )
    .sort(
      (a, b) =>
        urgencyWeight[b.urgency] - urgencyWeight[a.urgency] ||
        (a.shownCount || 0) - (b.shownCount || 0)
    );

  const engagedCandidates = candidates.filter((s) => s.engagement === "load_bearing");
  const untriggeredCandidates = candidates.filter((s) => s.engagement !== "load_bearing");

  // @legacy V5.0 ready clocks with onstage_sign (empty no-op on V5.1+ natural-prose chats)
  const readyClocks = clocks.filter((c) => c.status === "ready" && c.onstage_sign?.trim());

  let selectedSparks: SparkItem[] = [];
  if (state.micro.nextD0Action === "pick" && state.micro.nextD0PickId) {
    const exact = candidates.find((s) => s.id === state.micro.nextD0PickId);
    if (exact) {
      const keepEngaged = engagedCandidates.find((s) => s.id !== exact.id);
      selectedSparks = keepEngaged ? [keepEngaged, exact] : [exact];
    }
  }

  if (selectedSparks.length === 0) {
    if (engagedCandidates.length > 0) {
      // Auto steady-state: preserve ongoing engaged motivation without forcing unrelated reserve sparks
      selectedSparks = engagedCandidates.slice(0, 2);
    } else {
      // No spark engaged yet: sustain front ice-breaker across turns while keeping [备用] reserves in the magazine
      const frontUntriggered = untriggeredCandidates.filter((s) => s.urgency !== "casual");
      const iceBreakerCap = (state.micro.turnsSinceBrain || 0) >= 1 ? 1 : 2;
      selectedSparks = frontUntriggered.slice(0, iceBreakerCap);
    }
  }
  const selectedSparkIds = selectedSparks.map((s) => s.id);

  const lines: string[] = [];
  lines.push(`<director_guidance version="5.0" mode="advisory_compass">`);
  lines.push(
    `🧭【使用原则】本卡为幕后编剧提供的灵感参考：玩家意图绝对优先，高密度对话或情感戏时可留白（0条采用完全正常）；若出现自然空档，单轮最多轻融1条，正文无需输出任何导演标签。`
  );

  if (options.hasExplicitDirectorNote) {
    lines.push(
      `【⚡ 玩家本轮显式指令最高优先】若玩家本轮输入或小纸条已有明确剧情要求，100% 顺从玩家，以下素材全部可跳过不用。`
    );
  }

  // 1. Macro Field Pressure (1 concise line — prefer Brain's live fieldNote over stale default seeding label,
  //    but automatically mute stale onstageDirection if Sync detected a time/location scene shift!)
  const tideDesc = TIDAL_LABELS[arcWave.tidalPhase] || TIDAL_LABELS.seeding;
  const breathingTag = needsBreathingDip
    ? "（近期连续高张力：若前事已落定阶段结果，建议本轮插一拍喘息波谷，放慢消化余温、生活肌理或关系新常态；若交锋正酣仍在中途，请转换切入角度或摩擦层面推进新进展，避免原地重复同一争执）"
    : "";
  const rawFieldNote = state.micro.staleOnstageDirection
    ? ""
    : onstageDirection?.trim() || pacingNote?.trim() || "";
  const fieldNote = stripNegativeSpoilerBans(rawFieldNote);
  const cleanTitle = normalizeVolumeTitle(arcWave.volumeTitle || "");
  const volLabel = cleanTitle
    ? `第${arcWave.volumeNumber}卷「${cleanTitle}」`
    : `第${arcWave.volumeNumber}卷`;
  const headerCore = fieldNote ? `场域气压：${fieldNote}` : tideDesc;
  lines.push(`🌊【宏观气压】${volLabel} · ${headerCore}${breathingTag}`);

  // 2. Advisory Sparks (strictly 0~2 items, onstage_spark verbatim + optional in-scene characterStance, ZERO backstage secrets)
  if (selectedSparks.length > 0 || readyClocks.length > 0) {
    lines.push(
      `💡【台前可选引子（有自然空档时择一轻融，勿打断玩家当下焦点）】`
    );
    selectedSparks.forEach((sp, i) => {
      const shelfTag = sp.shownCount >= 2 ? `·已悬置${sp.shownCount}轮` : "";
      const roleTag =
        sp.engagement === "load_bearing"
          ? "进行中·承接动机"
          : URGENCY_LABELS[sp.urgency];
      const tag = `[${roleTag}${shelfTag} | 语境:${sp.trigger_hint}]`;
      const cleanSparkText = stripNegativeSpoilerBans(sp.onstage_spark);
      const cleanStance = stripNegativeSpoilerBans(sp.characterStance);
      const stancePart = cleanStance
        ? `\n     ↳ 角色局内姿态指向：${cleanStance}`
        : "";
      lines.push(`  ${i + 1}. ${tag} ${cleanSparkText}${stancePart}`);
    });
    if (
      selectedSparks.length < 2 &&
      engagedCandidates.length === 0 &&
      state.micro.nextD0Action !== "pick" &&
      readyClocks.length > 0
    ) {
      const clk = readyClocks[0];
      lines.push(
        `  ${selectedSparks.length + 1}. [外界已就绪 | 语境:${clk.trigger_hint || "非私密情绪高潮时"}] ${stripNegativeSpoilerBans(clk.onstage_sign)}`
      );
    }
  } else {
    lines.push(`💡【可选灵感】当前无需额外变量，请完全顺着玩家与角色当下的自然化学反应深耕。`);
  }

  // 2b. Independent 1-shot Low-Gravity Ambient Trace (never blocked by load-bearing walls,
  //     strictly code-gated via Sync scene-fit + calm/cooldown valves, suppressed on explicit player director notes)
  let stagedTraceId: string | null = null;
  const cleanTraceMotif = ambientTrace ? stripNegativeSpoilerBans(ambientTrace.motif) : "";
  if (
    !options.hasExplicitDirectorNote &&
    ambientTrace &&
    ambientTrace.status === "pending" &&
    state.micro.ambientTraceReady &&
    cleanTraceMotif
  ) {
    stagedTraceId = ambientTrace.id;
    lines.push(`🍃【低重力背景微痕（仅此一轮·点到即止）】`);
    lines.push(
      `  · [语境:${ambientTrace.carrier}] ${cleanTraceMotif}`
    );
    lines.push(
      `    （若本轮场景与节奏契合，可顺着在场人物的视线、举止或对风声的反应自然带过，点到即止、不喧宾夺主；若当前语境不合请直接略过）`
    );
  }

  // 3. Positive-only pacing boundary (blocks White-Bear negative spoiler bans like "严禁揭穿XXX")
  const safeGuard = stripNegativeSpoilerBans(arcWave.nonSpoilerGuard);
  if (safeGuard) {
    lines.push(`🚧【当前距离感边界】${safeGuard}`);
  }

  lines.push(`</director_guidance>`);

  return {
    d0Text: lines.join("\n"),
    selectedSparkIds,
    stagedTraceId,
  };
}

/**
 * Builds a chat-bound Bridge payload so Character A can NEVER leak into Character B.
 */
export function createScopedBridgePayload(
  state: NdeV5State,
  d0Text: string
): BridgePayload {
  return {
    version: "5.0",
    enabled: Boolean(state.enabled && d0Text),
    chatBindingKey: state.chatBindingKey,
    d0: state.enabled ? d0Text : "",
    updatedAt: Date.now(),
  };
}

/**
 * Safely reads Bridge payload ONLY if chatBindingKey matches current chat.
 */
export function resolveScopedBridgeD0(
  bridge: BridgePayload | null | undefined,
  currentChatBindingKey: string
): string {
  if (!bridge || !bridge.enabled || !bridge.d0) return "";
  if (!currentChatBindingKey || bridge.chatBindingKey !== currentChatBindingKey) {
    return "";
  }
  return bridge.d0;
}
