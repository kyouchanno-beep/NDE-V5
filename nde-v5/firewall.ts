import {
  hasCustomRhythmProfile,
  hasUnappliedDirectiveChange,
  isCooldownReserveHold,
  isDirectiveFreezeBlank,
  isManualBlankReason,
  isManualPickReason,
  isUnreviewedUnlockHold,
  normalizeVolumeTitle,
  sanitizeD0MaxPlotSparks,
  sanitizeRhythmProfile,
} from "./state";
import { isSparkPrerequisiteMet } from "./funnel";
import { getActiveDirectedBeat } from "./directed";
import { formatA02D0Boundaries, WHITE_BEAR_SPOILER_RE } from "./a02";
import type {
  BridgePayload,
  D0PressureLevel,
  D0PressureMode,
  DecelerateLens,
  NarrativeProfile,
  NdeV5State,
  RhythmProfile,
  SparkItem,
  TidalPhase,
} from "./types";

const TIDAL_LABELS: Record<TidalPhase, string> = {
  seeding: "蓄水铺垫（忌突兀硬刷外部大危机；初遇期放慢立住人物脾性、处境规则与相处分寸，已有交集后则借日常共处沉淀默契与生活肌理，顺手最多轻落 1 枚细痕）",
  rising: "涨潮发酵（气氛出现空档时，可让旧事余波、暗线或言行反差露一点苗头，借外部事态或室内话锋推动轻中度试探与拉扯）",
  peak: "洪峰质变（前期铺垫已熟透，支持外部正面交锋或室内深度交底摊牌，允许关系防线与局势发生不可逆推进）",
  aftermath: "退潮余波（大事或交锋刚落，切忌仓促抛新危机；放慢呼吸写透善后余温、互露软肋、沉淀新关系常态，让情绪与变化自然落定）",
};

const DECELERATE_LENS_PRINCIPLES: Record<DecelerateLens, string> = {
  air_aftermath:
    `🧭【条件性降速留韵建议 · 留白与余波】（幕后便签与符号勿在正文回显）：仅在玩家本轮未主动推进剧情或切换场景时适用——此时可放心【不必制造新事件或外部变故】，把篇幅自然留在眼前的余温、沉默质感、呼吸停顿与生活肌理上，推进到情绪落点或留给对方接球的瞬间即可自然收笔。`,
  inward_trace:
    `🧭【条件性降速留韵建议 · 人物留韵与旧痕】（幕后便签与符号勿在正文回显）：仅在玩家本轮未主动打破当前节奏时适用——此时【不必急于引入新事件或外部变故】，可将镜头贴近人物微妙的情绪褶皱、未出口的顾虑或旧日细节的自然余响，稳稳写出表里分寸并留足接球空间。`,
  tabletop_profile:
    `🧭【条件性降速留韵建议 · 临场铺垫与侧写】（幕后便签与符号勿在正文回显）：仅在玩家本轮未主动强推主事件时适用——此时【不必急于拉爆大冲突】，可专注写实手头的盘点、准备动作、站位筹码或对手/环境侧写，把下一步的实感做厚后自然收笔。`,
};

const EXPLICIT_OOC_PACING_OVERRIDE_RE =
  /(?:[\[【(（]\s*(?:(?:OOC|ooc|系统|导演|指令)\s*[:：]?\s*)?(?:直接推进|立刻推进|跳过留白|退出降速|快进(?:到[^\n\]】)）]{0,20})?|跳过日常|直接跳到[^\n\]】)）]{0,20}|加速推进|现在就摊牌)(?:[^\n\]】)）]{0,28})?\s*[\]】)）])/;

/**
 * Deterministic explicit-command detector for unambiguous bracketed OOC pacing overrides
 * (e.g. `[直接推进]`, `(OOC: 跳过留白)`, `【快进到第二天】`).
 * Intentionally NEVER guesses from in-character narrative prose (such as "我没有拔剑" or
 * dialogue "别拔剑") so negation and dialogue are never misclassified; natural-language
 * intent is evaluated in context by the prose model under the conditional decelerate rule.
 */
export function detectHighConfidenceStrongAction(userInput: string | undefined | null): boolean {
  const clean = String(userInput || "").trim();
  if (!clean) return false;
  return EXPLICIT_OOC_PACING_OVERRIDE_RE.test(clean);
}

function formatRhythmD0Line(profile: RhythmProfile | null | undefined): string {
  if (!hasCustomRhythmProfile(profile)) return "";
  const safe = sanitizeRhythmProfile(profile);
  const parts: string[] = [];
  if (safe.longArcPace === "slow_burn") {
    parts.push("长线慢热铺陈（重积累忌急进）");
  } else if (safe.longArcPace === "brisk") {
    parts.push("长线节奏紧凑（少空转直切关键）");
  }
  if (safe.scenePace === "linger") {
    parts.push("当前场景细品慢流（留足互动质感与反应层次）");
  } else if (safe.scenePace === "crisp") {
    parts.push("当前场景推进利落（少客套直入实质交互）");
  }
  if (safe.turnBeatLength === "leave_space") {
    parts.push("单轮提早停笔留白（演到关键接球处即自然收住交还玩家，勿代跨多拍）");
  } else if (safe.turnBeatLength === "full_beat") {
    parts.push("单轮可把当前一拍的动作、反应与小落点完整演透（仍严禁替玩家代做决定）");
  }
  return parts.length > 0 ? `⏱️【节奏偏好】${parts.join("；")}` : "";
}

export interface CompileCompassOptions {
  hasExplicitDirectorNote?: boolean;
  d0PressureMode?: D0PressureMode;
  d0RespectClimaxBlank?: boolean;
  d0MaxPlotSparks?: 1 | 2 | 3;
  rhythmProfile?: RhythmProfile;
  latestUserInput?: string;
  narrativeProfile?: NarrativeProfile;
}

export interface CompiledCompass {
  d0Text: string;
  /** Policy + macro pressure + relationship/gravity header (contains generic terms -> keep should_scan: false). */
  d0HeaderText?: string;
  /** Isolated active cues block (sparks / ready clock / trace) with zero policy boilerplate -> safe for should_scan: true. */
  d0CuesText?: string;
  selectedSparkIds: string[];
  stagedTraceId?: string | null;
  effectivePressure: D0PressureLevel;
  /** Card IDs planned by Sync/manual picker before @D0 firewall filtering. */
  plannedSparkIds: string[];
  /** Active stage routing mode resolved by @D0 firewall. */
  stageMode: string;
  /** Structured suppression/alteration reasons for per-turn @D0 audit diagnostics. */
  suppressionReasons: string[];
  /** Concise 1-line summary of what was actually injected into @D0. */
  injectedD0Summary: string;
}

