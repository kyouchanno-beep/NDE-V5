import { normalizeVolumeTitle } from "./state";
import type { BridgePayload, NdeV5State, SparkItem, TidalPhase } from "./types";

const TIDAL_LABELS: Record<TidalPhase, string> = {
  seeding: "蓄水铺垫（放慢吃透人物互动与日常肌理，仅可顺手轻落 1 枚细痕，严禁提前引爆大矛盾）",
  rising: "涨潮发酵（气氛出现空档时，可让旧账或暗线露一点苗头，制造轻中度试探与摩擦）",
  peak: "洪峰质变（前期铺垫已熟透，支持正面交锋或深度交底，允许关系与局势发生不可逆推进）",
  aftermath: "退潮余波（大事刚落，放慢呼吸写透善后、情绪余温与新常态，切忌仓促抛新危机）",
};

const URGENCY_LABELS: Record<SparkItem["urgency"], string> = {
  casual: "轻量切口·顺手可融",
  brewing: "发酵中·有空档可轻渗",
  ready: "外界已就绪·节奏空档可自然浮现",
};

export interface CompiledCompass {
  d0Text: string;
  selectedSparkIds: string[];
}

const NEGATIVE_SPOILER_BAN_RE =
  /(?:严禁|不可|不要|切忌|禁止|绝不|尚未到).{0,12}(?:点破|剧透|揭穿|揭露|揭开|透露|说出|暴露)/;

/**
 * Deterministic Zero-Leak @D0 Compiler (Firewall):
 * - Physically NEVER reads `backstageVault`, `latestBrainNotes`, `secret_truth`, or `secret_consequence`.
 * - Respects Partner's `KEEP_BLANK` routing (yields 100% stage to foreground & main preset during dense scenes).
 * - Respects Partner's verbatim `pick` ID and automatically skips any `blockedLeak` spark (never rewrites).
 * - Prioritizes `[钉板]` (`priority === "pinned"`) player-directive sparks so imminent solo/transition windows
 *   are never silently buried in `[备用]` or fast-forwarded past.
 * - Automatically mutes stale `onstageDirection` when Sync detects a time/location scene shift during Brain cooldown.
 * - Passes optional in-scene `characterStance` (What attitude/motivation, NEVER acting instructions How).
 * - Strips negative "do not reveal [secret entity]" White-Bear leaks from `nonSpoilerGuard`.
 */
