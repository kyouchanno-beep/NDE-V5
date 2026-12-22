import { clonePlain, createDefaultState } from "../nde-v5/state";
import type { RawChatMessage } from "../nde-v5/harvester";
import type { NdeV5State } from "../nde-v5/types";
import {
  extractCleanTurnProse,
  hashFullString,
  segmentParagraphIntoIntactUnits,
} from "./isolation";
import type {
  CuratorChatTurn,
  CuratorSourceBundle,
  TavernImportGap,
  TavernImportReport,
} from "./types";

interface RawTavernHeaderLine {
  user_name?: unknown;
  character_name?: unknown;
  create_date?: unknown;
  chat_metadata?: Record<string, unknown>;
}

interface RawTavernMessageLine {
  name?: unknown;
  is_user?: unknown;
  is_system?: unknown;
  mes?: unknown;
  swipes?: unknown;
  swipe_id?: unknown;
  swipe_info?: unknown;
  variables?: unknown;
  extra?: Record<string, unknown>;
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return Boolean(v) && typeof v === "object" && !Array.isArray(v);
}

function cleanShortString(v: unknown): string {
  return typeof v === "string" ? v.trim() : "";
}

/**
 * SillyTavern 1.20.1 single-chat header protocol placeholder (`"unused"`).
 * Applied strictly to header `user_name` / `character_name` fields per known file-header convention,
 * never generalized into a natural-language wordlist.
 */
function cleanTavernHeaderName(v: unknown): string {
  const s = cleanShortString(v);
  if (!s || s.toLowerCase() === "unused") return "";
  return s;
}

function isLikelyHeaderLine(obj: Record<string, unknown>): boolean {
  if ("mes" in obj || "swipes" in obj || "is_user" in obj) return false;
  return (
    "user_name" in obj ||
    "character_name" in obj ||
    "chat_metadata" in obj ||
    "create_date" in obj
  );
}

function deriveTitleFromFileName(fileName?: string): string {
  const clean = String(fileName || "").trim();
  if (!clean) return "";
  return clean.replace(/\.(jsonl|json|txt)$/i, "").trim();
}

function extractOptionalNdeState(
  chatMetadata: Record<string, unknown> | undefined,
  bindingKey: string,
  sessionId: string
): { state: NdeV5State; hasNdeMetadata: boolean; auditSecretMarkers: string[] } {
  const baseState = createDefaultState(bindingKey);
  baseState.chatSessionId = sessionId;

  if (!chatMetadata || !isPlainObject(chatMetadata)) {
    return { state: baseState, hasNdeMetadata: false, auditSecretMarkers: [] };
  }

  const rawNde =
    chatMetadata.nde_v5_story_ecology ??
    chatMetadata.nde_v5_story_ecology_beta ??
    chatMetadata.nde_v5_state;

  if (!isPlainObject(rawNde)) {
    return { state: baseState, hasNdeMetadata: false, auditSecretMarkers: [] };
  }

  const rawMacro = isPlainObject(rawNde.macro) ? rawNde.macro : null;
  const rawMicro = isPlainObject(rawNde.micro) ? rawNde.micro : null;
  if (!rawMacro && !rawMicro) {
    return { state: baseState, hasNdeMetadata: false, auditSecretMarkers: [] };
  }

  const mergedState: NdeV5State = {
    ...baseState,
    enabled: typeof rawNde.enabled === "boolean" ? rawNde.enabled : baseState.enabled,
    directives: Array.isArray(rawNde.directives)
      ? clonePlain(rawNde.directives as NdeV5State["directives"])
      : baseState.directives,
    macro: {
      ...baseState.macro,
      ...(rawMacro ? clonePlain(rawMacro as Partial<NdeV5State["macro"]>) : {}),
      latestBrainNotes: "",
    },
    micro: {
      ...baseState.micro,
      ...(rawMicro ? clonePlain(rawMicro as Partial<NdeV5State["micro"]>) : {}),
    },
  };

  const auditSecretMarkers: string[] = [];
  if (typeof mergedState.macro.backstageVault === "string" && mergedState.macro.backstageVault.trim()) {
    auditSecretMarkers.push(mergedState.macro.backstageVault.trim().slice(0, 24));
  }
  for (const s of Array.isArray(mergedState.macro.seeds) ? mergedState.macro.seeds : []) {
    if (s?.secret_truth?.trim()) auditSecretMarkers.push(s.secret_truth.trim());
  }
  for (const h of Array.isArray(mergedState.macro.hardLedgers) ? mergedState.macro.hardLedgers : []) {
    if (h?.backstageVerdict?.trim()) auditSecretMarkers.push(h.backstageVerdict.trim());
  }

  return {
    state: mergedState,
    hasNdeMetadata: true,
    auditSecretMarkers: Array.from(new Set(auditSecretMarkers)),
  };
}