export function getKeepBlankState(
  state: NdeV5State,
  options: { d0RespectClimaxBlank?: boolean } = {}
): {
  isManualKeepBlank: boolean;
  isDirectiveFreezeBlank: boolean;
  isReplanKeepBlank: boolean;
  isUnreviewedHoldBlank: boolean;
  isClimaxBlank: boolean;
  isKeepBlank: boolean;
} {
  const rawKeepBlank = state.micro.nextD0Action === "keep_blank";
  const isManualKeepBlank = isManualBlankReason(state.micro);
  const isManualPick = isManualPickReason(state.micro);
  const hasPendingDirectiveFreeze =
    hasUnappliedDirectiveChange(state) && !isManualKeepBlank && !isManualPick;
  const isDirectiveFreezeBlankNow =
    hasPendingDirectiveFreeze ||
    (!isManualKeepBlank && isDirectiveFreezeBlank(state.micro));
  const isReplanKeepBlank =
    rawKeepBlank &&
    !isManualKeepBlank &&
    !isDirectiveFreezeBlankNow &&
    state.micro.lastPartnerWakeDecision !== "no";
  const isUnreviewedHoldBlank =
    rawKeepBlank &&
    !isManualKeepBlank &&
    !isDirectiveFreezeBlankNow &&
    !isReplanKeepBlank &&
    isUnreviewedUnlockHold(state.micro);
  const isClimaxBlank =
    rawKeepBlank &&
    !isManualKeepBlank &&
    !isDirectiveFreezeBlankNow &&
    !isReplanKeepBlank &&
    !isUnreviewedHoldBlank;
  const respectClimaxBlank = options.d0RespectClimaxBlank !== false;
  const isKeepBlank =
    isDirectiveFreezeBlankNow ||
    (rawKeepBlank &&
      (respectClimaxBlank ||
        isManualKeepBlank ||
        isReplanKeepBlank ||
        isUnreviewedHoldBlank));
  return {
    isManualKeepBlank,
    isDirectiveFreezeBlank: isDirectiveFreezeBlankNow,
    isReplanKeepBlank,
    isUnreviewedHoldBlank,
    isClimaxBlank,
    isKeepBlank,
  };
}

/**
 * Shared arbitration predicate: manual `assertive` pressure suppresses non-essential
 * pure air/aftermath brake (A-track), while preserving B-track (`inward_trace`) and
 * C-track (`tabletop_profile`). Reused by firewall, Play tab UI, and manual pick toggles.
 */
export function isDecelerateASuppressedByAssertive(
  state: NdeV5State,
  d0PressureMode?: D0PressureMode
): boolean {
  if (hasUnappliedDirectiveChange(state)) return false;
  if (state.micro.nextD0Action !== "decelerate") return false;
  if (d0PressureMode !== "assertive") return false;
  const lens = state.micro.nextDecelerateLens;
  return lens !== "inward_trace" && lens !== "tabletop_profile";
}

export function resolveEffectiveD0Pressure(
  state: NdeV5State,
  options: CompileCompassOptions = {}
): D0PressureLevel {
  if (options.hasExplicitDirectorNote) {
    return "subtle";
  }
  const mode: D0PressureMode = options.d0PressureMode || "subtle";
  if (mode === "subtle" || mode === "guided" || mode === "assertive") {
    return mode;
  }
  const { isClimaxBlank } = getKeepBlankState(state, options);
  if (isClimaxBlank && options.d0RespectClimaxBlank === false) {
    return "subtle";
  }
  if (
    state.micro.lastD0Pressure === "guided" ||
    state.micro.lastD0Pressure === "assertive"
  ) {
    return state.micro.lastD0Pressure;
  }
  return "subtle";
}

/**
 * Strips negative "do not reveal [secret]" White-Bear spoiler clauses or parentheticals
 * from live onstage strings (`onstageDirection`, `onstage_spark`, `characterStance`, trace motif, `nonSpoilerGuard`).
 */
export function stripNegativeSpoilerBans(raw: string | undefined | null): string {
  const src = String(raw || "").trim();
  if (!src || !WHITE_BEAR_SPOILER_RE.test(src)) return src;
  let cleaned = src.replace(/[（(][^（）()]*[）)]/g, (m) =>
    WHITE_BEAR_SPOILER_RE.test(m) ? "" : m
  );
  if (WHITE_BEAR_SPOILER_RE.test(cleaned)) {
    const clauses = cleaned
      .split(/(?<=[。；;！!？?，,])\s*/)
      .map((c) => c.trim())
      .filter((c) => c && !WHITE_BEAR_SPOILER_RE.test(c));
    cleaned = clauses.join("");
  }
  return cleaned.replace(/[，,；;、\s]+$/, "").trim();
}

const URGENCY_WEIGHT: Record<SparkItem["urgency"], number> = { ready: 3, brewing: 2, casual: 1 };

function getEligibleSortedCards(
  sparks: SparkItem[],
  opts: { ignorePrerequisites?: boolean } = {}
): SparkItem[] {
  return sparks
    .filter(
      (s) =>
        s.status === "available" &&
        !s.blockedLeak &&
        s.onstage_spark &&
        stripNegativeSpoilerBans(s.onstage_spark) &&
        (opts.ignorePrerequisites || isSparkPrerequisiteMet(s, sparks))
    )
    .sort(
      (a, b) =>
        URGENCY_WEIGHT[b.urgency] - URGENCY_WEIGHT[a.urgency] ||
        (a.shownCount || 0) - (b.shownCount || 0)
    );
}

/**
 * Shared Turn-0 default selection helper used consistently by @D0 firewall, UI highlights,
 * and `toggleManualPickSpark` (selects at most 1 non-trace top-priority plot spark so a fresh box
 * never dumps multiple unvetted cards or burns extra shownCount before Sync runs).
 */
export function selectDefaultFirstTurnSparks(state: NdeV5State): SparkItem[] {
  const unreviewedSet = new Set(state.micro?.unreviewedUnlockedSparkIds || []);
  const normals = getEligibleSortedCards(state.macro.sparks || []).filter(
    (s) => s.sourceType !== "trace" && !s.isSafeExit && !unreviewedSet.has(s.id)
  );
  return normals.slice(0, 1);
}

