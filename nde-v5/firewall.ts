import { normalizeVolumeTitle } from "./state";
import type {
  BridgePayload,
  D0PressureLevel,
  D0PressureMode,
  NdeV5State,
  SparkItem,
  TidalPhase,
} from "./types";

const TIDAL_LABELS: Record<TidalPhase, string> = {
  seeding: "蓄水铺垫（忌突兀硬刷外部大危机；初遇期放慢立住人物脾性、处境规则与相处分寸，已有交集后则借日常共处沉淀默契与生活肌理，顺手最多轻落 1 枚细痕）",
  rising: "涨潮发酵（气氛出现空档时，可让旧事余波、暗线或言行反差露一点苗头，借外部事态或室内话锋推动轻中度试探与拉扯）",
  peak: "洪峰质变（前期铺垫已熟透，支持外部正面交锋或室内深度交底摊牌，允许关系防线与局势发生不可逆推进）",
  aftermath: "退潮余波（大事或交锋刚落，切忌仓促抛新危机；放慢呼吸写透善后余温、互露软肋、沉淀新关系常态，让情绪与变化自然落定）",
};

export interface CompileCompassOptions {
  hasExplicitDirectorNote?: boolean;
  d0PressureMode?: D0PressureMode;
  d0RespectClimaxBlank?: boolean;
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
}