/**
 * Parses a local SillyTavern single-chat `.jsonl` file into a strictly player-safe,
 * read-only `CuratorSourceBundle` + honest `TavernImportReport`.
 *
 * Hard Guarantees:
 * 1) Runs 100% locally in memory — never uploads, mutates, or executes HTML/scripts;
 * 2) Distinguishes header metadata, system lines, opening (F0), player input, active assistant
 *    swipe (`swipe_id`), summary-only records, and variables while preserving exact floor indices;
 * 3) Physically discards all non-selected `swipes`, `swipe_info`, `variables`, and `extra.reasoning`;
 * 4) Reuses `extractCleanTurnProse` (parent-first scope-aware protocol isolation aligned with
 *    `nde-v5/harvester.ts` protocol/protected-prose tags) and fails closed on malformed lines,
 *    internal-block-only floors, or unrecognized custom wrappers;
 * 5) Works with zero NDE metadata; when NDE metadata is present in `chat_metadata`, loads it into
 *    `bundle.state` so Track A's unified firewall physically strips backstage secrets before rendering.
 */
export function importTavernJsonlForCurator(
  rawText: string,
  opts?: { fileName?: string }
):
  | { ok: true; bundle: CuratorSourceBundle; report: TavernImportReport }
  | { ok: false; error: string } {
  const text = String(rawText || "").replace(/^\uFEFF/, "");
  const rawLines = text.split(/\r?\n/);
  const nonEmptyEntries: Array<{ lineNumber: number; raw: string }> = [];
  for (let i = 0; i < rawLines.length; i++) {
    const trimmed = rawLines[i].trim();
    if (trimmed) {
      nonEmptyEntries.push({ lineNumber: i + 1, raw: trimmed });
    }
  }

  if (nonEmptyEntries.length === 0) {
    return {
      ok: false,
      error: "文件为空，请选择包含聊天记录的酒馆 .jsonl 文件。",
    };
  }

  // Detect single-object NDE Eval Snapshot JSON uploaded by mistake
  if (nonEmptyEntries.length === 1) {
    try {
      const single = JSON.parse(nonEmptyEntries[0].raw);
      if (isPlainObject(single) && single.kind === "nde_eval_brain_snapshot") {
        return {
          ok: false,
          error: "检测到标准 NdeEvalSnapshotV1 快照 JSON，请使用旁边的「导入 NDE 快照」按钮。",
        };
      }
    } catch {
      // Handled below as malformed JSONL
    }
  } else {
    // Also detect pretty-printed multi-line JSON snapshot (`{` on line 1)
    try {
      const fullParsed = JSON.parse(text);
      if (isPlainObject(fullParsed) && fullParsed.kind === "nde_eval_brain_snapshot") {
        return {
          ok: false,
          error: "检测到标准 NdeEvalSnapshotV1 快照 JSON，请使用旁边的「导入 NDE 快照」按钮。",
        };
      }
    } catch {
      // Expected for standard JSONL
    }
  }

  let hasHeaderMetadata = false;
  let userName = "";
  let charName = "";
  let createDate = "";
  let chatMetadata: Record<string, unknown> | undefined;
  let startIdx = 0;

  let variableFloorsStripped = 0;
  let hiddenReasoningFloorsStripped = 0;
  let internalBlockFloorsStripped = 0;
  let discardedSwipeCount = 0;
  let systemLineCount = 0;
  let malformedLineCount = 0;
  let proseTurnCount = 0;
  let userTurnCount = 0;
  let assistantTurnCount = 0;
  let summaryOnlyCount = 0;
  const gaps: TavernImportGap[] = [];

  // Inspect first non-empty line for optional SillyTavern header metadata
  try {
    const firstParsed = JSON.parse(nonEmptyEntries[0].raw);
    if (isPlainObject(firstParsed) && isLikelyHeaderLine(firstParsed)) {
      const header = firstParsed as RawTavernHeaderLine;
      hasHeaderMetadata = true;
      userName = cleanTavernHeaderName(header.user_name);
      charName = cleanTavernHeaderName(header.character_name);
      createDate = cleanShortString(header.create_date);
      if (isPlainObject(header.chat_metadata)) {
        chatMetadata = header.chat_metadata;
        if (chatMetadata.variables !== undefined && chatMetadata.variables !== null) {
          variableFloorsStripped += 1;
        }
      }
      startIdx = 1;
    }
  } catch {
    // Line 1 itself is malformed — will be recorded in the message loop below
  }

  const chat: RawChatMessage[] = [];
  const discoveredValidUserNames: string[] = [];
  const discoveredValidCharNames: string[] = [];
  const discoveredFallbackUserNames: string[] = [];
  const discoveredFallbackCharNames: string[] = [];

  for (let idx = startIdx; idx < nonEmptyEntries.length; idx++) {
    const { lineNumber, raw } = nonEmptyEntries[idx];
    const floor = chat.length;

    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      malformedLineCount += 1;
      gaps.push({
        floor,
        lineNumber,
        kind: "malformed_json",
        reason: `第 ${lineNumber} 行（F${floor}）JSON 损坏无法解析，已跳过该楼并保留后续楼层编号。`,
      });
      chat.push({ mes: "", is_user: false, is_system: true, swipe_id: 0 });
      continue;
    }

    if (!isPlainObject(parsed)) {
      malformedLineCount += 1;
      gaps.push({
        floor,
        lineNumber,
        kind: "malformed_json",
        reason: `第 ${lineNumber} 行（F${floor}）不是消息对象，已跳过并保留后续楼层编号。`,
      });
      chat.push({ mes: "", is_user: false, is_system: true, swipe_id: 0 });
      continue;
    }

    const msg = parsed as RawTavernMessageLine;
    const extraObj = isPlainObject(msg.extra) ? msg.extra : undefined;
    const isSystem =
      msg.is_system === true ||
      extraObj?.is_system === true ||
      extraObj?.type === "narrator_system";

    if (msg.variables !== undefined && msg.variables !== null) {
      variableFloorsStripped += 1;
    }
    if (extraObj && (extraObj.reasoning || extraObj.thinking)) {
      hiddenReasoningFloorsStripped += 1;
    }

    if (isSystem) {
      systemLineCount += 1;
      gaps.push({
        floor,
        lineNumber,
        kind: "system_line",
        reason: `第 ${lineNumber} 行（F${floor}）为系统行，已跳过不纳入正文（保留楼层定位）。`,
      });
      chat.push({ mes: "", is_user: false, is_system: true, swipe_id: 0 });
      continue;
    }

    const isUser = msg.is_user === true;
    const role: "user" | "assistant" = isUser ? "user" : "assistant";
    const speakerName = cleanShortString(msg.name);
    if (speakerName) {
      if (isUser) discoveredFallbackUserNames.push(speakerName);
      else discoveredFallbackCharNames.push(speakerName);
    }

    const swipesArr = Array.isArray(msg.swipes) ? msg.swipes : null;
    const swipeCount = swipesArr ? swipesArr.length : 1;
    if (swipesArr && swipesArr.length > 1) {
      discardedSwipeCount += swipesArr.length - 1;
    }

    const swipeId =
      typeof msg.swipe_id === "number" && Number.isInteger(msg.swipe_id) && msg.swipe_id >= 0
        ? msg.swipe_id
        : 0;

    // Resolve ONLY the active swipe text — NEVER touch non-selected swipes[j] (j !== swipeId)!
    let activeMes = "";
    let swipeOutOfBounds = false;
    if (typeof msg.mes === "string" && msg.mes.length > 0) {
      activeMes = msg.mes;
    } else if (swipesArr) {
      if (swipeId < swipesArr.length && typeof swipesArr[swipeId] === "string") {
        activeMes = swipesArr[swipeId] as string;
      } else if (swipeId >= swipesArr.length) {
        swipeOutOfBounds = true;
        gaps.push({
          floor,
          lineNumber,
          kind: "swipe_out_of_bounds",
          reason: `第 ${lineNumber} 行（F${floor}）swipe_id=${swipeId} 超出 swipes 长度（${swipesArr.length}），未回退到旧稿。`,
        });
      }
    }

    if (!activeMes.trim()) {
      if (!swipeOutOfBounds) {
        gaps.push({
          floor,
          lineNumber,
          kind: "empty_message",
          reason: `第 ${lineNumber} 行（F${floor}）内容为空，未纳入正文。`,
        });
      }
      chat.push({ mes: "", is_user: isUser, is_system: true, swipe_id: swipeId });
      continue;
    }

    const cleaned = extractCleanTurnProse(activeMes, role);
    if (cleaned.hadInternalBlocksStripped) {
      internalBlockFloorsStripped += 1;
    }
    if (cleaned.gapKind && cleaned.gapNotice) {
      gaps.push({
        floor,
        lineNumber,
        kind: cleaned.gapKind,
        reason: `F${floor}（第 ${lineNumber} 行）：${cleaned.gapNotice}`,
      });
    }

    if (!cleaned.prose && !cleaned.summary) {
      // Fail-closed: physically omit unconfirmed internal text from stored chat slot!
      chat.push({ mes: "", is_user: isUser, is_system: true, swipe_id: swipeId });
      continue;
    }

    if (speakerName) {
      if (isUser) discoveredValidUserNames.push(speakerName);
      else discoveredValidCharNames.push(speakerName);
    }

    if (cleaned.prose) {
      proseTurnCount += 1;
      if (isUser) userTurnCount += 1;
      else assistantTurnCount += 1;
    } else if (cleaned.summary) {
      summaryOnlyCount += 1;
    }

    const sanitizedMes = cleaned.summary
      ? cleaned.prose
        ? `<summary>${cleaned.summary}</summary>\n${cleaned.prose}`
        : `<summary>${cleaned.summary}</summary>`
      : cleaned.prose;

    chat.push({
      mes: sanitizedMes,
      is_user: isUser,
      is_system: false,
      swipe_id: swipeId,
      extra: {
        __curatorFloorMeta: {
          isOpening: floor === 0 && !isUser,
          speakerName: speakerName || undefined,
          swipeCount: swipeCount > 1 ? swipeCount : undefined,
          hadInternalBlocksStripped: cleaned.hadInternalBlocksStripped || undefined,
          gapNotice: cleaned.gapNotice || undefined,
        },
      },
    });
  }

  if (proseTurnCount === 0 && summaryOnlyCount === 0) {
    return {
      ok: false,
      error:
        malformedLineCount > 0
          ? `未能解析出任何可确认的公开正文或摘要（检测到 ${malformedLineCount} 行损坏 JSON，${gaps.length} 处缺口）。`
          : "未在该 JSONL 文件中发现可确认的公开正文或摘要内容（仅含系统行或未确认内部块）。",
    };
  }

  const resolvedUserName =
    userName || discoveredValidUserNames[0] || discoveredFallbackUserNames[0] || "玩家";
  const resolvedCharName =
    charName || discoveredValidCharNames[0] || discoveredFallbackCharNames[0] || "角色";
  const fileTitle = deriveTitleFromFileName(opts?.fileName);
  const contentHash = hashFullString(`${opts?.fileName || ""}:${text}`).slice(0, 14);
  const scenarioId = `tavern_jsonl_${contentHash}`;
  const bindingKey = `tavern_jsonl:${contentHash}`;

  const { state, hasNdeMetadata, auditSecretMarkers } = extractOptionalNdeState(
    chatMetadata,
    bindingKey,
    scenarioId
  );

  const storyTitle =
    fileTitle ||
    (hasNdeMetadata && state.macro.arcWave?.volumeTitle?.trim()) ||
    (resolvedCharName !== "角色" ? `${resolvedCharName} · 酒馆存档` : "本地酒馆聊天存档");

  const report: TavernImportReport = {
    fileName: opts?.fileName || "local-chat.jsonl",
    totalLines: nonEmptyEntries.length,
    hasHeaderMetadata,
    hasNdeMetadata,
    totalMessageSlots: chat.length,
    proseTurnCount,
    userTurnCount,
    assistantTurnCount,
    summaryOnlyCount,
    systemLineCount,
    malformedLineCount,
    discardedSwipeCount,
    variableFloorsStripped,
    hiddenReasoningFloorsStripped,
    internalBlockFloorsStripped,
    gaps,
  };

  const subtitleParts = [
    `本地酒馆 JSONL · F0–F${Math.max(0, chat.length - 1)}`,
    `正文 ${proseTurnCount} 楼`,
    hasNdeMetadata ? "含 NDE 元数据（幕后已物理隔离）" : "纯聊天存档（无 NDE 元数据）",
  ];
  if (createDate) subtitleParts.push(createDate);

  const bundle: CuratorSourceBundle = {
    scenarioId,
    title: storyTitle,
    subtitle: subtitleParts.join(" · "),
    genreLabel: hasNdeMetadata ? "本地酒馆存档（含 NDE）" : "本地酒馆存档",
    userName: resolvedUserName,
    charName: resolvedCharName,
    chatBindingKey: bindingKey,
    state,
    chat,
    sourceOrigin: "imported_tavern_jsonl",
    importReport: report,
    auditSecretMarkers: auditSecretMarkers.length > 0 ? auditSecretMarkers : undefined,
    demoOffscreenActors: undefined,
  };

  return { ok: true, bundle, report };
}