/**
 * Deterministic Zero-Leak @D0 Compiler (Firewall):
 * - Physically NEVER reads `backstageVault`, `latestBrainNotes`, `secret_truth`, or `secret_consequence`.
 * - Respects Partner's `KEEP_BLANK` routing (yields stage to foreground during climax or replan window,
 *   unless user turned off `d0RespectClimaxBlank` on a Sync climax_blank turn).
 * - Respects Partner's verbatim `pick` IDs (and explicit manual stage-up) while skipping any `blockedLeak` spark.
 * - Supports 3 @D0 pressure levels (`subtle` -> `advisory_compass`, `guided` -> `active_direction`, `assertive` -> `director_push`)
 *   plus dynamic `auto` selection from Sync.
 * - Automatically mutes stale `onstageDirection` when Sync detects a time/location scene shift.
 * - Renders any picked `trace` card with intentionally low-gravity wording (NEVER "伏笔/埋线") so the prose
 *   model treats it as an unobtrusive background detail rather than putting a dramatic spotlight on it.
 * - `selectedSparkIds` includes ONLY cards actually rendered into `@D0` (never suppressed trace cards).
 */
export function compileAdvisoryCompass(
  state: NdeV5State,
  options: CompileCompassOptions = {}
): CompiledCompass {
  if (!state.enabled || !state.macro.initialized) {
    const reason = !state.enabled ? "disabled" : "uninitialized";
    return {
      d0Text: "",
      d0HeaderText: "",
      d0CuesText: "",
      selectedSparkIds: [],
      stagedTraceId: null,
      effectivePressure: "subtle",
      plannedSparkIds: [],
      stageMode: reason,
      suppressionReasons: [reason],
      injectedD0Summary: !state.enabled ? "未注入（引擎已停用）" : "未注入（尚未开卷初始化）",
    };
  }

  const {
    isManualKeepBlank,
    isDirectiveFreezeBlank,
    isReplanKeepBlank,
    isUnreviewedHoldBlank,
    isClimaxBlank,
    isKeepBlank,
  } = getKeepBlankState(state, options);
  const isRawDecelerate = !isDirectiveFreezeBlank && state.micro.nextD0Action === "decelerate";
  const rawDecelLens: DecelerateLens =
    state.micro.nextDecelerateLens === "inward_trace" ||
    state.micro.nextDecelerateLens === "tabletop_profile"
      ? state.micro.nextDecelerateLens
      : "air_aftermath";
  const decelPreemptedByNote = isRawDecelerate && Boolean(options.hasExplicitDirectorNote);
  // Manual `assertive` lock suppresses non-essential pure air/aftermath brake (A-track),
  // while preserving tabletop/tactical prep (C-track) and inward/old-trace reflection (B-track).
  const decelASuppressedByAssertive =
    !isDirectiveFreezeBlank &&
    !decelPreemptedByNote &&
    isDecelerateASuppressedByAssertive(state, options.d0PressureMode);
  const decelPreemptedByAction =
    isRawDecelerate &&
    !decelPreemptedByNote &&
    !decelASuppressedByAssertive &&
    detectHighConfidenceStrongAction(options.latestUserInput);
  const isDecelPreempted = decelPreemptedByNote || decelPreemptedByAction;
  const isActiveDecelerate = isRawDecelerate && !isDecelPreempted && !decelASuppressedByAssertive;

  const baseEffectivePressure = resolveEffectiveD0Pressure(state, options);
  let effectivePressure: D0PressureLevel =
    isActiveDecelerate || isDecelPreempted ? "subtle" : baseEffectivePressure;

  const { arcWave, sparks, clocks, pacingNote, onstageDirection } = state.macro;
  const safeGuard = stripNegativeSpoilerBans(arcWave.nonSpoilerGuard);
  // V5.4 Phase 3 Aged-Guard Precedence:
  // When multiple confirmed objective facts have settled AFTER `lastBrainFloor` (e.g., consecutive `climax_blank`
  // or multi-turn play before Brain wakes), preserve durable boundaries (`safeGuard`) without wiping them,
  // while explicitly prioritizing newer confirmed prose facts (covering both boundary tightening and loosening,
  // and forbidding inferring permanent permission from one-turn closeness). Zero new Sync fields or keyword regexes.
  const lastBrainFloor =
    typeof state.macro.lastBrainFloor === "number" ? state.macro.lastBrainFloor : -1;
  const postBrainConfirmedFacts = (state.micro.recentFacts || []).filter(
    (f) =>
      typeof f.floor === "number" &&
      f.floor > lastBrainFloor &&
      (f.epistemicType ?? "fact") === "fact" &&
      (f.certainty ?? "confirmed") === "confirmed"
  );
  const isRelationGuardAged = Boolean(
    safeGuard &&
      lastBrainFloor >= 0 &&
      (postBrainConfirmedFacts.length >= 2 ||
        (isClimaxBlank &&
          postBrainConfirmedFacts.length >= 1 &&
          (state.micro.turnsSinceBrain || 0) >= 2))
  );
  const formattedGuardLine = safeGuard
    ? isRelationGuardAged
      ? `⚖️【关系与分寸】（F${lastBrainFloor} 前序参考基线 · 最新已确认正文优先：若近轮正文已明确改变称谓、态度、权限放宽或边界收紧，一律以最新正文为准；单次亲近或松口不自动视为永久授权，仍在生效的长期底线照常保留）${safeGuard}`
      : `⚖️【关系与分寸】${safeGuard}`
    : "";
  const rhythmLine = formatRhythmD0Line(options.rhythmProfile);

  // V5.3.4 Shared Real-State A02 Stage Eligibility (reused across decelerate C-track, preempted decelerate, and normal path):
  // Respects status==="active", !onstageMuted, and staleOnstageDirection + topologyDriftFloor + lastUpdatedFloor
  // so offstage/muted or pre-drift ledgers are NEVER blindly assumed onstage.
  const driftFloor = state.micro.topologyDriftFloor ?? -1;
  const stageEligibleLedgers = state.micro.staleOnstageDirection
    ? (state.macro.hardLedgers || []).filter(
        (l) => !l.onstageMuted && l.lastUpdatedFloor >= driftFloor
      )
    : state.macro.hardLedgers;
  const activeStageA02Boundaries = formatA02D0Boundaries(stageEligibleLedgers, 2)
    .map((line) => stripNegativeSpoilerBans(line))
    .filter(Boolean);

  // Track 2: Mutually exclusive `decelerate` track (positive non-advancement authorization + elastic non-event anchor)
  if (isActiveDecelerate) {
    const lensStageMode =
      rawDecelLens === "inward_trace"
        ? "decelerate_b"
        : rawDecelLens === "tabletop_profile"
          ? "decelerate_c"
          : "decelerate_a";
    const cleanNonEventAnchor = stripNegativeSpoilerBans(state.micro.nextNonEventAnchor);
    const decelA02Boundaries =
      rawDecelLens === "tabletop_profile" ? activeStageA02Boundaries : [];
    const decelSuppressionReasons: string[] = [];
    if (rawDecelLens !== "tabletop_profile" && activeStageA02Boundaries.length > 0) {
      decelSuppressionReasons.push("decelerate_a02_muted");
    }

    const headerLines: string[] = [
      `<director_guidance version="5.0" mode="decelerate">`,
      DECELERATE_LENS_PRINCIPLES[rawDecelLens],
      `【⚡ 玩家抢占最高优先】本降速建议仅为条件性参考而非强制命令：一旦玩家本轮输入已有明确大动作、直接发难、硬切场景或推进诉求，请自动忽略本条降速建议，100% 顺着玩家的推进节奏自然回应。`,
    ];
    if (rhythmLine) {
      headerLines.push(rhythmLine);
    }
    if (formattedGuardLine) {
      headerLines.push(formattedGuardLine);
    }
    if (decelA02Boundaries.length > 0) {
      headerLines.push(`⚔️【局内行为边界】${decelA02Boundaries.join("；")}`);
    }

    const cueLines: string[] = [];
    const scanCueLines: string[] = [];
    if (cleanNonEventAnchor) {
      const anchorHeader = `🍃【可选临场锚点（非事件 · 用不用皆可）】`;
      const anchorRow = `  · ${cleanNonEventAnchor}`;
      cueLines.push(anchorHeader, anchorRow);
      scanCueLines.push(anchorHeader, anchorRow);
    }

    const d0Text = [...headerLines, ...cueLines, `</director_guidance>`].join("\n");
    const d0HeaderText = [...headerLines, `</director_guidance>`].join("\n");
    const d0CuesText =
      scanCueLines.length > 0
        ? [`<director_stage_cues>`, ...scanCueLines, `</director_stage_cues>`].join("\n")
        : "";
    const decelSummaryParts: string[] = [
      cleanNonEventAnchor
        ? `临场锚点:${cleanNonEventAnchor.slice(0, 24)}${cleanNonEventAnchor.length > 24 ? "…" : ""}`
        : "纯正向降速授权",
    ];
    if (decelA02Boundaries.length > 0) {
      decelSummaryParts.push(`A02边界(${decelA02Boundaries.length})`);
    }
    const injectedD0Summary = `mode=decelerate(${lensStageMode}), ${d0Text.length}字 | ${decelSummaryParts.join(" ; ")}`;

    if (isRelationGuardAged) {
      decelSuppressionReasons.push("relation_guard_aged_precedence");
    }
    return {
      d0Text,
      d0HeaderText,
      d0CuesText,
      selectedSparkIds: [],
      stagedTraceId: null,
      effectivePressure: "subtle",
      plannedSparkIds: [],
      stageMode: lensStageMode,
      suppressionReasons: decelSuppressionReasons,
      injectedD0Summary,
    };
  }

  // Tier-1 / Tier-2 Preempted Decelerate: immediately yield to player's explicit note or strong action
  // with zero contradictory brake wording and zero stale plot sparks dumped blindly.
  if (isDecelPreempted) {
    const headerLines: string[] = [
      `<director_guidance version="5.0" mode="advisory_compass">`,
      `🧭【使用原则】以下为幕后场记提供的当轮关系底线参考（幕后便签与符号勿在正文回显）：已检测到玩家本轮主动发力或显式指令，原降速建议已自动退让失效；请 100% 顺应玩家本轮行动与推进节奏自然展开，仅守住下方关系与分寸底线。`,
    ];
    if (options.hasExplicitDirectorNote) {
      headerLines.push(
        `【⚡ 玩家本轮显式指令最高优先】若玩家本轮输入或小纸条已有明确剧情要求，100% 顺从玩家，以下素材全部可跳过不用。`
      );
    }
    if (rhythmLine) {
      headerLines.push(rhythmLine);
    }
    if (formattedGuardLine) {
      headerLines.push(formattedGuardLine);
    }
    if (activeStageA02Boundaries.length > 0) {
      headerLines.push(`⚔️【局内行为边界】${activeStageA02Boundaries.join("；")}`);
    }
    const d0Text = [...headerLines, `</director_guidance>`].join("\n");
    const preemptionReason = decelPreemptedByNote
      ? "decelerate_preempted_by_explicit_note"
      : "decelerate_preempted_by_strong_action";
    const preemptSuppressionReasons = [preemptionReason];
    if (isRelationGuardAged) {
      preemptSuppressionReasons.push("relation_guard_aged_precedence");
    }
    return {
      d0Text,
      d0HeaderText: d0Text,
      d0CuesText: "",
      selectedSparkIds: [],
      stagedTraceId: null,
      effectivePressure: "subtle",
      plannedSparkIds: [],
      stageMode: "decelerate_preempted",
      suppressionReasons: preemptSuppressionReasons,
      injectedD0Summary: `mode=advisory_compass, ${d0Text.length}字, 降速已被玩家抢占退让 | ${
        activeStageA02Boundaries.length > 0
          ? `A02边界(${activeStageA02Boundaries.length})`
          : "无台前切口"
      }`,
    };
  }

  const ecg = state.micro.tensionHistory || [];
  const lastThree = ecg.slice(-3);
  const isSustainedHighTension =
    lastThree.length === 3 && lastThree.every((x) => x.level === "peak" || x.level === "friction");
  const recentMoods = lastThree.map((x) => x.mood).filter(Boolean);
  const hasIntimateOrAftermathMood = recentMoods.some(
    (m) => m === "intimate" || m === "aftermath"
  );
  const hasExplicitConflictMood = recentMoods.some((m) => m === "conflict");
  const isEmotionalImmersionContext =
    hasIntimateOrAftermathMood ||
    arcWave.tidalPhase === "aftermath" ||
    (!hasExplicitConflictMood &&
      (options.narrativeProfile?.tone === "slow_healing" ||
        Boolean(options.narrativeProfile?.focuses?.includes("intimacy"))));
  const needsConflictBreathingDip = isSustainedHighTension && !isEmotionalImmersionContext;
  const needsEmotionalImmersionDip = isSustainedHighTension && isEmotionalImmersionContext;

  const candidates = getEligibleSortedCards(sparks);

  // @legacy V5.0 ready clocks with onstage_sign (empty no-op on V5.1+ natural-prose chats)
  const readyClocks = isKeepBlank
    ? []
    : clocks.filter((c) => c.status === "ready" && stripNegativeSpoilerBans(c.onstage_sign));

  const explicitPickIds =
    Array.isArray(state.micro.nextD0PickIds) && state.micro.nextD0PickIds.length > 0
      ? state.micro.nextD0PickIds
      : state.micro.nextD0PickId
        ? [state.micro.nextD0PickId]
        : [];

  const isManualPick = isManualPickReason(state.micro);
  const manualCandidates = isManualPick
    ? getEligibleSortedCards(sparks, { ignorePrerequisites: true })
    : candidates;
  const hasExplicitPlotCap = options.d0MaxPlotSparks !== undefined;
  const maxPlotCap = sanitizeD0MaxPlotSparks(options.d0MaxPlotSparks);

  let selectedCards: SparkItem[] = [];
  const trimmedAutoPickIds = new Set<string>();
  if (!isKeepBlank) {
    if (explicitPickIds.length > 0) {
      let autoPlotCount = 0;
      for (const pid of explicitPickIds) {
        const found = manualCandidates.find((s) => s.id === pid);
        if (!found || selectedCards.includes(found)) continue;
        if (!isManualPick && state.micro.staleOnstageDirection && found.sourceType !== "trace") {
          trimmedAutoPickIds.add(pid);
          continue;
        }
        if (hasExplicitPlotCap && !isManualPick && found.sourceType !== "trace") {
          if (autoPlotCount >= maxPlotCap) {
            trimmedAutoPickIds.add(pid);
            continue;
          }
          autoPlotCount += 1;
        }
        selectedCards.push(found);
      }
    } else if (
      !state.micro.staleOnstageDirection &&
      ((state.micro.turnsSinceBrain || 0) === 0 ||
        isClimaxBlank ||
        decelASuppressedByAssertive)
    ) {
      selectedCards = selectDefaultFirstTurnSparks(state);
    }
  }

  // V5.3.3 Active Directed Sequence & A02 Tier B Boundaries
  // Priority order: Explicit Director Note > Manual Pick / Manual Keep-Blank > Climax/Replan Keep-Blank / Decelerate > Active Directed Beat > Ordinary Sparks
  const activeDirected = getActiveDirectedBeat(state.macro.funnel);
  const useDirectedBeat = Boolean(
    activeDirected &&
      !isKeepBlank &&
      !isManualPick &&
      !options.hasExplicitDirectorNote
  );
  const cleanDirectedCue = useDirectedBeat
    ? stripNegativeSpoilerBans(activeDirected!.beat.onstageCue || activeDirected!.beat.goal)
    : "";
  const cleanDirectedGoal = useDirectedBeat
    ? stripNegativeSpoilerBans(activeDirected!.beat.goal)
    : "";
  const effectiveDirectedActive = Boolean(useDirectedBeat && (cleanDirectedCue || cleanDirectedGoal));

  // When an active Directed beat owns this turn's core onstage intent, suppress unconfirmed random sparks
  // so @D0 strictly honors single-core-intent (zero competing plot cards).
  const selectedSparks = effectiveDirectedActive
    ? []
    : selectedCards.filter((s) => s.sourceType !== "trace");
  const selectedTraces = effectiveDirectedActive
    ? []
    : selectedCards.filter((s) => s.sourceType === "trace");
  const willRenderClock =
    !effectiveDirectedActive &&
    selectedSparks.length < 2 &&
    state.micro.nextD0Action !== "pick" &&
    !isClimaxBlank &&
    readyClocks.length > 0;
  const stagedTraceCard =
    !options.hasExplicitDirectorNote && selectedTraces.length > 0 ? selectedTraces[0] : null;
  const cleanTraceMotif = stagedTraceCard
    ? stripNegativeSpoilerBans(stagedTraceCard.onstage_spark)
    : "";
  const stagedTraceId = stagedTraceCard && cleanTraceMotif ? stagedTraceCard.id : null;
  // Record ONLY cards actually rendered into @D0 so suppressed trace cards never burn shownCount/cooldown
  const selectedSparkIds = [
    ...selectedSparks.map((s) => s.id),
    ...(stagedTraceId ? [stagedTraceId] : []),
  ];
  // V5.3.4: Safe-exit-only auto picks never receive auto `guided`/`assertive` pressure
  // (manual user selection and explicit manual pressure settings remain respected).
  const isAutoSafeExitOnlySelection =
    options.d0PressureMode === "auto" &&
    !isManualPick &&
    selectedSparks.length > 0 &&
    selectedSparks.every((s) => Boolean(s.isSafeExit));
  const safeExitAutoPressureCapped =
    isAutoSafeExitOnlySelection && effectivePressure !== "subtle";
  if (safeExitAutoPressureCapped) {
    effectivePressure = "subtle";
  }
  const protocolPressure: D0PressureLevel = isKeepBlank ? "subtle" : effectivePressure;
  // V5.3.4 Mixed auto pick (`d0MaxPlotSparks >= 2`, `[ordinary, safeExit]`): ordinary advancing sparks
  // keep their legitimate guided/assertive push, while auto-picked safe-exit cards are individually
  // demoted to optional low-pressure framing so they are never upgraded to pushed recommendations.
  const hasMixedAutoSafeExitDemotion =
    options.d0PressureMode === "auto" &&
    !isManualPick &&
    !isAutoSafeExitOnlySelection &&
    protocolPressure !== "subtle" &&
    selectedSparks.some((s) => Boolean(s.isSafeExit));

  // V5.3.3/V5.3.4 A02 Tier B zero-spoiler behavioral boundaries (0 bytes when no active ledgers; max 1 line alongside Directed).
  const a02Boundaries =
    isClimaxBlank || isManualKeepBlank
      ? []
      : effectiveDirectedActive
        ? activeStageA02Boundaries.slice(0, 1)
        : activeStageA02Boundaries;

  const hasStageCues =
    effectiveDirectedActive ||
    selectedSparks.length > 0 ||
    willRenderClock ||
    Boolean(stagedTraceId);
  const allowMultiSparkBeat = maxPlotCap >= 2 || selectedSparks.length >= 2;
  const multiBeatClause =
    selectedSparks.length >= 2
      ? "（多切口仅限同节拍顺势串联，严禁替玩家越过中途决策节点）"
      : "";

  const protocolMode =
    protocolPressure === "assertive"
      ? "director_push"
      : protocolPressure === "guided"
        ? "active_direction"
        : "advisory_compass";

  const lines: string[] = [];
  lines.push(`<director_guidance version="5.0" mode="${protocolMode}">`);
  if (hasStageCues) {
    if (protocolPressure === "assertive") {
      lines.push(
        `🧭【使用原则】以下为幕后导演拍板的当轮核心切口推进（幕后便签与符号勿在正文回显，切忌照搬原文或生硬转场）：仅增强世界运转与 NPC 主动性，严禁替玩家做决定、代写台词或剥夺操控权，严禁一口气演完结局；除非玩家本轮直接反向掀桌或给出显式指令，请围绕下方核心切口在本轮正文自然化用、实质推进一拍并在交还给玩家的接球处收笔${multiBeatClause}。`
      );
    } else if (protocolPressure === "guided") {
      lines.push(
        `🧭【使用原则】以下为幕后场记提供的当轮推进风向（幕后便签与符号勿在正文回显，切忌照搬原文或生硬转场）：玩家意图与显式指令最高优先，绝不替玩家做决定或代写台词；只要不与玩家本轮明确走向冲突，请将下方推荐切口自然化用进本轮正文，推进一拍实质变化后在合适接球处收笔（若玩家本轮正转向亲密温存、深度交心或自选日常，可放轻力度留白或跳过冲突类外事）${multiBeatClause}。`
      );
    } else if (allowMultiSparkBeat) {
      lines.push(
        `🧭【使用原则】以下为幕后场记提供的低侵入行文参考（幕后便签与符号勿在正文回显，切忌照搬原文、生硬转场或提前点破未落地悬念）：玩家意图与情感流向绝对优先，允许场景自然留白停顿，不必每轮硬造冲突；若玩家本轮输入正转向亲密互动、独处交心或自选日常，请直接跳过任何会打断气氛的外部事件或转场切口，100% 顺着玩家演；若下方多张切口同属眼前同一拍交互，可顺势自然串联共融并演至接球处收笔（不契合时少用或 0 条采用完全正常）。`
      );
    } else {
      lines.push(
        `🧭【使用原则】以下为幕后场记提供的低侵入行文参考（幕后便签与符号勿在正文回显，切忌照搬原文、生硬转场或提前点破未落地悬念）：玩家意图与情感流向绝对优先，允许场景自然留白停顿，不必每轮硬造冲突；若玩家本轮输入正转向亲密互动、独处交心或自选日常，请直接跳过任何会打断气氛的外部事件或转场切口，100% 顺着玩家演；仅当下方切口贴合当下互动时自然化用一处并在接球处收笔（不契合或正处高潮兴头时，0 条采用完全正常）。`
      );
    }
  } else if (isKeepBlank) {
    lines.push(
      isRelationGuardAged
        ? `🧭【使用原则】以下为幕后场记提供的当轮关系参考（幕后便签与符号勿在正文回显）：本轮正处高潮、亲密温存、日常沉浸或换盒让戏窗口，不投放额外剧情切口与宏观风向；请完全顺应玩家本轮输入与最新已确认正文事实自然推进，下方前序关系基线中仍生效的长期底线照常保留，与最新正文变化冲突的旧习惯或旧称呼以最新正文为准。`
        : `🧭【使用原则】以下为幕后场记提供的当轮关系底线参考（幕后便签与符号勿在正文回显）：本轮正处高潮、亲密温存、日常沉浸或换盒让戏窗口，不投放额外剧情切口与宏观风向；请完全顺应玩家本轮输入与当下戏眼自然推进，仅守住下方关系与分寸底线。`
    );
  } else {
    lines.push(
      `🧭【使用原则】以下为幕后场记提供的当轮场域与关系底线参考（幕后便签与符号勿在正文回显）：本轮暂无额外候选切口，玩家意图绝对优先，顺应当下互动自然推进即可。`
    );
  }

  if (options.hasExplicitDirectorNote) {
    lines.push(
      `【⚡ 玩家本轮显式指令最高优先】若玩家本轮输入或小纸条已有明确剧情要求，100% 顺从玩家，以下素材全部可跳过不用。`
    );
  }

  if (rhythmLine) {
    lines.push(rhythmLine);
  }

  // 1. Macro Field Pressure (muted completely during keep_blank silence windows so intimate/climax/immersion turns stay uncluttered)
  if (!isKeepBlank) {
    const tideDesc = TIDAL_LABELS[arcWave.tidalPhase] || TIDAL_LABELS.seeding;
    const breathingTag = needsConflictBreathingDip
      ? "（近期连续高张力：若前事已落定阶段结果，建议本轮插一拍喘息波谷，放慢消化余温、生活肌理或关系新常态；若交锋正酣仍在中途，请转换切入角度或摩擦层面推进新进展，避免原地重复同一争执）"
      : needsEmotionalImmersionDip
        ? "（近期连续高浓度情绪投入：顺应当下情绪自然沉淀、余温流动与细腻停顿，切勿强行抛出外部新变故或转场打断氛围）"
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
  }

  // 1b. Top-level Relationship Waterline & Stance Guard (always kept even in keep_blank; aged precedence when post-Brain facts advance)
  if (formattedGuardLine) {
    lines.push(formattedGuardLine);
  }
  // 1c. Optional Public World-Rule & Progression Gravity Guardrail (muted during keep_blank climax/intimacy silence; empty no-op on pure daily/romance chats)
  const safeGravity = stripNegativeSpoilerBans(arcWave.worldGravity);
  if (!isKeepBlank && safeGravity) {
    lines.push(`⛰️【规则与成长重力】${safeGravity}`);
  }
  // 1d. V5.3.3 A02 Tier B Camera-Visible Behavioral Boundaries (0 bytes on ordinary RP; ZERO backstage secrets/verdicts)
  if (a02Boundaries.length > 0) {
    lines.push(`⚔️【局内行为边界】${a02Boundaries.join("；")}`);
  }

  const headerLines = [...lines];

  // 2. Advisory Sparks OR Active Directed Beat (zero backstage secrets)
  const cueLines: string[] = [];
  const scanCueLines: string[] = [];
  if (effectiveDirectedActive && activeDirected) {
    const seq = activeDirected.sequence;
    const beat = activeDirected.beat;
    const beatTitle = `🎬【玩家已确认当前节拍 · 第 ${beat.index + 1}/${seq.beats.length} 拍】`;
    const beatRow = `  · ${cleanDirectedCue || cleanDirectedGoal}${
      cleanDirectedGoal && cleanDirectedCue && cleanDirectedGoal !== cleanDirectedCue
        ? `（本拍落点：${cleanDirectedGoal}）`
        : ""
    }`;
    const beatGuard = `    （玩家最新输入拥有绝对优先权：顺着玩家当下行为自然展开本拍并在交还给玩家的接球处收笔，严禁替玩家代做决定；若玩家本轮明确改道或跳过本拍，完全顺应玩家即可）`;
    cueLines.push(beatTitle, beatRow, beatGuard);
    scanCueLines.push(beatTitle, beatRow);
  } else if (selectedSparks.length > 0 || willRenderClock) {
    const sparkHeading =
      protocolPressure === "assertive"
        ? `💡【本轮核心切口与实质推进（实质落地·仅推世界与NPC主动性）】`
        : protocolPressure === "guided"
          ? `💡【本轮推荐落点（顺势编织·勿抢玩家主控权）】`
          : `💡【台前当轮切口（勿打断玩家当下焦点）】`;
    const scanSparkHeading =
      protocolPressure === "assertive"
        ? `💡【本轮核心切口与实质推进】`
        : protocolPressure === "guided"
          ? `💡【本轮推荐落点】`
          : `💡【台前当轮切口】`;
    const sparkLabel =
      protocolPressure === "assertive"
        ? "核心推进"
        : protocolPressure === "guided"
          ? "推荐落点"
          : "可选切口";
    cueLines.push(sparkHeading);
    scanCueLines.push(scanSparkHeading);
    selectedSparks.forEach((sp, i) => {
      if (sp.inProgress && sp.sourceType !== "trace") {
        const cleanProgress = stripNegativeSpoilerBans(sp.inProgressSummary || "");
        const topicLabel = stripNegativeSpoilerBans(sp.focusTag || sp.sourceId || "当前交互");
        // Conservative verbatim pass-through (after spoiler-ban scrub only): deterministic code
        // must NEVER slice, rewrite, or drop natural-language conditions, negations, or subjects.
        const cleanStance = stripNegativeSpoilerBans(sp.characterStance);
        const stancePart = cleanStance
          ? `\n     ↳ 原切口行为分寸参考（以最新正文与已确认进展为最高依据，已翻篇的起手情绪或一次性动作请直接顺最新进展更新）：${cleanStance}`
          : "";
        const contTag = `[进行中承接 | 顺势续演或自然收尾]`;
        const contBody = cleanProgress
          ? `沿前文已展开互动继续推进一步（最新公开进展：${cleanProgress}）；只演眼前一拍，若双方已告一段落可直接顺势收束让戏，勿倒带重演开场起手。`
          : `沿前文已起手的「${topicLabel}」互动继续顺势推进一步或自然收尾；只演眼前一拍，勿倒带重演开场起手。`;
        const row = `  ${i + 1}. ${contTag} ${contBody}${stancePart}`;
        cueLines.push(row);
        scanCueLines.push(row);
        return;
      }
      const cleanStance = stripNegativeSpoilerBans(sp.characterStance);
      const stancePart = cleanStance
        ? `\n     ↳ 角色局内姿态指向：${cleanStance}`
        : "";
      const cleanTrigger = stripNegativeSpoilerBans(sp.trigger_hint);
      const isDemotedMixedSafeExit = hasMixedAutoSafeExitDemotion && Boolean(sp.isSafeExit);
      const cardLabel = isDemotedMixedSafeExit ? "可选退路（轻托备选）" : sparkLabel;
      const tag = cleanTrigger ? `[${cardLabel} | 适用时机:${cleanTrigger}]` : `[${cardLabel}]`;
      const cleanSparkText = stripNegativeSpoilerBans(sp.onstage_spark);
      const demoteNote = isDemotedMixedSafeExit
        ? "（仅作低压力退路备选，切勿按主推进强推）"
        : "";
      const row = `  ${i + 1}. ${tag} ${cleanSparkText}${demoteNote}${stancePart}`;
      cueLines.push(row);
      scanCueLines.push(row);
    });
    if (willRenderClock) {
      const clk = readyClocks[0];
      const cleanClockTrigger = stripNegativeSpoilerBans(clk.trigger_hint) || "气氛自然契合时";
      const cleanClockSign = stripNegativeSpoilerBans(clk.onstage_sign);
      if (cleanClockSign) {
        const clkRow = `  ${selectedSparks.length + 1}. [外界已就绪 | 语境:${cleanClockTrigger}] ${cleanClockSign}`;
        cueLines.push(clkRow);
        scanCueLines.push(clkRow);
      }
    }
  }

  // 2b. Low-Gravity Background Detail (deliberately avoids "伏笔/埋线" wording in @D0 so the prose model
  //     keeps it understated and never puts an unnatural spotlight on it, regardless of pressure mode)
  if (stagedTraceCard && stagedTraceId) {
    const traceHeader = `🍃【低重力背景微痕（仅此一轮·点到即止）】`;
    const cleanTraceTrigger = stripNegativeSpoilerBans(stagedTraceCard.trigger_hint) || "场景自然契合时";
    const traceBody = `  · [语境:${cleanTraceTrigger}] ${cleanTraceMotif}`;
    const traceNote = `    （若本轮场景与节奏契合，可顺着在场人物的视线、举止或对风声的反应自然带过，点到即止、不喧宾夺主；若当前语境不合请直接略过）`;
    const scanTraceNote = `    （仅作背景细节，契合时顺手带过、不喧宾夺主；不合则略）`;
    cueLines.push(traceHeader, traceBody, traceNote);
    scanCueLines.push(traceHeader, traceBody, scanTraceNote);
  }

  lines.push(...cueLines);
  lines.push(`</director_guidance>`);

  const d0Text = lines.join("\n");
  const d0HeaderText = [...headerLines, `</director_guidance>`].join("\n");
  const d0CuesText =
    scanCueLines.length > 0
      ? [`<director_stage_cues>`, ...scanCueLines, `</director_stage_cues>`].join("\n")
      : "";

  const stageMode = isManualKeepBlank
    ? "manual_keep_blank"
    : isDirectiveFreezeBlank
      ? "directive_freeze_blank"
      : isReplanKeepBlank
        ? "replan_keep_blank"
        : isUnreviewedHoldBlank
          ? "unreviewed_hold_blank"
          : isKeepBlank && isClimaxBlank
            ? "climax_blank"
            : effectiveDirectedActive
              ? "directed_beat"
              : isClimaxBlank && !isKeepBlank
                ? "climax_override"
                : decelASuppressedByAssertive
                  ? "decelerate_assertive_override"
                  : state.micro.nextD0Action === "pick"
                    ? "play_picks"
                    : "auto";

  const suppressionReasons: string[] = [];
  if (isManualKeepBlank) {
    suppressionReasons.push("manual_keep_blank");
  } else if (isDirectiveFreezeBlank) {
    suppressionReasons.push("directive_freeze_blank");
  } else if (isReplanKeepBlank) {
    suppressionReasons.push("replan_keep_blank");
    if (isCooldownReserveHold(state.micro)) {
      suppressionReasons.push("safe_exit_or_unreviewed_reserve_held_in_cooldown");
    }
  } else if (isUnreviewedHoldBlank) {
    suppressionReasons.push("unreviewed_hold_blank");
  } else if (isKeepBlank && isClimaxBlank) {
    suppressionReasons.push("climax_blank");
  }
  if (decelASuppressedByAssertive) {
    suppressionReasons.push("decelerate_a_suppressed_by_assertive");
  }
  if (safeExitAutoPressureCapped) {
    suppressionReasons.push("safe_exit_auto_pressure_capped");
  }
  if (hasMixedAutoSafeExitDemotion) {
    suppressionReasons.push("safe_exit_mixed_pick_demoted");
  }
  if (
    !isManualKeepBlank &&
    !isManualPick &&
    !isDirectiveFreezeBlank &&
    Array.isArray(state.micro.lastEmptyPickDiagnostics) &&
    state.micro.lastEmptyPickDiagnostics.length > 0
  ) {
    for (const diag of state.micro.lastEmptyPickDiagnostics) {
      const code = `empty_pick:${diag}`;
      if (!suppressionReasons.includes(code)) {
        suppressionReasons.push(code);
      }
    }
  }

  if (options.hasExplicitDirectorNote) {
    const requestedHighPressure =
      options.d0PressureMode === "guided" ||
      options.d0PressureMode === "assertive" ||
      (options.d0PressureMode === "auto" &&
        (state.micro.lastD0Pressure === "guided" || state.micro.lastD0Pressure === "assertive"));
    if (requestedHighPressure) {
      suppressionReasons.push("explicit_note_pressure_yield");
    }
    if (selectedTraces.length > 0 && !stagedTraceId) {
      suppressionReasons.push("explicit_note_trace_suppressed");
    }
  }

  if (!isKeepBlank && explicitPickIds.length > 0) {
    if (trimmedAutoPickIds.size > 0) {
      suppressionReasons.push(
        `capped_by_max_plot_sparks:${Array.from(trimmedAutoPickIds).join(",")}`
      );
    }
    const traceSuppressedIds = new Set(
      options.hasExplicitDirectorNote && !stagedTraceId ? selectedTraces.map((t) => t.id) : []
    );
    const unavailablePlanned = explicitPickIds.filter(
      (pid) =>
        !selectedSparkIds.includes(pid) &&
        !traceSuppressedIds.has(pid) &&
        !trimmedAutoPickIds.has(pid)
    );
    if (unavailablePlanned.length > 0) {
      suppressionReasons.push(`planned_ids_unavailable:${unavailablePlanned.join(",")}`);
    }
  }

  if (isRelationGuardAged) {
    suppressionReasons.push("relation_guard_aged_precedence");
  }
  if (!isKeepBlank && state.micro.staleOnstageDirection) {
    suppressionReasons.push("stale_onstage_muted");
  }
  if (!isKeepBlank && !hasStageCues) {
    suppressionReasons.push("no_eligible_cues");
  }

  const cuePreviewParts: string[] = [];
  if (effectiveDirectedActive && activeDirected) {
    const seq = activeDirected.sequence;
    const beat = activeDirected.beat;
    const label = cleanDirectedCue || cleanDirectedGoal;
    cuePreviewParts.push(
      `directed[${beat.index + 1}/${seq.beats.length}]:${label.slice(0, 24)}${label.length > 24 ? "…" : ""}`
    );
  }
  for (const sp of selectedSparks) {
    const clean = stripNegativeSpoilerBans(sp.onstage_spark);
    if (clean) cuePreviewParts.push(`${sp.id}:${clean.slice(0, 24)}${clean.length > 24 ? "…" : ""}`);
  }
  if (stagedTraceId && cleanTraceMotif) {
    cuePreviewParts.push(
      `${stagedTraceId}(微痕):${cleanTraceMotif.slice(0, 20)}${cleanTraceMotif.length > 20 ? "…" : ""}`
    );
  }
  if (willRenderClock && readyClocks[0]) {
    cuePreviewParts.push(`clock:${readyClocks[0].title || readyClocks[0].id}`);
  }
  if (a02Boundaries.length > 0) {
    cuePreviewParts.push(`A02边界(${a02Boundaries.length})`);
  }
  const injectedD0Summary = `mode=${protocolMode}, ${d0Text.length}字${
    isDirectiveFreezeBlank
      ? ", 新钉板暂缓旧切口仅保底线"
      : isKeepBlank
        ? ", 留白仅保底线"
        : ""
  }${cuePreviewParts.length > 0 ? ` | ${cuePreviewParts.join(" ; ")}` : " | 无台前切口"}`;

  return {
    d0Text,
    d0HeaderText,
    d0CuesText,
    selectedSparkIds,
    stagedTraceId,
    effectivePressure,
    plannedSparkIds: [...explicitPickIds],
    stageMode,
    suppressionReasons,
    injectedD0Summary,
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