export function compileAdvisoryCompass(
  state: NdeV5State,
  options: { hasExplicitDirectorNote?: boolean } = {}
): CompiledCompass {
  if (!state.enabled || !state.macro.initialized) {
    return { d0Text: "", selectedSparkIds: [] };
  }

  // Partner explicitly judged current scene is dense/intimate -> yield 100% stage to foreground
  if (state.micro.nextD0Action === "keep_blank") {
    return { d0Text: "", selectedSparkIds: [] };
  }

  const { arcWave, sparks, clocks, pacingNote, onstageDirection } = state.macro;
  const ecg = state.micro.tensionHistory || [];
  const lastThree = ecg.slice(-3);
  const needsBreathingDip =
    lastThree.length === 3 && lastThree.every((x) => x.level === "peak" || x.level === "friction");

  // Eligible sparks: available AND not suspended for backstage leak
  // Sort order: pinned (player directive) first, then urgency, then fewest exposures
  const urgencyWeight: Record<SparkItem["urgency"], number> = { ready: 3, brewing: 2, casual: 1 };
  const candidates = sparks
    .filter(
      (s) =>
        s.status === "available" &&
        !s.blockedLeak &&
        s.onstage_spark &&
        s.onstage_spark.trim()
    )
    .sort(
      (a, b) =>
        (b.priority === "pinned" ? 1 : 0) - (a.priority === "pinned" ? 1 : 0) ||
        urgencyWeight[b.urgency] - urgencyWeight[a.urgency] ||
        (a.shownCount || 0) - (b.shownCount || 0)
    );

  const engagedCandidates = candidates.filter((s) => s.engagement === "load_bearing");
  const untriggeredCandidates = candidates.filter((s) => s.engagement !== "load_bearing");
  const pinnedCandidates = candidates.filter((s) => s.priority === "pinned");

  // Ready clocks with onstage_sign
  const readyClocks = clocks.filter((c) => c.status === "ready" && c.onstage_sign?.trim());

  let selectedSparks: SparkItem[] = [];
  if (state.micro.nextD0Action === "pick" && state.micro.nextD0PickId) {
    const exact = candidates.find((s) => s.id === state.micro.nextD0PickId);
    if (exact) {
      const keepEngaged = engagedCandidates.find((s) => s.id !== exact.id);
      selectedSparks = keepEngaged ? [keepEngaged, exact] : [exact];
      if (selectedSparks.length < 2) {
        const waitingPinned = pinnedCandidates.find((s) => !selectedSparks.some((sel) => sel.id === s.id));
        if (waitingPinned) selectedSparks.push(waitingPinned);
      }
    }
  }

  if (selectedSparks.length === 0) {
    if (engagedCandidates.length > 0) {
      // Auto steady-state: preserve ongoing engaged motivation.
      // If a player-pinned (`[钉板]`) spark is waiting for its imminent window, keep it visible in Slot #2
      // so the main model leaves room for it instead of fast-forwarding straight past the player's planned beat.
      const waitingPinned = pinnedCandidates.find((s) => s.engagement !== "load_bearing");
      if (waitingPinned) {
        selectedSparks = [engagedCandidates[0], waitingPinned];
      } else {
        selectedSparks = engagedCandidates.slice(0, 2);
      }
    } else {
      // No spark engaged yet: sustain ice-breaker across turns (prevents Turn-2 vanishing gap!)
      // Ordinary [备用] reserve sparks (urgency === "casual") stay tucked in the magazine until Partner picks them,
      // EXCEPT player-pinned (`[钉板]`) sparks which are ALWAYS kept visible so short replies cannot fast-forward past them.
      const frontUntriggered = untriggeredCandidates.filter((s) => s.urgency !== "casual");
      const pinnedUntriggered = untriggeredCandidates.filter((s) => s.priority === "pinned");
      const iceBreakerCap = (state.micro.turnsSinceBrain || 0) >= 1 ? 1 : 2;
      if (pinnedUntriggered.length > 0) {
        const topPinned = pinnedUntriggered[0];
        if (topPinned.urgency === "casual" && frontUntriggered.length > 0) {
          // Keep current scene's front spark + pinned waiting-window spark together
          selectedSparks = [frontUntriggered[0], topPinned];
        } else {
          const restFront = frontUntriggered.filter((s) => s.id !== topPinned.id);
          selectedSparks = [topPinned, ...restFront].slice(0, iceBreakerCap);
        }
      } else {
        selectedSparks = frontUntriggered.slice(0, iceBreakerCap);
      }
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
    ? "（近期连续高张力，建议本轮插一拍喘息波谷，放慢消化情绪与生活细节）"
    : "";
  const fieldNote = state.micro.staleOnstageDirection
    ? ""
    : onstageDirection?.trim() || pacingNote?.trim() || "";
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
      let roleTag: string;
      if (sp.priority === "pinned") {
        if (sp.engagement === "load_bearing") {
          roleTag = "玩家钉板·进行中承重墙";
        } else if (sp.urgency === "casual") {
          roleTag = "玩家钉板·待留白窗口（转场/独处时机一到请自然留出操作空间，切勿一笔快进跳过）";
        } else {
          roleTag = "玩家钉板·高优切口";
        }
      } else {
        roleTag = sp.engagement === "load_bearing" ? "进行中·承接动机" : URGENCY_LABELS[sp.urgency];
      }
      const tag = `[${roleTag}${shelfTag} | 语境:${sp.trigger_hint}]`;
      const stancePart = sp.characterStance?.trim()
        ? `\n     ↳ 角色局内姿态指向：${sp.characterStance.trim()}`
        : "";
      lines.push(`  ${i + 1}. ${tag} ${sp.onstage_spark}${stancePart}`);
    });
    if (
      selectedSparks.length < 2 &&
      engagedCandidates.length === 0 &&
      state.micro.nextD0Action !== "pick" &&
      readyClocks.length > 0
    ) {
      const clk = readyClocks[0];
      lines.push(
        `  ${selectedSparks.length + 1}. [外界已就绪 | 语境:${clk.trigger_hint || "非私密情绪高潮时"}] ${clk.onstage_sign}`
      );
    }
  } else {
    lines.push(`💡【可选灵感】当前无需额外变量，请完全顺着玩家与角色当下的自然化学反应深耕。`);
  }

  // 3. Positive-only pacing boundary (blocks White-Bear negative spoiler bans like "严禁揭穿XXX")
  const safeGuard = (arcWave.nonSpoilerGuard || "").trim();
  if (safeGuard && !NEGATIVE_SPOILER_BAN_RE.test(safeGuard)) {
    lines.push(`🚧【当前距离感边界】${safeGuard}`);
  }

  lines.push(`</director_guidance>`);

  return {
    d0Text: lines.join("\n"),
    selectedSparkIds,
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