export function getKeepBlankState(
  state: NdeV5State,
  options: { d0RespectClimaxBlank?: boolean } = {}
): {
  isManualKeepBlank: boolean;
  isReplanKeepBlank: boolean;
  isClimaxBlank: boolean;
  isKeepBlank: boolean;
} {
  const rawKeepBlank = state.micro.nextD0Action === "keep_blank";
  const isManualKeepBlank =
    rawKeepBlank && Boolean(state.micro.nextD0Reason?.includes("手动"));
  const isReplanKeepBlank =
    rawKeepBlank && state.micro.lastPartnerWakeDecision !== "no";
  const isClimaxBlank =
    rawKeepBlank && !isManualKeepBlank && !isReplanKeepBlank;
  const respectClimaxBlank = options.d0RespectClimaxBlank !== false;
  const isKeepBlank =
    rawKeepBlank &&
    (respectClimaxBlank || isManualKeepBlank || isReplanKeepBlank);
  return {
    isManualKeepBlank,
    isReplanKeepBlank,
    isClimaxBlank,
    isKeepBlank,
  };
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

const NEGATIVE_SPOILER_BAN_RE =
  /(?:严禁|不可|不要|切忌|切勿|禁止|绝不|不得|不能|尚未到|勿在台前).{0,14}(?:点破|剧透|揭穿|揭露|揭开|透露|说出|暴露|挑明|拆穿|道出|戳破|知晓)/;

/**
 * Strips negative "do not reveal [secret]" White-Bear spoiler clauses or parentheticals
 * from live onstage strings (`onstageDirection`, `onstage_spark`, `characterStance`, trace motif, `nonSpoilerGuard`).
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

const URGENCY_WEIGHT: Record<SparkItem["urgency"], number> = { ready: 3, brewing: 2, casual: 1 };

function getEligibleSortedCards(sparks: SparkItem[]): SparkItem[] {
  return sparks
    .filter(
      (s) =>
        s.status === "available" &&
        !s.blockedLeak &&
        s.onstage_spark &&
        stripNegativeSpoilerBans(s.onstage_spark)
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
  const normals = getEligibleSortedCards(state.macro.sparks || []).filter(
    (s) => s.sourceType !== "trace"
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
    return {
      d0Text: "",
      d0HeaderText: "",
      d0CuesText: "",
      selectedSparkIds: [],
      stagedTraceId: null,
      effectivePressure: "subtle",
    };
  }

  const { isClimaxBlank, isKeepBlank } = getKeepBlankState(state, options);
  const effectivePressure = resolveEffectiveD0Pressure(state, options);
  const protocolPressure: D0PressureLevel = isKeepBlank ? "subtle" : effectivePressure;

  const { arcWave, sparks, clocks, pacingNote, onstageDirection } = state.macro;
  const ecg = state.micro.tensionHistory || [];
  const lastThree = ecg.slice(-3);
  const needsBreathingDip =
    lastThree.length === 3 && lastThree.every((x) => x.level === "peak" || x.level === "friction");

  const candidates = getEligibleSortedCards(sparks);

  // @legacy V5.0 ready clocks with onstage_sign (empty no-op on V5.1+ natural-prose chats)
  const readyClocks = isKeepBlank
    ? []
    : clocks.filter((c) => c.status === "ready" && c.onstage_sign?.trim());

  const explicitPickIds =
    Array.isArray(state.micro.nextD0PickIds) && state.micro.nextD0PickIds.length > 0
      ? state.micro.nextD0PickIds
      : state.micro.nextD0PickId
        ? [state.micro.nextD0PickId]
        : [];

  let selectedCards: SparkItem[] = [];
  if (!isKeepBlank) {
    if (explicitPickIds.length > 0) {
      for (const pid of explicitPickIds) {
        const found = candidates.find((s) => s.id === pid);
        if (found && !selectedCards.includes(found)) {
          selectedCards.push(found);
        }
      }
    } else if ((state.micro.turnsSinceBrain || 0) === 0 || isClimaxBlank) {
      selectedCards = selectDefaultFirstTurnSparks(state);
    }
  }

  const selectedSparks = selectedCards.filter((s) => s.sourceType !== "trace");
  const selectedTraces = selectedCards.filter((s) => s.sourceType === "trace");
  const willRenderClock =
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
  const hasStageCues = selectedSparks.length > 0 || willRenderClock || Boolean(stagedTraceId);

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
        `🧭【使用原则】以下为幕后导演拍板的当轮核心切口推进（幕后便签与符号勿在正文回显）：仅增强世界运转与 NPC 主动性，严禁替玩家做决定、代写台词或剥夺操控权；除非玩家本轮直接反向掀桌或给出显式指令，请围绕下方核心切口在本轮正文实质落地推进或让 NPC 主动出招破局，确保本轮产生清晰可见的局势、情绪或关系进展。`
      );
    } else if (protocolPressure === "guided") {
      lines.push(
        `🧭【使用原则】以下为幕后场记提供的当轮推进风向（幕后便签与符号勿在正文回显）：玩家意图与显式指令最高优先，绝不替玩家做决定或代写台词；只要不与玩家本轮明确走向冲突，请优先将下方推荐切口自然编织进本轮正文，借世界或 NPC 的合理动作推进至少一拍实质变化（若玩家本轮正转向亲密温存、深度交心或自选日常，可放轻力度顺势承接或跳过冲突类外事）。`
      );
    } else {
      lines.push(
        `🧭【使用原则】以下为幕后场记提供的当轮行文风向参考（幕后便签与符号勿在正文回显）：玩家意图绝对优先；若玩家本轮输入正转向亲密互动、独处交心或自选日常，请直接跳过任何会打断气氛的外部事件或转场切口，100% 顺着玩家演；仅当下方切口本身就是贴合当下互动的情绪细节、表里分寸或自然延续时，单轮最多择一轻融（不契合或正处高潮兴头时，0条采用完全正常）。`
      );
    }
  } else if (isKeepBlank) {
    lines.push(
      `🧭【使用原则】以下为幕后场记提供的当轮关系底线参考（幕后便签与符号勿在正文回显）：本轮正处高潮、亲密温存、日常沉浸或换盒让戏窗口，不投放额外剧情切口与宏观风向；请完全顺应玩家本轮输入与当下戏眼自然推进，仅守住下方关系与分寸底线。`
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

  // 1. Macro Field Pressure (muted completely during keep_blank silence windows so intimate/climax/immersion turns stay uncluttered)
  if (!isKeepBlank) {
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
  }

  // 1b. Top-level Relationship Waterline & Stance Guard (always kept even in keep_blank)
  const safeGuard = stripNegativeSpoilerBans(arcWave.nonSpoilerGuard);
  if (safeGuard) {
    lines.push(`⚖️【关系与分寸】${safeGuard}`);
  }
  // 1c. Optional Public World-Rule & Progression Gravity Guardrail (muted during keep_blank climax/intimacy silence; empty no-op on pure daily/romance chats)
  const safeGravity = stripNegativeSpoilerBans(arcWave.worldGravity);
  if (!isKeepBlank && safeGravity) {
    lines.push(`⛰️【规则与成长重力】${safeGravity}`);
  }

  const headerLines = [...lines];

  // 2. Advisory Sparks (onstage_spark verbatim + optional in-scene characterStance, ZERO backstage secrets)
  const cueLines: string[] = [];
  const scanCueLines: string[] = [];
  if (selectedSparks.length > 0 || willRenderClock) {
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
      const tag = `[${sparkLabel} | 适用时机:${sp.trigger_hint}]`;
      const cleanSparkText = stripNegativeSpoilerBans(sp.onstage_spark);
      const cleanStance = stripNegativeSpoilerBans(sp.characterStance);
      const stancePart = cleanStance
        ? `\n     ↳ 角色局内姿态指向：${cleanStance}`
        : "";
      const row = `  ${i + 1}. ${tag} ${cleanSparkText}${stancePart}`;
      cueLines.push(row);
      scanCueLines.push(row);
    });
    if (willRenderClock) {
      const clk = readyClocks[0];
      const clkRow = `  ${selectedSparks.length + 1}. [外界已就绪 | 语境:${clk.trigger_hint || "气氛自然契合时"}] ${stripNegativeSpoilerBans(clk.onstage_sign)}`;
      cueLines.push(clkRow);
      scanCueLines.push(clkRow);
    }
  }

  // 2b. Low-Gravity Background Detail (deliberately avoids "伏笔/埋线" wording in @D0 so the prose model
  //     keeps it understated and never puts an unnatural spotlight on it, regardless of pressure mode)
  if (stagedTraceCard && stagedTraceId) {
    const traceHeader = `🍃【低重力背景微痕（仅此一轮·点到即止）】`;
    const traceBody = `  · [语境:${stagedTraceCard.trigger_hint}] ${cleanTraceMotif}`;
    const traceNote = `    （若本轮场景与节奏契合，可顺着在场人物的视线、举止或对风声的反应自然带过，点到即止、不喧宾夺主；若当前语境不合请直接略过）`;
    const scanTraceNote = `    （仅作背景细节，契合时顺手带过、不喧宾夺主；不合则略）`;
    cueLines.push(traceHeader, traceBody, traceNote);
    scanCueLines.push(traceHeader, traceBody, scanTraceNote);
  }

  lines.push(...cueLines);
  lines.push(`</director_guidance>`);

  const d0HeaderText = [...headerLines, `</director_guidance>`].join("\n");
  const d0CuesText =
    scanCueLines.length > 0
      ? [`<director_stage_cues>`, ...scanCueLines, `</director_stage_cues>`].join("\n")
      : "";

  return {
    d0Text: lines.join("\n"),
    d0HeaderText,
    d0CuesText,
    selectedSparkIds,
    stagedTraceId,
    effectivePressure,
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