const HAS_QUOTE_RE = /[“”‘’「」『』"]/;

export interface TurnAttributionStructure {
  originBadge: string;
  attributionGuidance: string;
  quotedUnits: string[];
  unquotedUnits: string[];
}

/**
 * Purely structural (zero keyword/genre heuristics) reading breakdown for a single floor.
 * Separates floor role provenance (`user` vs `opening` vs `assistant` vs `summary_only`)
 * and uses quote-balanced unit segmentation to help the player visually distinguish
 * quoted utterances from unquoted narration/inner monologue/assistant-narrated PC actions.
 */
export function analyzeTurnAttributionStructure(
  turn: CuratorChatTurn,
  userName: string
): TurnAttributionStructure {
  if (turn.sourceKind === "historical_summary_only") {
    return {
      originBadge: "仅历史摘要（非正文原句）",
      attributionGuidance:
        "本楼仅有压缩摘要，缺少原文对话与上下文，不能据此断定原话是谁说的或双方是否已经答应。",
      quotedUnits: [],
      unquotedUnits: [],
    };
  }

  if (turn.role === "user") {
    return {
      originBadge: `玩家本人输入（${turn.speakerName || userName}）`,
      attributionGuidance:
        "本楼来自玩家消息，可直接确认为玩家本人输入与表态；对方是否回应或同意，请核对后续助手楼。",
      quotedUnits: [],
      unquotedUnits: [],
    };
  }

  const paragraphs = String(turn.prose || "")
    .split(/\n+/)
    .map((p) => p.trim())
    .filter(Boolean);
  const quotedUnits: string[] = [];
  const unquotedUnits: string[] = [];

  for (const para of paragraphs) {
    const units = segmentParagraphIntoIntactUnits(para);
    for (const unit of units) {
      if (HAS_QUOTE_RE.test(unit)) quotedUnits.push(unit);
      else unquotedUnits.push(unit);
    }
  }

  const isOpening = Boolean(turn.isOpening || turn.floor === 0);
  const assistantOriginLabel = turn.speakerName
    ? `消息署名：${turn.speakerName}`
    : "未署名";
  return {
    originBadge: isOpening
      ? `开场白 · 助手楼（${assistantOriginLabel}）`
      : `助手楼正文（${assistantOriginLabel}）`,
    attributionGuidance: `本楼来自助手楼正文：助手消息署名仅标示角色卡/楼层来源，不证明楼内某句台词一定由对应 NPC 说出口；正文中描写的主控（${userName}）动作、点头或应承均属助手楼代写而非玩家本人输入。引号内台词与无引号叙述/心理描写仅作结构参照，是否说出口、由谁开口或双方已同意请结合前后楼核实。`,
    quotedUnits,
    unquotedUnits,
  };
}
