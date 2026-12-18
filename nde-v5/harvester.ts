import type {
  ContextTokenSnapshot,
  DetectedChatTag,
  HarvestBudgetAllocation,
  HarvestedContext,
  HarvestedTurn,
  ReadContentPreviewTurn,
  WorldbookEntryLike,
} from "./types";
import { computeTextBigramSimilarity, stripResidualEjsTags } from "./ejs-controller";

export type { DetectedChatTag, HarvestBudgetAllocation, WorldbookEntryLike };

export interface RawChatMessage {
  mes?: string;
  is_user?: boolean;
  is_system?: boolean;
  swipe_id?: number;
  extra?: Record<string, unknown>;
}

export interface HarvestInput {
  chatId: string;
  charName: string;
  userName: string;
  /** Optional authoritative chatBindingKey (e.g. avatar-based or group-based) overriding chatId::hash(charName). */
  chatBindingKey?: string;
  charDescription?: string;
  charPersonality?: string;
  charScenario?: string;
  chat: RawChatMessage[];
  worldbookEntries?: WorldbookEntryLike[];
  /** Optional titles dynamically pulled/rendered by read-only EJS worldbook controllers. */
  controllerActiveTitles?: string[];
  /** Optional deterministic render signature of active EJS worldbook controllers. */
  controllerRenderSig?: string;
  /** Optional compact digit-normalized skeleton of active dynamic controllers. */
  controllerRenderSkeleton?: string;
  /** Optional read-only external memory bridge payload (Brain & Writers' Room only). */
  externalMemorySources?: string[];
  externalMemoryChronicle?: string;
  externalMemoryLedger?: string;
  externalMemoryReplacesSummaries?: boolean;
  externalMemoryBeforeFloor?: number;
  mvuVariables?: unknown;
  /** Optional floor index where mvuVariables originated (for staleness awareness). */
  mvuSourceFloor?: number | null;
  isChatMode?: boolean;
  isOffStageMode?: boolean;
  /** Target input context budget in estimated tokens (default 100,000; scales up to 1,000,000). */
  contextTokenBudget?: number;
  maxWorldbookChars?: number;
  recentTurnLimit?: number;
  customProseTags?: string[];
  customStripTags?: string[];
  /** Extra player-intent scan text (enabled directives + active reject reason) for triggering green-light worldbook entries. */
  extraWorldbookScanText?: string;
  /** Optional backstageVault text (Brain/Writers' Room/measure only) for low-priority non-recursive recall of offscreen lore. */
  backstageVaultText?: string;
  /** Optional raw backstageVault char length for accurate context budget accounting. */
  backstageVaultChars?: number;
  /** Skip per-turn dynamic XML tag discovery (`detectChatXmlTags`) when caller doesn't display tag telemetry (e.g. Sync). */
  skipTagDetection?: boolean;
}

/**
 * Strips SillyTavern inline comment / encrypted metadata blocks (`{{//...}}`)
 * so raw ciphertext noise never pollutes Brain or Writers' Room prompts.
 */
export function stripSillyTavernComments(text: string): string {
  if (!text) return "";
  return String(text)
    .replace(/\{\{\/\/[\s\S]*?\}\}/g, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * Computes proportional character budgets from a target token budget (default 100,000 tok, up to 1M).
 * Uses ~1.45 chars/token blended CJK+Latin heuristic so 100k tok ≈ 145k chars of raw story context.
 */
export function computeHarvestBudgets(contextTokenBudget = 100_000): HarvestBudgetAllocation {
  const safeTokens = Math.max(4_000, Math.min(1_000_000, Math.round(contextTokenBudget || 100_000)));
  const totalChars = Math.round(safeTokens * 1.45);
  const scale = safeTokens / 100_000;

  return {
    totalChars,
    charBioChars: Math.max(2_400, Math.round(totalChars * 0.16)),
    worldbookChars: Math.max(3_200, Math.round(totalChars * 0.36)),
    mvuChars: Math.max(2_400, Math.min(24_000, Math.round(totalChars * 0.1))),
    historicalSummariesChars: Math.max(1_600, Math.round(totalChars * 0.26)),
    recentTurnLimit: safeTokens >= 150_000 ? 20 : safeTokens >= 50_000 ? 16 : safeTokens >= 20_000 ? 12 : 8,
    assistantProseChars:
      safeTokens >= 48_000
        ? 20_000
        : Math.max(4_000, Math.min(20_000, Math.round(20_000 * (safeTokens / 48_000)))),
    userProseChars: Math.max(1_000, Math.min(6_000, Math.round(3_000 * Math.min(2, Math.max(0.4, scale))))),
  };
}

export function hashSimple(str: string): string {
  let h = 2166136261;
  const s = String(str || "");
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

export function extractSummaryFromMessage(mes: string): string {
  if (!mes) return "";
  const m = String(mes).match(/<(?:summary|wave_summary)\b[^>]*>([\s\S]*?)<\/(?:summary|wave_summary)>/i);
  return m && m[1] ? m[1].trim() : "";
}

export interface ProseExtractOptions {
  proseTags?: string[];
  stripTags?: string[];
}

export function parseTagList(raw?: string): string[] {
  if (!raw || typeof raw !== "string") return [];
  return Array.from(
    new Set(
      raw
        .split(/[\s,，;；|/]+/)
        .map((s) => s.replace(/^[<\/]+|[>\/]+$/g, "").trim())
        .filter((s) => /^[a-zA-Z_][\w-]{0,31}$/.test(s))
    )
  );
}

export const DEFAULT_STRIP_TAGS = [
  "think_nya",
  "think",
  "thinking",
  "thought",
  "cot",
  "audit",
  "summary",
  "option",
  "options",
  "comment",
  "nde_meta",
  "UpdateVariable",
  "JSONPatch",
  "status",
  "statusbar",
  "status_bar",
  "bar",
  "hud",
  "state",
  "memory",
  "mem",
  "disclaimer",
  "ooc",
  "system_note",
  "details",
  "style",
  "script",
  "table",
];

const DEFAULT_STRIP_TAG_SET = new Set(DEFAULT_STRIP_TAGS.map((s) => s.toLowerCase()));

/** Known story prose wrapper tags that must NEVER be stripped by heuristics. */
const PROTECTED_PROSE_TAG_SET = new Set([
  "game", "story", "content", "narrative", "prose", "maintext", "main_text",
  "body", "response", "reply", "output", "chapter", "scene", "dialogue", "text",
  "wave_summary",
]);

/**
 * Root-word matcher for future unknown preset thinking/CoT/analysis/patch/placeholder tags
 * (e.g. `<rainchain>`, `<Analysis>`, `<JSONPatch>`, `<miao_plan>`, `<deep_reasoning>`).
 * Uses word/separator boundaries for short roots (`cot`, `chain`, `plan`, etc.) so ordinary English
 * nouns like `<mascot>`, `<cottage>`, or `<keychain>` are NEVER false-stripped.
 */
const AUTO_NOISE_TAG_ROOT_RE =
  /(?:^|[_-])(?:think|thought|cot|chain|reason|reasoning|plan|planning|outline|draft|scratchpad|reflect|reflection|analysis|analyze|analyse|process|brainstorm)(?:$|[_-])|(?:(?:rain|thought|think|reason|logic|mind|cot)chain$)|(?:think|thought|reasoning|analysis|scratchpad|jsonpatch|placeholder)/i;

/** Shared outside-prose floor (chars) for content-fingerprint matching across both detectChatXmlTags and extractGameProse. */
const AUTO_FINGERPRINT_MIN_OUTSIDE_CHARS = 30;

/** Meta-planning content fingerprint patterns for weirdly named CoT wrappers whose tag name has no recognizable root. */
const COT_META_FINGERPRINT_PATTERNS: RegExp[] = [
  /(?:^|\n)\s*#?\s*(?:Phase\s*\.\s*\d|Phase\s*\.\s*[^\n]{1,16}|Step\s*[1-9]\b)/i,
  /\[(?:INFERENCE\s*RULE|ONE_STEP|Information\s*Integrity|GENDER\s*PORTRAYAL)\]/i,
  /<(?:user_input|novelhistory|daily_limits|认知边界)>/i,
  /(?:捕捉输入|分析\s*input|信息边界|认知边界|创新性自检|避免复用|人设核对|字数检查|剧情大纲|自我校验|思考过程)/i,
  /(?:^|\n)\s*[-*]\s*(?:情境与气氛|当前情境|角色能获知|信息差与秘密|理解输入|扫描前文)/,
];

export function classifyAutoNoiseTag(
  tagName: string,
  innerSample = "",
  proseTagSet?: Set<string>
): "builtin" | "root_match" | "content_fingerprint" | null {
  const lower = String(tagName || "").trim().toLowerCase();
  if (!lower) return null;
  if (proseTagSet?.has(lower) || PROTECTED_PROSE_TAG_SET.has(lower)) return null;
  if (DEFAULT_STRIP_TAG_SET.has(lower)) return "builtin";
  if (AUTO_NOISE_TAG_ROOT_RE.test(lower)) return "root_match";
  if (innerSample && innerSample.length >= 160) {
    let hits = 0;
    for (const re of COT_META_FINGERPRINT_PATTERNS) {
      if (re.test(innerSample)) {
        hits += 1;
        if (hits >= 2) return "content_fingerprint";
      }
    }
  }
  return null;
}

const STANDARD_HTML_IGNORE_TAGS = new Set([
  "div", "span", "p", "br", "hr", "b", "i", "u", "s", "strong", "em", "a", "img",
  "ul", "ol", "li", "dl", "dt", "dd", "h1", "h2", "h3", "h4", "h5", "h6",
  "blockquote", "pre", "code", "font", "center", "section", "aside", "article",
  "header", "footer", "nav", "main", "figure", "figcaption", "sup", "sub",
  "small", "mark", "del", "ins", "ruby", "rt", "rp", "kbd", "samp", "var",
  "q", "cite", "abbr", "time", "progress", "meter", "svg", "path", "circle",
  "rect", "line", "polyline", "polygon", "g", "defs", "lineargradient", "stop",
  "canvas", "audio", "video", "source", "iframe", "thead", "tbody", "tfoot",
  "tr", "td", "th", "caption", "colgroup", "col", "statusplaceholderimpl",
]);

function escapeRegexLiteral(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Scans recent chat messages (both user and assistant) for paired custom XML/HTML tags
 * (`<tag>...</tag>`), reporting occurrence count, character/token footprint, message roles,
 * a short 1-line content preview, and whether the tag is already covered by `DEFAULT_STRIP_TAGS`.
 */
export function detectChatXmlTags(
  chat: RawChatMessage[],
  opts: { customProseTags?: string[]; maxMessages?: number } = {}
): DetectedChatTag[] {
  if (!Array.isArray(chat) || chat.length === 0) return [];
  const maxMsgs = Math.max(4, opts.maxMessages ?? 24);
  const startIdx = Math.max(0, chat.length - maxMsgs);
  const proseTagCandidates = Array.from(
    new Set([...(opts.customProseTags || []), "game"].filter((s) => /^[a-zA-Z_][\w-]{0,31}$/.test(s)))
  );
  const proseTagSet = new Set(proseTagCandidates.map((s) => s.toLowerCase()));

  const acc = new Map<
    string,
    {
      tag: string;
      count: number;
      totalChars: number;
      leakedCount: number;
      leakedChars: number;
      roles: Set<"user" | "assistant">;
      samplePreview: string;
      sampleFromLeak: boolean;
      hasLiveLeak: boolean;
      autoStrippedReason?: "builtin" | "root_match" | "content_fingerprint" | "outside_prose_tag";
    }
  >();

  const scanRegion = (
    regionText: string,
    role: "user" | "assistant",
    outsideMatchedProseTag: boolean
  ) => {
    if (!regionText.includes("<") || !regionText.includes("</")) return;
    const closingNames = new Map<string, string>();
    const closeRe = /<\/([a-zA-Z_][\w-]{0,31})\s*>/g;
    let cm: RegExpExecArray | null;
    while ((cm = closeRe.exec(regionText)) !== null) {
      const rawName = cm[1];
      const lower = rawName.toLowerCase();
      if (STANDARD_HTML_IGNORE_TAGS.has(lower) || proseTagSet.has(lower)) continue;
      if (!closingNames.has(lower)) {
        closingNames.set(lower, rawName);
      }
    }

    for (const [lower, rawName] of closingNames.entries()) {
      const blockRe = new RegExp(
        `<${escapeRegexLiteral(rawName)}\\b[^>]*>([\\s\\S]*?)<\\/${escapeRegexLiteral(rawName)}\\s*>`,
        "gi"
      );
      let bm: RegExpExecArray | null;
      while ((bm = blockRe.exec(regionText)) !== null) {
        const fullMatch = bm[0];
        const inner = (bm[1] || "").trim();
        const outsideLen = Math.max(0, regionText.length - fullMatch.length);
        const directReason =
          classifyAutoNoiseTag(
            rawName,
            outsideLen >= AUTO_FINGERPRINT_MIN_OUTSIDE_CHARS ? inner : "",
            proseTagSet
          ) || undefined;
        const autoReason =
          directReason || (outsideMatchedProseTag ? "outside_prose_tag" : undefined);
        const isLiveLeak = !autoReason;

        let entry = acc.get(lower);
        if (!entry) {
          entry = {
            tag: rawName,
            count: 0,
            totalChars: 0,
            leakedCount: 0,
            leakedChars: 0,
            roles: new Set(),
            samplePreview: "",
            sampleFromLeak: false,
            hasLiveLeak: isLiveLeak,
            ...(autoReason ? { autoStrippedReason: autoReason } : {}),
          };
          acc.set(lower, entry);
        } else {
          if (isLiveLeak) {
            entry.hasLiveLeak = true;
          } else if (
            autoReason &&
            (!entry.autoStrippedReason || entry.autoStrippedReason === "outside_prose_tag")
          ) {
            entry.autoStrippedReason = autoReason;
          }
        }
        entry.count += 1;
        entry.totalChars += fullMatch.length;
        if (isLiveLeak) {
          entry.leakedCount += 1;
          entry.leakedChars += fullMatch.length;
        }
        entry.roles.add(role);
        if (inner && (!entry.samplePreview || (isLiveLeak && !entry.sampleFromLeak))) {
          const cleanSample = inner
            .replace(/<[^>]+>/g, " ")
            .replace(/\s+/g, " ")
            .trim();
          if (cleanSample) {
            entry.samplePreview =
              cleanSample.length > 68 ? `${cleanSample.slice(0, 68)}…` : cleanSample;
            entry.sampleFromLeak = isLiveLeak;
          }
        }
      }
    }
  };

  for (let i = startIdx; i < chat.length; i++) {
    const m = chat[i];
    if (!m || m.is_system || !m.mes) continue;
    const role: "user" | "assistant" = m.is_user ? "user" : "assistant";
    const text = String(m.mes)
      .replace(/<!--[\s\S]*?-->/g, "")
      .replace(/<(figure|picture|svg)\b[^>]*>[\s\S]*?<\/\1>/gi, "")
      .replace(/!\[[^\]]*\]\((?:data:image\/[^)]+|[^)\n]*)\)/gi, "")
      .replace(/data:image\/[^\s"'<>)]+/gi, "");
    if (!text.includes("<") || !text.includes("</")) continue;

    let matchedProseInner = "";
    let outsideProseText = "";
    if (role === "assistant") {
      for (const pTag of proseTagCandidates) {
        const re = new RegExp(
          `<${escapeRegexLiteral(pTag)}\\b[^>]*>([\\s\\S]*?)<\\/${escapeRegexLiteral(pTag)}>`,
          "i"
        );
        const pm = re.exec(text);
        if (pm && pm[1] && pm[1].trim()) {
          matchedProseInner = pm[1];
          outsideProseText =
            text.slice(0, pm.index) + "\n" + text.slice(pm.index + pm[0].length);
          break;
        }
      }
    }

    if (matchedProseInner) {
      scanRegion(matchedProseInner, role, false);
      scanRegion(outsideProseText, role, true);
    } else {
      scanRegion(text, role, false);
    }
  }

  const out: DetectedChatTag[] = Array.from(acc.values()).map((e) => {
    const autoStripped = !e.hasLiveLeak;
    // P2: When a tag appears both outside <game> (already stripped) and bare inside prose (leaked),
    // count ONLY the live-leaked footprint toward unstripped token stats so already-stripped blocks
    // never inflate heavy-preset alerts.
    const effectiveChars = e.hasLiveLeak ? e.leakedChars : e.totalChars;
    const effectiveCount = e.hasLiveLeak ? e.leakedCount : e.count;
    return {
      tag: e.tag,
      count: effectiveCount,
      totalChars: effectiveChars,
      estTokens: Math.max(1, Math.round(effectiveChars / 1.45)),
      roles: Array.from(e.roles),
      samplePreview: e.samplePreview,
      isBuiltinStripped: autoStripped,
      ...(autoStripped && e.autoStrippedReason ? { autoStrippedReason: e.autoStrippedReason } : {}),
    };
  });

  out.sort((a, b) => {
    if (a.isBuiltinStripped !== b.isBuiltinStripped) {
      return a.isBuiltinStripped ? 1 : -1;
    }
    return b.totalChars - a.totalChars;
  });

  return out;
}

/**
 * Strips HTML comments and `DEFAULT_STRIP_TAGS` + user `stripTags` from user messages
 * (e.g. when external RAG/memory plugins inject `<recall>` or `<supplement>` into user turns).
 */
export function stripNoiseTagsFromUserText(mes: string, stripTags?: string[]): string {
  if (!mes) return "";
  let t = String(mes);
  t = t
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<[a-zA-Z_][\w-]*placeholder[\w-]*\s*\/?>/gi, "");
  const allStripTags = Array.from(
    new Set([...DEFAULT_STRIP_TAGS, ...(stripTags || [])].filter((s) => /^[a-zA-Z_][\w-]{0,31}$/.test(s)))
  );
  if (allStripTags.length > 0) {
    const alt = allStripTags.map(escapeRegexLiteral).join("|");
    const blockRe = new RegExp(`<(${alt})\\b[^>]*>[\\s\\S]*?<\\/\\1>`, "gi");
    t = t.replace(blockRe, "");
  }
  return t.replace(/\n{3,}/g, "\n\n").trim();
}

export function extractGameProse(mes: string, opts: ProseExtractOptions = {}): string {
  if (!mes) return "";
  const raw = String(mes);
  const proseTagCandidates = Array.from(
    new Set([...(opts.proseTags || []), "game"].filter((s) => /^[a-zA-Z_][\w-]{0,31}$/.test(s)))
  );
  const proseTagSet = new Set(proseTagCandidates.map((s) => s.toLowerCase()));

  let t = raw;
  for (const tag of proseTagCandidates) {
    const re = new RegExp(`<${escapeRegexLiteral(tag)}\\b[^>]*>([\\s\\S]*?)<\\/${escapeRegexLiteral(tag)}>`, "i");
    const m = raw.match(re);
    if (m && m[1] && m[1].trim()) {
      t = m[1];
      break;
    }
  }

  // Strip HTML comments, UI placeholder self-closing tags (including GlobalStatusPlaceHolderImpl_*),
  // and huge inline base64 / media payloads FIRST so subsequent regexes never scan megabytes of image noise.
  t = t
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<[a-zA-Z_][\w-]*placeholder[\w-]*\s*\/?>/gi, "")
    .replace(/<(figure|picture|svg)\b[^>]*>[\s\S]*?<\/\1>/gi, "")
    .replace(/!\[[^\]]*\]\((?:data:image\/[^)]+|[^)\n]*)\)/gi, "")
    .replace(/data:image\/[^\s"'<>)]+/gi, "");

  // Strip built-in CoT, status bars, collapsible panels, styles/scripts, and any user-configured tags
  const allStripTags = Array.from(
    new Set([...DEFAULT_STRIP_TAGS, ...(opts.stripTags || [])].filter((s) => /^[a-zA-Z_][\w-]{0,31}$/.test(s)))
  );
  let strippedExplicitNoiseTag = "";
  if (allStripTags.length > 0) {
    const alt = allStripTags.map(escapeRegexLiteral).join("|");
    const blockRe = new RegExp(`<(${alt})\\b[^>]*>[\\s\\S]*?<\\/\\1>`, "gi");
    t = t.replace(blockRe, (_match, tagName) => {
      if (!strippedExplicitNoiseTag) strippedExplicitNoiseTag = String(tagName || "");
      return "";
    });
  }

  // Unambiguous CoT/thinking tag names (never legitimate story containers even when outside prose is empty)
  const STRICT_COT_ONLY_TAG_RE =
    /(?:^|[_-])(?:think|thinking|thought|cot|reasoning|scratchpad)(?:$|[_-])|(?:(?:b?rain|thought|think|reason|logic|mind|cot)chain$)/i;

  // Adaptive root-word & content-fingerprint stripping for unknown future preset shells (e.g. <rainchain>, <Analysis>, <xyz_cot>)
  // Protected by a two-tier anti-false-positive safety valve:
  // - High-confidence `root_match` strips whenever real outside prose exists (>=2 chars), or when outside is empty/1 stray punctuation char
  //   and the tag is unambiguously a CoT shell (strict CoT tag name or CoT fingerprint inside).
  // - Unknown non-root `content_fingerprint` tags require >=30 chars of outside prose so story wrappers are never wiped.
  if (t.includes("<") && t.includes("</")) {
    const candidateNames = new Map<string, string>();
    const closeRe = /<\/([a-zA-Z_][\w-]{0,31})\s*>/g;
    let cm: RegExpExecArray | null;
    while ((cm = closeRe.exec(t)) !== null) {
      const rawName = cm[1];
      const lower = rawName.toLowerCase();
      if (
        STANDARD_HTML_IGNORE_TAGS.has(lower) ||
        proseTagSet.has(lower) ||
        PROTECTED_PROSE_TAG_SET.has(lower) ||
        DEFAULT_STRIP_TAG_SET.has(lower)
      ) {
        continue;
      }
      if (!candidateNames.has(lower)) candidateNames.set(lower, rawName);
    }
    for (const [, rawName] of candidateNames.entries()) {
      const blockRe = new RegExp(
        `<${escapeRegexLiteral(rawName)}\\b[^>]*>([\\s\\S]*?)<\\/${escapeRegexLiteral(rawName)}\\s*>`,
        "gi"
      );
      let shouldStrip = false;
      let combinedInner = "";
      let m: RegExpExecArray | null;
      while ((m = blockRe.exec(t)) !== null) {
        const inner = (m[1] || "").trim();
        if (inner) combinedInner += (combinedInner ? "\n" : "") + inner;
        const outsideLen = Math.max(0, t.length - m[0].length);
        const reason = classifyAutoNoiseTag(
          rawName,
          outsideLen >= AUTO_FINGERPRINT_MIN_OUTSIDE_CHARS ? inner : "",
          proseTagSet
        );
        if (reason) {
          shouldStrip = true;
        }
      }
      if (shouldStrip) {
        const afterStrip = t.replace(blockRe, "").trim();
        const afterPlain = afterStrip.replace(/<[^>]+>/g, "").trim();
        const rootReason = classifyAutoNoiseTag(rawName, "", proseTagSet);
        if (rootReason === "root_match") {
          const isStrictCotShell =
            STRICT_COT_ONLY_TAG_RE.test(rawName) ||
            COT_META_FINGERPRINT_PATTERNS.some((re) => re.test(combinedInner));
          if (afterPlain.length >= 2 || (afterPlain.length < 2 && isStrictCotShell)) {
            t = afterStrip;
            if (!strippedExplicitNoiseTag) strippedExplicitNoiseTag = rawName;
          }
        } else if (afterPlain.length >= AUTO_FINGERPRINT_MIN_OUTSIDE_CHARS) {
          t = afterStrip;
          if (!strippedExplicitNoiseTag) strippedExplicitNoiseTag = rawName;
        }
      }
    }
  }

  // Unclosed thinking/CoT tag guard: if stream cut off mid-<rainchain> / mid-<think> without closing tag
  const unclosedHead = t.match(/^\s*<([a-zA-Z_][\w-]{0,31})\b[^>]*>/);
  if (unclosedHead) {
    const tagName = unclosedHead[1];
    const closeTagRe = new RegExp(`<\\/${escapeRegexLiteral(tagName)}\\s*>`, "i");
    const isNoiseHead =
      DEFAULT_STRIP_TAG_SET.has(tagName.toLowerCase()) ||
      classifyAutoNoiseTag(tagName, t.slice(unclosedHead[0].length, 2400), proseTagSet) !== null;
    if (isNoiseHead && !closeTagRe.test(t)) {
      return `[本轮正文未产出：仅含未闭合的 <${tagName}> 外壳提纲]`;
    }
  }

  // Pure noise/CoT shell guard: if stripping explicit built-in/CoT tags left zero narrative text,
  // NEVER fall back to raw tag stripping (which would leak internal CoT back into prose!).
  const afterNoiseStrip = t;
  const remainingContent = afterNoiseStrip
    .replace(/<[^>]+>/g, "")
    .replace(/[\s，。！？、：；,.!?;:~—…\-'"`·•]+/g, "");
  if (strippedExplicitNoiseTag && !remainingContent) {
    return `[本轮正文未产出：仅含 <${strippedExplicitNoiseTag}> 外壳提纲]`;
  }

  // Strip fenced markup/data code blocks (common for HTML status cards, JSON/YAML state blocks)
  t = t.replace(/```(?:html|css|json|yaml|yml|xml|status|hud)\b[\s\S]*?```/gi, "");

  // Strip styled HTML widget containers (div/section/aside with inline style/class or progress/table widgets)
  t = t.replace(
    /<(div|section|aside)\b[^>]*(?:style=|class=)[^>]*>[\s\S]*?<\/\1>/gi,
    (match) => (/(?:<table|<progress|<svg|background|border|grid|flex|status|hud|bar)/i.test(match) ? "" : match)
  );

  // Strip any stray lone HTML tags without discarding inner story text
  const cleaned = t
    .replace(/<\/?(?:div|section|aside|span|font|center|br|hr|p|img)\b[^>]*>/gi, (tag) =>
      /^<(?:br|hr|\/p|\/div)/i.test(tag) ? "\n" : ""
    )
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  if (cleaned) return stripLeadingApiErrorPrefix(cleaned);
  // Safety fallback if entire reply lived inside a styled wrapper (uses afterNoiseStrip so stripped CoT never resurrects)
  const fallback = afterNoiseStrip
    .replace(/<(figure|picture|svg)\b[^>]*>[\s\S]*?<\/\1>/gi, " ")
    .replace(/!\[[^\]]*\]\((?:data:image\/[^)]+|[^)\n]*)\)/gi, " ")
    .replace(/data:image\/[^\s"'<>)]+/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim();
  if (fallback) return fallback;
  if (strippedExplicitNoiseTag) {
    return `[本轮正文未产出：仅含 <${strippedExplicitNoiseTag}> 外壳提纲]`;
  }
  return "";
}

export interface AssistantTurnTimelineSnapshot {
  floor: number;
  swipeId: number;
  proseFingerprint: string;
}

/**
 * Strips async post-processor artifacts (e.g. 柏宝绘 Markdown/HTML images, MVU variable blocks,
 * residual HTML wrappers, data/http URLs) so timeline-rewrite checks compare ONLY the actual story prose.
 */
export function normalizeProseForTimelineGuard(proseExcerpt: string): string {
  if (!proseExcerpt) return "";
  return String(proseExcerpt)
    .replace(/!\[[^\]]*\]\([^)\n]*\)/g, " ")
    .replace(/<(figure|picture|svg|style|script)\b[^>]*>[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/(?:data:image\/[^\s"'<>]+|https?:\/\/[^\s"'<>]+)/gi, " ")
    .replace(/[\s\u3000]+/g, " ")
    .trim();
}

export function buildAssistantTimelineSnapshot(
  turn: Pick<HarvestedTurn, "floor" | "swipeId" | "proseExcerpt"> | null | undefined
): AssistantTurnTimelineSnapshot | null {
  if (!turn) return null;
  return {
    floor: turn.floor,
    swipeId: turn.swipeId,
    proseFingerprint: normalizeProseForTimelineGuard(turn.proseExcerpt),
  };
}

/**
 * Returns true ONLY when the active timeline genuinely rewound, swiped, or had its story prose
 * substantially replaced (e.g. in-place Regenerate or full rewrite). Ignores rawLength/HTML/image/MVU
 * mutations performed in-place by async post-processing plugins while Brain/Sync is in flight.
 */
export function hasAssistantTimelineRewritten(
  base: AssistantTurnTimelineSnapshot | null,
  post: AssistantTurnTimelineSnapshot | null,
  baseFloor: number,
  postFloor: number
): boolean {
  if (postFloor < baseFloor) return true;
  if (postFloor !== baseFloor || !base || !post) return false;
  if (post.floor !== base.floor) return true;
  if (post.swipeId !== base.swipeId) return true;
  const a = base.proseFingerprint;
  const b = post.proseFingerprint;
  if (!a || !b || a === b) return false;
  const minLen = Math.min(a.length, b.length);
  if (minLen < 12) {
    return !a.includes(b) && !b.includes(a) && computeTextBigramSimilarity(a, b) < 0.5;
  }
  if (a.includes(b) || b.includes(a)) {
    const ratio = minLen / Math.max(a.length, b.length);
    if (ratio >= 0.45) return false;
  }
  return computeTextBigramSimilarity(a, b) < 0.55;
}

/**
 * Extracts a compact prose excerpt (head + tail) when a turn exceeds its per-turn character budget.
 */
export function buildProseFallbackExcerpt(prose: string, maxChars = 1100): string {
  const clean = prose.trim();
  if (clean.length <= maxChars) return clean;
  const head = Math.floor(maxChars * 0.45);
  const tail = maxChars - head;
  return `${clean.slice(0, head)}\n…[中段省略]…\n${clean.slice(-tail)}`;
}

export function detectExplicitDirectorNote(userText: string): boolean {
  if (!userText) return false;
  return (
    /<<<[\s\S]+?>>>/.test(userText) ||
    /(?:^|\n)\s*(?:\(|（|\[|【)\s*(?:OOC|导演|小纸条|系统指示|幕后)/i.test(userText)
  );
}

/**
 * Excerpts long user inputs without silently dropping trailing or middle explicit OOC/director notes.
 * - Short inputs (`<= maxChars`) return untouched.
 * - Long inputs preserve head + tail segments AND explicitly retain any OOC / `<<<...>>>` / `【导演...】` blocks
 *   that would otherwise fall inside the omitted slice.
 */
export function buildUserTextExcerpt(userText: string, maxChars = 3000): string {
  const clean = String(userText || "").trim();
  if (!clean || clean.length <= maxChars) return clean;

  const noteMatches: string[] = [];
  const tripleAngleRe = /<<<[\s\S]+?>>>/g;
  let m: RegExpExecArray | null;
  while ((m = tripleAngleRe.exec(clean)) !== null) {
    const snippet = m[0].trim();
    if (snippet && !noteMatches.includes(snippet)) noteMatches.push(snippet);
  }
  const lineNoteRe = /(?:^|\n)(\s*(?:\(|（|\[|【)\s*(?:OOC|导演|小纸条|系统指示|幕后)[^\n]*)/gi;
  while ((m = lineNoteRe.exec(clean)) !== null) {
    const snippet = m[1].trim();
    if (snippet && !noteMatches.includes(snippet)) noteMatches.push(snippet);
  }

  const marker = "\n…[中段省略]…\n";
  const usable = Math.max(200, maxChars - marker.length);
  const headLen = Math.floor(usable * 0.55);
  const tailLen = usable - headLen;
  const headPart = clean.slice(0, headLen);
  const tailPart = clean.slice(-tailLen);

  // Preserve any explicit director note that landed solely inside the omitted middle slice
  const missedNotes = noteMatches.filter(
    (note) => !headPart.includes(note) && !tailPart.includes(note)
  );
  if (missedNotes.length === 0) {
    return `${headPart}${marker}${tailPart}`;
  }

  const middleNotesBlock = `\n…[中段显式指令保留]…\n${missedNotes.join("\n").slice(0, Math.floor(maxChars * 0.3))}\n…[中段省略]…\n`;
  const remain = Math.max(160, maxChars - middleNotesBlock.length);
  const adjHead = Math.floor(remain * 0.55);
  const adjTail = remain - adjHead;
  return `${clean.slice(0, adjHead)}${middleNotesBlock}${clean.slice(-adjTail)}`;
}

const WORLDBOOK_NOISE_TITLE_RE =
  /(?:^\[mvu_update\]|^TavernDB-ACU-|^ACU[-_]|变量更新规则|变量输出格式|变量列表|-(?:开始|结束|表头|索引)$|Wrapper(?:Start|End)$|包裹-(?:上|下)$|内容指导控制器|癖好指导控制器|NPC生成规则|NSFW元数据|自动(?:剧情)?总结|第三方总结)/i;

const WORLDBOOK_ACU_CONTENT_RE =
  /(?:TavernDB-ACU-|ACU-CustomExport|<!--\s*ACU|【重要角色表】[\s\S]{0,80}\|.*\||自动剧情总结生成)/i;

const GLOBAL_WB_HARD_TITLE_RE =
  /^(?:[\d_.\-#、·:：\s]+|(?:[【\[（(][^】\]）)]+[】\]）)]\s*))*(?:破甲|越狱|防抢话|思维链|输出格式|格式要求|字数要求|系统指令|行文规范|行文规则|文风要求|扮演须知|状态栏规则|jailbreak|cot\b|system[\s_-]?prompt)/i;

const GLOBAL_WB_HARD_CONTENT_RE =
  /(?:禁止抢话|严禁抢话|不要替\{\{user\}\}|严禁替\{\{user\}\}|严禁替玩家|不要代替用户|输出字数必须|正文不得少于)/i;

interface NormalizedWorldbookEntry {
  title: string;
  content: string;
  isConstant: boolean;
  keys: string[];
  /** 0 = char, 1 = chat, 2 = global */
  sourceRank: number;
  preventIncoming: boolean;
  preventOutgoing: boolean;
  isDynamicController: boolean;
}

const WORLDBOOK_REGEX_KEY_RE = /^\/(.+)\/([gimsuy]*)$/;
const WORLDBOOK_REGEX_CACHE = new Map<string, RegExp | null>();
const WORLDBOOK_REGEX_CACHE_MAX = 256;
const WORLDBOOK_REGEX_MAX_SCAN_CHARS = 48_000;

/**
 * Static ReDoS safety guard for untrusted user worldbook regex keys:
 * - Rejects nested unbounded repeating quantifiers such as `(a+)+`, `(\w+\s*)*`, `([\s\S]*a)+`, `(.+){2,}`
 *   while allowing harmless small bounded repeats (`(?:\d{1,3}\.){3}`) and literal-anchored whitespace (`(?:foo\s+bar)+`).
 * - Rejects overlapping alternation branches under an unbounded quantifier such as `(a|aa)+`, `(ab|a)*`, `(\w|a)+`.
 * - Rejects excessive chained unbounded wildcards (`.*.*.*.*`).
 */
export function isUnsafeBacktrackingRegex(pattern: string): boolean {
  if (!pattern || pattern.length > 240) return true;
  // Reject 4+ unbounded dot/whitespace wildcard chains (`.*.*.*.*` / `[\s\S]*...`)
  const wildcardChains = pattern.match(/(?:\.\*|\.\+|\[\\s\\S\][+*])/g);
  if (wildcardChains && wildcardChains.length >= 4) return true;

  const isGroupSafeLiteralWhitespace = (rawGroup: string): boolean => {
    const body = rawGroup.replace(/^\?(?::|[=!]|<[=!])/, "");
    if (!body || body.includes("|") || body.includes("(") || body.includes("[")) return false;
    // Must not contain dot wildcards or arbitrary class repeats other than `\s+`/`\s*`
    if (/(?:^|[^\\])\./.test(body)) return false;
    const strippedWsQuant = body.replace(/\\s[+*]/g, " ");
    if (/(?:^|[^\\])[+*]/.test(strippedWsQuant) || /\{\d+,/.test(strippedWsQuant)) return false;
    // Must start and end with non-whitespace literal characters so iterations cannot overlap
    return /^[^\s\\+*?{}()[\]|.^$][\s\S]*[^\s\\+*?{}()[\]|.^$]$/.test(body);
  };

  const hasOverlappingAlternation = (rawGroup: string): boolean => {
    const body = rawGroup.replace(/^\?(?::|[=!]|<[=!])/, "");
    const branches: string[] = [];
    let cur = "";
    let depth = 0;
    let inCls = false;
    let esc = false;
    for (let i = 0; i < body.length; i++) {
      const c = body[i];
      if (esc) {
        cur += c;
        esc = false;
        continue;
      }
      if (c === "\\") {
        cur += c;
        esc = true;
        continue;
      }
      if (inCls) {
        cur += c;
        if (c === "]") inCls = false;
        continue;
      }
      if (c === "[") {
        cur += c;
        inCls = true;
        continue;
      }
      if (c === "(") {
        depth += 1;
        cur += c;
        continue;
      }
      if (c === ")") {
        depth = Math.max(0, depth - 1);
        cur += c;
        continue;
      }
      if (c === "|" && depth === 0) {
        branches.push(cur);
        cur = "";
        continue;
      }
      cur += c;
    }
    branches.push(cur);
    if (branches.length < 2) return false;

    const isBroadToken = (s: string) =>
      /(?:^|[^\\])(?:\.|\\w|\\d|\\s|\[[^\]]+\])/.test(s);
    const plainLiteral = (s: string) =>
      /^[a-zA-Z0-9_\u4e00-\u9fff-]+$/.test(s) ? s : null;

    for (let i = 0; i < branches.length; i++) {
      const a = branches[i];
      if (!a) return true; // empty branch under +/* e.g. (a|)+
      for (let j = i + 1; j < branches.length; j++) {
        const b = branches[j];
        if (!b) return true;
        if (a === b) return true;
        const la = plainLiteral(a);
        const lb = plainLiteral(b);
        if (la && lb) {
          if (la.startsWith(lb) || lb.startsWith(la) || la.endsWith(lb) || lb.endsWith(la)) {
            return true;
          }
          continue;
        }
        if (isBroadToken(a) || isBroadToken(b)) {
          return true;
        }
      }
    }
    return false;
  };

  const stack: Array<{ startIdx: number; hasUnboundedQuantifier: boolean }> = [];
  let inCharClass = false;
  let escaped = false;

  const readUnboundedQuantifier = (idx: number): { isUnbounded: boolean; nextIdx: number } => {
    const ch = pattern[idx];
    if (ch === "+" || ch === "*") {
      return { isUnbounded: true, nextIdx: idx };
    }
    if (ch === "{") {
      const m = pattern.slice(idx).match(/^\{(\d+)(,)?(\d*)\}/);
      if (m) {
        const hasComma = Boolean(m[2]);
        const max = m[3] ? Number.parseInt(m[3], 10) : Infinity;
        // Only unbounded `{m,}` or large upper bounds (`> 12`) can blow up exponentially
        const isUnbounded = hasComma && max > 12;
        return { isUnbounded, nextIdx: idx + m[0].length - 1 };
      }
    }
    return { isUnbounded: false, nextIdx: idx };
  };

  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === "\\") {
      escaped = true;
      continue;
    }
    if (inCharClass) {
      if (ch === "]") inCharClass = false;
      continue;
    }
    if (ch === "[") {
      inCharClass = true;
      continue;
    }
    if (ch === "(") {
      stack.push({ startIdx: i + 1, hasUnboundedQuantifier: false });
      continue;
    }
    if (ch === ")") {
      const frame = stack.pop();
      if (!frame) continue;
      const rawGroup = pattern.slice(frame.startIdx, i);
      const q = readUnboundedQuantifier(i + 1);
      if (q.isUnbounded) {
        if (frame.hasUnboundedQuantifier && !isGroupSafeLiteralWhitespace(rawGroup)) {
          return true;
        }
        if (hasOverlappingAlternation(rawGroup)) {
          return true;
        }
        if (stack.length > 0) stack[stack.length - 1].hasUnboundedQuantifier = true;
        i = q.nextIdx;
      } else if (frame.hasUnboundedQuantifier && stack.length > 0) {
        stack[stack.length - 1].hasUnboundedQuantifier = true;
      }
      continue;
    }
    if (ch === "+" || ch === "*" || ch === "{") {
      const q = readUnboundedQuantifier(i);
      if (q.isUnbounded) {
        if (stack.length > 0) stack[stack.length - 1].hasUnboundedQuantifier = true;
        i = q.nextIdx;
      }
    }
  }
  return false;
}

export function getCompiledWorldbookRegex(pattern: string, safeFlags: string): RegExp | null {
  const cacheKey = `${safeFlags}\0${pattern}`;
  if (WORLDBOOK_REGEX_CACHE.has(cacheKey)) {
    return WORLDBOOK_REGEX_CACHE.get(cacheKey) ?? null;
  }
  let compiled: RegExp | null = null;
  if (!isUnsafeBacktrackingRegex(pattern)) {
    try {
      compiled = new RegExp(pattern, safeFlags);
    } catch {
      compiled = null;
    }
  }
  if (WORLDBOOK_REGEX_CACHE.size >= WORLDBOOK_REGEX_CACHE_MAX) {
    const oldest = WORLDBOOK_REGEX_CACHE.keys().next().value;
    if (oldest !== undefined) WORLDBOOK_REGEX_CACHE.delete(oldest);
  }
  WORLDBOOK_REGEX_CACHE.set(cacheKey, compiled);
  return compiled;
}

function matchesWorldbookKey(
  rawKey: string,
  scanText: string,
  scanLower: string,
  minKeyLen: number
): boolean {
  const trimmed = String(rawKey || "").trim();
  if (!trimmed) return false;
  const regexMatch = trimmed.match(WORLDBOOK_REGEX_KEY_RE);
  if (regexMatch) {
    const pattern = regexMatch[1];
    if (!pattern || pattern.length > 240) return false;
    const rawFlags = regexMatch[2] || "";
    // Strip stateful g/y flags and deduplicate remaining flags
    const safeFlags = Array.from(new Set(rawFlags.replace(/[gy]/g, "").split(""))).join("");
    const re = getCompiledWorldbookRegex(pattern, safeFlags);
    if (re) {
      const targetText =
        scanText.length > WORLDBOOK_REGEX_MAX_SCAN_CHARS
          ? scanText.slice(-WORLDBOOK_REGEX_MAX_SCAN_CHARS)
          : scanText;
      return re.test(targetText);
    }
    if (isUnsafeBacktrackingRegex(pattern)) return false;
  }
  const kw = trimmed.toLowerCase();
  return kw.length >= minKeyLen && scanLower.includes(kw);
}

const WORLDBOOK_REGEX_LITERAL_RE = /^\/(?:\\.|[^/\\])+\/[gimsuy]*$/;
const WORLDBOOK_REGEX_PREFIX_RE = /^\/(?:\\.|[^/\\])+\/[gimsuy]*(?=$|\s*[,，、])/;

/**
 * Normalizes worldbook keyword fields (array or delimited string).
 * Preserves `/pattern/flags` regex literals intact (even if they contain internal commas),
 * splits multi-regex comma strings like `"/foo/i, /bar/i"`, keeps plain slash-prefixed terms
 * like `"/me, hello"` safely delimited, and splits plain strings on English/Chinese commas
 * and ideographic commas (`[,，、]`) so Chinese community cards that type full-width `，`
 * inside SillyTavern's keyword input still trigger green-light lore.
 */
export function normalizeWorldbookKeys(rawKeys: unknown): string[] {
  const rawList: string[] = Array.isArray(rawKeys)
    ? rawKeys.map((k) => String(k || ""))
    : typeof rawKeys === "string"
      ? [rawKeys]
      : [];
  const out: string[] = [];
  const seen = new Set<string>();
  const pushUnique = (val: string) => {
    const piece = val.trim();
    if (!piece || seen.has(piece)) return;
    seen.add(piece);
    out.push(piece);
  };
  for (const item of rawList) {
    const trimmed = item.trim();
    if (!trimmed) continue;
    if (WORLDBOOK_REGEX_LITERAL_RE.test(trimmed)) {
      pushUnique(trimmed);
      continue;
    }
    // Split outside valid `/pattern/flags` literals so plain Chinese-comma lists, multi-regex strings,
    // and unclosed slash tokens like `"/me, hello"` all split accurately
    let cur = "";
    for (let i = 0; i < trimmed.length; i++) {
      const ch = trimmed[i];
      if (ch === "/" && cur.trim() === "") {
        const regexMatch = WORLDBOOK_REGEX_PREFIX_RE.exec(trimmed.slice(i));
        if (regexMatch) {
          pushUnique(regexMatch[0]);
          cur = "";
          i += regexMatch[0].length - 1;
          continue;
        }
      }
      if (ch === "," || ch === "，" || ch === "、") {
        pushUnique(cur);
        cur = "";
        continue;
      }
      cur += ch;
    }
    pushUnique(cur);
  }
  return out;
}

function buildCatalogPreview(content: string, title: string, maxLen = 90): string {
  if (maxLen < 8) return "";
  const compact = String(content || "")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/[#*_`>|]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!compact || compact.toLowerCase() === String(title || "").trim().toLowerCase()) {
    return "";
  }
  return compact.length > maxLen ? compact.slice(0, maxLen - 1).trimEnd() + "…" : compact;
}

/**
 * 1-pass safe recursive worldbook activation:
 * - Source entries must already be priority-sorted (e.g. direct hits before constants) and respect `preventOutgoing`.
 * - Candidate entries skip `preventIncoming` and `global` (`sourceRank === 2`) books.
 * - Requires `minKeyLen = 2` to prevent single-character false-positive avalanches across 48K lore text.
 */
function collectRecursiveWorldbookMatches(
  sortedSourceEntries: NormalizedWorldbookEntry[],
  candidates: NormalizedWorldbookEntry[]
): { recursiveMatched: NormalizedWorldbookEntry[]; stillUnmatched: NormalizedWorldbookEntry[] } {
  const outgoingSources = sortedSourceEntries.filter((e) => !e.preventOutgoing);
  if (outgoingSources.length === 0 || candidates.length === 0) {
    return { recursiveMatched: [], stillUnmatched: candidates };
  }
  const recursiveRaw = outgoingSources
    .map((e) => `${e.title}\n${e.content}`)
    .join("\n\n")
    .slice(0, 48_000);
  if (!recursiveRaw) {
    return { recursiveMatched: [], stillUnmatched: candidates };
  }
  const recursiveLower = recursiveRaw.toLowerCase();
  const recursiveMatched: NormalizedWorldbookEntry[] = [];
  const stillUnmatched: NormalizedWorldbookEntry[] = [];

  for (const item of candidates) {
    if (item.sourceRank >= 2 || item.preventIncoming || item.keys.length === 0) {
      stillUnmatched.push(item);
      continue;
    }
    const hit = item.keys.some((k) => matchesWorldbookKey(k, recursiveRaw, recursiveLower, 2));
    if (hit) recursiveMatched.push(item);
    else stillUnmatched.push(item);
  }
  return { recursiveMatched, stillUnmatched };
}

/**
 * Zero-starvation worldbook catalog formatter:
 * 1. Reserves title+key baseline lines for as many entries (up to `maxCatalogItems`) as fit in `maxCatalogChars`,
 *    guaranteeing catalog title coverage never regresses on large 100+ entry worldbooks.
 * 2. Spends only the remaining surplus budget on 1-line previews (up to 90 chars) for char/chat entries (`sourceRank < 2`).
 */
function formatWorldbookCatalog(
  catalogPool: NormalizedWorldbookEntry[],
  maxCatalogItems: number,
  maxCatalogChars: number
): string {
  const fitted: Array<{ item: NormalizedWorldbookEntry; baseLine: string }> = [];
  let baseChars = 0;
  for (const item of catalogPool) {
    if (fitted.length >= maxCatalogItems) break;
    const shownKeys = item.keys
      .filter((k) => k.toLowerCase() !== item.title.toLowerCase())
      .slice(0, 4);
    const keyPart =
      shownKeys.length > 0
        ? `（触发词：${shownKeys.join("、")}）`
        : item.isConstant
          ? "（常驻）"
          : "";
    const baseLine = `- ${item.title}${keyPart}`;
    if (baseChars + baseLine.length + 1 > maxCatalogChars) break;
    fitted.push({ item, baseLine });
    baseChars += baseLine.length + 1;
  }

  let previewBudget = Math.max(0, maxCatalogChars - baseChars);
  let remainingEligible = fitted.filter((x) => x.item.sourceRank < 2).length;
  const catalogLines: string[] = [];

  for (const { item, baseLine } of fitted) {
    let line = baseLine;
    if (item.sourceRank < 2 && previewBudget >= 22 && remainingEligible > 0) {
      // Spread surplus evenly across all eligible char/chat entries (up to 320 chars when budget allows,
      // never artificially choking at 90 chars while catalog budget sits idle); on very dense books,
      // grant useful ~44-char previews to top-ranked entries until surplus runs out.
      const fairShare = Math.floor(previewBudget / remainingEligible) - 1;
      const targetLen = fairShare >= 24 ? Math.min(320, fairShare) : Math.min(44, previewBudget - 1);
      const preview = buildCatalogPreview(item.content, item.title, targetLen);
      if (preview && preview.length + 1 <= previewBudget) {
        line = `${baseLine}：${preview}`;
        previewBudget -= preview.length + 1;
      }
      remainingEligible -= 1;
    } else if (item.sourceRank < 2 && remainingEligible > 0) {
      remainingEligible -= 1;
    }
    catalogLines.push(line);
  }

  const omitted = catalogPool.length - catalogLines.length;
  if (omitted > 0) {
    catalogLines.push(`…另有 ${omitted} 条未展开词条`);
  }
  return catalogLines.join("\n");
}

function normalizeWorldbookEntries(entries: WorldbookEntryLike[]): NormalizedWorldbookEntry[] {
  if (!Array.isArray(entries) || entries.length === 0) return [];
  const out: NormalizedWorldbookEntry[] = [];
  const seenSig = new Set<string>();

  for (const e of entries) {
    if (!e || e.enabled === false || e.disable === true) continue;
    const isDynamicController = Boolean(e.__ndeDynamicController);
    const content = stripResidualEjsTags(stripSillyTavernComments(String(e.content || "")));
    if (!content) continue;
    const title = String(e.name || e.comment || "未命名词条").trim();
    if (WORLDBOOK_NOISE_TITLE_RE.test(title) || GLOBAL_WB_HARD_TITLE_RE.test(title)) continue;
    if (WORLDBOOK_ACU_CONTENT_RE.test(content) || PRESET_PROMPT_BLOB_RE.test(content)) continue;
    if (
      e.__ndeBookSource === "global" ||
      e.__ndeBookSource === "extra" ||
      e.__ndeBookSource === "chat"
    ) {
      if (GLOBAL_WB_HARD_CONTENT_RE.test(content)) {
        continue;
      }
    }
    // Skip pure XML wrapper stubs (e.g. "<lore>" or "</lore>") that carry no narrative content
    if (content.length < 48 && /^<\/?[a-zA-Z0-9_\-\u4e00-\u9fff]+>$/.test(content)) continue;

    const sig = `${title}::${hashSimple(content)}`;
    if (seenSig.has(sig)) continue;
    seenSig.add(sig);

    const isConstant = Boolean(e.constant || e.strategy?.type === "constant");
    const rawKeySource =
      Array.isArray(e.strategy?.keys) || typeof e.strategy?.keys === "string"
        ? e.strategy?.keys
        : Array.isArray(e.keys) || typeof e.keys === "string"
          ? e.keys
          : Array.isArray(e.key) || typeof e.key === "string"
            ? e.key
            : [];
    const keys = normalizeWorldbookKeys(rawKeySource);
    const sourceRank =
      e.__ndeBookSource === "global"
        ? 2
        : e.__ndeBookSource === "extra"
          ? 1.5
          : e.__ndeBookSource === "chat"
            ? 1
            : 0;
    const preventIncoming = Boolean(e.recursion?.prevent_incoming || e.excludeRecursion);
    const preventOutgoing = Boolean(e.recursion?.prevent_outgoing || e.preventRecursion);
    out.push({
      title,
      content,
      isConstant,
      keys,
      sourceRank,
      preventIncoming,
      preventOutgoing,
      isDynamicController,
    });
  }
  return out;
}

/**
 * Incremental & Budgeted Worldbook Harvester:
 * - Includes character & chat constant entries (excluding noise/MVU/ACU auto-summaries).
 * - Dynamically resolved EJS controller entries (`matchTier: -1`) receive top budget protection.
 * - Global worldbooks (`sourceRank === 2`) NEVER auto-inject via `constant: true` to avoid flooding
 *   Brain prompts with unrelated global style guides / utility books; global entries only activate
 *   when a real >=2-char keyword or regex matches harvested story text.
 * - Supports SillyTavern regex keys (`/pattern/flags`) and 1-pass safe recursive activation
 *   (honors prevent_incoming/prevent_outgoing, skips global books, enforces >=2-char keys, and
 *   always ranks recursive matches below all dynamic, direct & constant hits).
 * - Formats unmatched catalog with title-reserved zero-starvation previews for char/chat entries.
 */
const DORMANT_VAULT_HEADER_RE =
  /^\s*(?:>{1,3}\s*)?(?:(?:#{1,6}\s+(?:\*\*|__)?\s*(?:(?:[①②③④⑤⑥⑦⑧⑨⑩]|\d+[.)、]?)\s*)?(?:\*\*|__)?\s*【?[^】\n]{0,24}(?:休眠|冷备|封存)[^】\n]{0,16}】?)|(?:(?:\*\*|__)?\s*(?:[①②③④⑤⑥⑦⑧⑨⑩]|\d+[.)、]?)\s*(?:\*\*|__)?\s*(?:={2,}\s*)?(?:【[^】\n]{0,24}(?:休眠|冷备|封存)[^】\n]{0,16}】|(?:休眠|冷备|封存)[^\n]{0,16}?(?:仓|区|库|伏笔|闲笔|旧账)?\s*(?:\*\*|__)?\s*(?:[:：]|$)))|(?:(?:\*\*|__)?\s*(?:={2,}\s*)?【[^】\n]{0,24}(?:休眠|冷备|封存)[^】\n]{0,16}】))/;

const VAULT_EXIT_CIRCLED_RE =
  /^\s*(?:>{1,3}\s*)?(?:#{1,6}\s+)?(?:\*\*|__)?\s*[①②③④⑤⑥⑦⑧⑨⑩]\s*(?:\*\*|__)?\s*(?:={2,}\s*)?(?:【[^】\n]{1,36}】|[^\n]{1,24}(?:[:：]|$))/;
const VAULT_EXIT_MARKDOWN_RE = /^\s*(?:>{1,3}\s*)?#{1,6}\s+\S/;
const VAULT_EXIT_DELIMITER_RE = /^\s*={3,}\s*【[^】\n]{1,36}】\s*={3,}\s*$/;
const VAULT_EXIT_STANDALONE_BRACKET_RE =
  /^\s*(?:>{1,3}\s*)?(?:\*\*|__)?\s*【(?!.*(?:伏线|旧账|闲笔|旧印象|旧关系|休眠|冷备|封存))[^】\n]{0,14}(?:题材底色|底色与红线|远景主轴|长期关系|关系弧线|当前中观|中观一幕|本幕推演|推演与护栏|各方力场|因果热账|演化条件|暗线真相|未爆后手|人物真实心思|台前风向|导演便签|补记|备注|附注|总纲|阶段总览)[^】\n]{0,14}】\s*(?:\*\*|__)?\s*[:：]?\s*$/;
const VAULT_NUMBERED_HEADER_RE =
  /^\s*(?:>{1,3}\s*)?(?:\*\*|__)?\s*(\d+)[.、]\s*(?:\*\*|__)?\s*【[^】\n]{1,36}】/;
const VAULT_NUMBERED_ITEM_RE = /^\s*(?:>{1,3}\s*)?(?:\*\*|__)?\s*(\d+)[.)、]\s+/;

/**
 * Strips dormant/cold-storage vault sections (e.g. `⑤【休眠闲笔仓】`, `**⑤【休眠闲笔仓】**`, `④ **【休眠闲笔仓】**`,
 * `### 休眠闲笔仓`, `4.【休眠闲笔仓】`) before feeding `backstageVault` into Tier 2.5 worldbook
 * keyword scanning so archived idle hooks never steal active worldbook recall slots.
 *
 * Carefully distinguishes true top-level section headers from list items (`- 【...】`, `1. 【...】`,
 * `【旧玉佩】：正文`) so dormant items never prematurely terminate the dormant block.
 */
export function stripDormantVaultForWorldbookScan(vault: string | undefined | null): string {
  const src = String(vault || "");
  if (!src.trim()) return "";
  const normalized = src
    .replace(/(?<=[^\n])\s+(?=(?:\*\*|__)?\s*[①②③④⑤⑥⑦⑧⑨⑩]\s*(?:\*\*|__)?\s*【)/g, "\n")
    .replace(/(?<=[^\n])\s+(?=(?:\*\*|__)?\s*\d+[.、]\s*(?:\*\*|__)?\s*【)/g, "\n");
  const lines = normalized.split(/\r?\n/);
  const kept: string[] = [];
  let inDormantSection = false;
  let dormantNumberPrefix: number | null = null;
  let lastDormantItemNum = 0;

  for (const line of lines) {
    if (DORMANT_VAULT_HEADER_RE.test(line)) {
      inDormantSection = true;
      const numMatch = line.match(VAULT_NUMBERED_HEADER_RE);
      dormantNumberPrefix = numMatch ? Number(numMatch[1]) : null;
      lastDormantItemNum = 0;
      continue;
    }
    if (inDormantSection) {
      const numMatch = line.match(VAULT_NUMBERED_HEADER_RE);
      const seqNum = numMatch ? Number(numMatch[1]) : null;
      const isSequentialSubItem =
        seqNum !== null && lastDormantItemNum > 0 && seqNum === lastDormantItemNum + 1;
      const isGreaterNumberedSection =
        dormantNumberPrefix !== null &&
        seqNum !== null &&
        seqNum > dormantNumberPrefix &&
        !isSequentialSubItem;
      const isTrueNextSection =
        VAULT_EXIT_CIRCLED_RE.test(line) ||
        VAULT_EXIT_MARKDOWN_RE.test(line) ||
        VAULT_EXIT_DELIMITER_RE.test(line) ||
        VAULT_EXIT_STANDALONE_BRACKET_RE.test(line) ||
        isGreaterNumberedSection;
      if (isTrueNextSection) {
        inDormantSection = false;
        dormantNumberPrefix = null;
        lastDormantItemNum = 0;
      } else {
        const itemNumMatch = line.match(VAULT_NUMBERED_ITEM_RE);
        if (itemNumMatch) {
          const n = Number(itemNumMatch[1]);
          if (n === 1 || (lastDormantItemNum > 0 && n === lastDormantItemNum + 1)) {
            lastDormantItemNum = n;
          }
        }
      }
    }
    if (!inDormantSection) {
      kept.push(line);
    }
  }
  return kept.join("\n").trim();
}

export function selectActiveWorldbookLore(
  entries: WorldbookEntryLike[],
  recentScanText: string,
  maxChars = 48_000,
  maxCatalogItems = 200,
  maxCatalogChars = 6_000,
  extraScan?: { queryText?: string; charBioText?: string; backstageVaultText?: string }
): {
  text: string;
  staticText: string;
  dynamicText: string;
  keys: string[];
  catalogText: string;
  catalogCount: number;
  overflowCount: number;
} {
  const cleanEntries = normalizeWorldbookEntries(entries);
  if (cleanEntries.length === 0) {
    return {
      text: "",
      staticText: "",
      dynamicText: "",
      keys: [],
      catalogText: "",
      catalogCount: 0,
      overflowCount: 0,
    };
  }
  const scanRaw = String(recentScanText || "");
  const scanLower = scanRaw.toLowerCase();
  const queryRaw = String(extraScan?.queryText || "");
  const queryLower = queryRaw.toLowerCase();
  const bioRaw = String(extraScan?.charBioText || "");
  const bioLower = bioRaw.toLowerCase();
  const vaultRaw = stripDormantVaultForWorldbookScan(extraScan?.backstageVaultText);
  const vaultLower = vaultRaw.toLowerCase();
  const matched: Array<{ item: NormalizedWorldbookEntry; matchTier: number; hadDirectHit: boolean }> = [];
  let unmatched: NormalizedWorldbookEntry[] = [];

  // Pure static blue-light classification: char/chat constant entries without EJS dynamic controller behavior.
  // Keeping classification & ordering purely structural (independent of whether a constant title/key was also
  // mentioned in recent text) ensures `staticText` remains bit-for-bit stable across Brain ticks for KV Prefix Cache reuse.
  const isPureStaticConstant = (entry: NormalizedWorldbookEntry): boolean =>
    Boolean(entry.isConstant && entry.sourceRank < 2 && !entry.isDynamicController);

  // Pass 1: Dynamic controller entries (-1) + pure static blue-light constants (0.5) + direct prose/directive hits (1) + char-bio green-light hits (1.5)
  for (const item of cleanEntries) {
    if (item.isDynamicController) {
      matched.push({ item, matchTier: -1, hadDirectHit: true });
      continue;
    }
    const minKeyLen = item.sourceRank >= 1.5 ? 2 : 1;
    const directKeywordHit =
      item.keys.length > 0 &&
      Boolean(scanRaw) &&
      item.keys.some((k) => matchesWorldbookKey(k, scanRaw, scanLower, minKeyLen));
    const directiveQueryHit =
      Boolean(queryLower) && matchesWorldbookQuery(item, queryRaw, queryLower);
    const charBioKeywordHit =
      item.sourceRank <= 1 &&
      item.keys.length > 0 &&
      Boolean(bioRaw) &&
      item.keys.some((k) => matchesWorldbookKey(k, bioRaw, bioLower, 2));
    if (isPureStaticConstant(item)) {
      matched.push({ item, matchTier: 0.5, hadDirectHit: Boolean(directKeywordHit || directiveQueryHit) });
    } else if (directKeywordHit || directiveQueryHit) {
      matched.push({ item, matchTier: 1, hadDirectHit: true });
    } else if (charBioKeywordHit) {
      matched.push({ item, matchTier: 1.5, hadDirectHit: false });
    } else {
      unmatched.push(item);
    }
  }

  // Pass 2 (1-pass safe recursion): Sort dynamic & direct hits ahead of passive constants before slicing 48K scan text
  if (matched.length > 0 && unmatched.length > 0) {
    const recursionSources = [...matched]
      .sort(
        (a, b) =>
          (a.matchTier === -1 ? -1 : 0) - (b.matchTier === -1 ? -1 : 0) ||
          (a.hadDirectHit ? 0 : 1) - (b.hadDirectHit ? 0 : 1) ||
          a.matchTier - b.matchTier ||
          a.item.sourceRank - b.item.sourceRank
      )
      .map((m) => m.item);
    const rec = collectRecursiveWorldbookMatches(recursionSources, unmatched);
    for (const item of rec.recursiveMatched) {
      matched.push({ item, matchTier: 2, hadDirectHit: false });
    }
    unmatched = rec.stillUnmatched;
  }

  // Pass 3 (Guarded backstageVault recall — matchTier: 2.5):
  // Allows Brain to read full lore of offscreen figures/events it is actively cultivating in backstageVault.
  // Anti-snowball guards: strictly char/chat books only (sourceRank < 2), >=2-char keys/title match,
  // NEVER feeds into 1-hop recursion, ranked below all active/recursive entries, sorted by relevance
  // (title/core-title hit > multi-key hit > long specific key > single 2-char generic key), and capped by entry/char quota.
  if (vaultLower && unmatched.length > 0) {
    const stillUnmatched: NormalizedWorldbookEntry[] = [];
    const vaultHits: Array<{ item: NormalizedWorldbookEntry; score: number }> = [];
    for (const item of unmatched) {
      if (item.sourceRank < 2) {
        const score = scoreBackstageVaultRecall(item, vaultRaw, vaultLower);
        if (score > 0) {
          vaultHits.push({ item, score });
          continue;
        }
      }
      stillUnmatched.push(item);
    }
    vaultHits.sort((a, b) => b.score - a.score || a.item.sourceRank - b.item.sourceRank);
    for (const h of vaultHits) {
      matched.push({ item: h.item, matchTier: 2.5, hadDirectHit: false });
    }
    unmatched = stillUnmatched;
  }

  // Tier bands:
  // 0: Dynamic controller entries (-1) — top budget protection
  // 1: Pure static blue-light constants (0.5) — stable sourceRank + original book order, protected from green-light eviction
  // 2: Dynamic direct/directive/bio green-light hits (1 / 1.5)
  // 3: 1-hop recursive hits (2)
  // 4: Guarded backstageVault recall (2.5)
  // (JS Array.prototype.sort is stable, preserving original book order within static constants and vaultHits relevance order within 2.5)
  const tierBand = (t: number) => (t === -1 ? 0 : t === 0.5 ? 1 : t < 2 ? 2 : t === 2 ? 3 : 4);
  matched.sort(
    (a, b) =>
      tierBand(a.matchTier) - tierBand(b.matchTier) ||
      a.item.sourceRank - b.item.sourceRank ||
      a.matchTier - b.matchTier
  );
  unmatched.sort((a, b) => a.sourceRank - b.sourceRank);

  const chunks: string[] = [];
  const staticChunks: string[] = [];
  const dynamicChunks: string[] = [];
  const usedKeys: string[] = [];
  const overflowToCatalog: NormalizedWorldbookEntry[] = [];
  const backstageFallbackCatalog: NormalizedWorldbookEntry[] = [];
  let usedChars = 0;
  let backstageUsedCount = 0;
  let backstageUsedChars = 0;
  const maxBackstageEntries = 5;
  const maxBackstageChars = Math.max(4_000, Math.round(maxChars * 0.22));

  const pushChunk = (entry: NormalizedWorldbookEntry, chunkText: string) => {
    chunks.push(chunkText);
    if (isPureStaticConstant(entry)) {
      staticChunks.push(chunkText);
    } else {
      dynamicChunks.push(chunkText);
    }
    usedKeys.push(entry.title);
  };

  for (const { item, matchTier } of matched) {
    const block = `【${item.title}】\n${item.content}`;
    if (matchTier === 2.5) {
      if (backstageUsedCount >= maxBackstageEntries || backstageUsedChars >= maxBackstageChars) {
        backstageFallbackCatalog.push(item);
        continue;
      }
      const avail = Math.min(maxChars - usedChars, maxBackstageChars - backstageUsedChars);
      if (block.length > avail) {
        if (avail > 220) {
          const clipped = block.slice(0, avail - 1) + "…";
          pushChunk(item, clipped);
          usedChars += clipped.length + 2;
          backstageUsedChars += clipped.length + 2;
          backstageUsedCount += 1;
        } else {
          backstageFallbackCatalog.push(item);
        }
        continue;
      }
      pushChunk(item, block);
      usedChars += block.length + 2;
      backstageUsedChars += block.length + 2;
      backstageUsedCount += 1;
      continue;
    }

    if (usedChars + block.length > maxChars) {
      const remain = maxChars - usedChars;
      if (remain > 180) {
        pushChunk(item, block.slice(0, remain - 1) + "…");
        usedChars = maxChars;
      } else {
        overflowToCatalog.push(item);
      }
      continue;
    }
    pushChunk(item, block);
    usedChars += block.length + 2;
  }

  const catalogPool = [...overflowToCatalog, ...backstageFallbackCatalog, ...unmatched];
  const catalogText = formatWorldbookCatalog(catalogPool, maxCatalogItems, maxCatalogChars);

  return {
    text: chunks.join("\n\n"),
    staticText: staticChunks.join("\n\n"),
    dynamicText: dynamicChunks.join("\n\n"),
    keys: usedKeys,
    catalogText,
    catalogCount: catalogPool.length,
    overflowCount: overflowToCatalog.length,
  };
}

export interface WritersRoomWorldbookFunnelOptions {
  /** Current player question in Writers' Room (highest priority Tier 1a). */
  currentQueryText?: string;
  /** Recent prior player turns in Writers' Room (secondary Tier 1b for follow-up continuity). */
  historyQueryText?: string;
  /** Legacy combined query scan text (used when currentQueryText is omitted). */
  queryScanText?: string;
  recentScanText?: string;
  /** Optional character card bio/scenario text to expand char/chat green-light entries mentioned in the card itself. */
  charBioText?: string;
  /** Optional backstageVault + active ambientTrace focus text for low-priority Tier 2.5 offscreen lore recall. */
  backstageVaultText?: string;
  maxFullChars?: number;
  maxCatalogItems?: number;
  maxCatalogChars?: number;
}

export interface WritersRoomWorldbookFunnelResult {
  queryLoreText: string;
  storyLoreText: string;
  catalogText: string;
  queryKeys: string[];
  storyKeys: string[];
  catalogCount: number;
  totalValidEntries: number;
}

const GENERIC_STRIPPED_TITLE_RE =
  /^(?:背景|历史|设定|规则|人物|关系|能力|简介|说明|总览|补充|备注|世界|剧情|货币|地理|势力|常识|制度|体系)$/;

function matchesWorldbookQuery(
  item: NormalizedWorldbookEntry,
  queryRaw: string,
  queryLower: string
): boolean {
  if (!queryLower) return false;
  const titleLow = item.title.toLowerCase();
  const coreTitle = titleLow
    .replace(/^(?:[\d_.\-#、·:：\s]+|(?:[【\[（(][^】\]）)]+[】\]）)]\s*))+/, "")
    .replace(/(?:\s*[【\[（(][^】\]）)]+[】\]）)])+$/, "")
    .trim();
  const isGenericStripped =
    coreTitle !== titleLow && GENERIC_STRIPPED_TITLE_RE.test(coreTitle);
  if (
    (titleLow.length >= 2 && item.title !== "未命名词条" && queryLower.includes(titleLow)) ||
    (!isGenericStripped && coreTitle.length >= 2 && coreTitle !== "未命名词条" && queryLower.includes(coreTitle))
  ) {
    return true;
  }
  if (item.keys.length > 0) {
    // Enforce >= 2 chars on trigger keys to prevent single-character false positives in chatty Writers' Room messages
    return item.keys.some((k) => matchesWorldbookKey(k, queryRaw, queryLower, 2));
  }
  return false;
}

/**
 * Relevance scorer for Tier 2.5 `backstageVault` worldbook recall:
 * Ensures specific offscreen character/event entries outrank broad 2-char generic setting entries
 * (like "帝国", "学院", "银币", "规则") that happen to appear first in a large worldbook.
 */
function scoreBackstageVaultRecall(
  item: NormalizedWorldbookEntry,
  vaultRaw: string,
  vaultLower: string
): number {
  if (!vaultLower || item.sourceRank >= 2) return 0;
  let score = 0;
  const titleLow = item.title.toLowerCase();
  const coreTitle = titleLow
    .replace(/^(?:[\d_.\-#、·:：\s]+|(?:[【\[（(][^】\]）)]+[】\]）)]\s*))+/, "")
    .replace(/(?:\s*[【\[（(][^】\]）)]+[】\]）)])+$/, "")
    .trim();
  const isGenericStripped =
    (coreTitle !== titleLow && GENERIC_STRIPPED_TITLE_RE.test(coreTitle)) ||
    GENERIC_STRIPPED_TITLE_RE.test(titleLow);

  if (titleLow.length >= 2 && item.title !== "未命名词条" && vaultLower.includes(titleLow)) {
    score += isGenericStripped ? 18 : 65 + Math.min(20, titleLow.length * 2);
  } else if (
    !isGenericStripped &&
    coreTitle.length >= 2 &&
    coreTitle !== "未命名词条" &&
    vaultLower.includes(coreTitle)
  ) {
    score += 55 + Math.min(20, coreTitle.length * 2);
  }

  let matchedKeyCount = 0;
  let longestKeyLen = 0;
  for (const rawK of item.keys) {
    if (matchesWorldbookKey(rawK, vaultRaw, vaultLower, 2)) {
      matchedKeyCount += 1;
      const cleanLen = String(rawK || "")
        .replace(WORLDBOOK_REGEX_KEY_RE, "$1")
        .trim().length;
      if (cleanLen > longestKeyLen) longestKeyLen = cleanLen;
    }
  }
  if (matchedKeyCount > 0) {
    score += matchedKeyCount * 16 + Math.min(18, longestKeyLen * 3);
  }
  if (score > 0 && isGenericStripped && matchedKeyCount <= 1 && longestKeyLen <= 2) {
    score = Math.min(score, 12);
  }
  return score;
}

/**
 * 3-Tier Writers' Room Worldbook Funnel:
 * - Tier 1a: Matches current player question (highest priority)
 * - Tier 1b: Matches recent prior Writers' Room user turns (follow-up continuity without overriding topic shifts)
 * - Tier 2: Active story entries (char/chat constant or matched in recent prose; global constant stays in catalog)
 *   + safe 1-pass recursive links (strictly lower priority than Tier 1 & direct Tier 2 hits)
 * - Tier 3: Title-reserved catalog with concise previews for char/chat entries so Writers' Room aligns with Brain
 */
export function selectWritersRoomWorldbookFunnel(
  entries: WorldbookEntryLike[],
  opts: WritersRoomWorldbookFunnelOptions = {}
): WritersRoomWorldbookFunnelResult {
  const cleanEntries = normalizeWorldbookEntries(entries);
  if (cleanEntries.length === 0) {
    return {
      queryLoreText: "",
      storyLoreText: "",
      catalogText: "",
      queryKeys: [],
      storyKeys: [],
      catalogCount: 0,
      totalValidEntries: 0,
    };
  }

  const currentRaw = String(opts.currentQueryText ?? opts.queryScanText ?? "");
  const currentLower = currentRaw.toLowerCase();
  const historyRaw = String(opts.historyQueryText ?? "");
  const historyLower = historyRaw.toLowerCase();
  const recentRaw = String(opts.recentScanText || "");
  const recentLower = recentRaw.toLowerCase();
  const bioRaw = String(opts.charBioText || "");
  const bioLower = bioRaw.toLowerCase();
  const vaultRaw = stripDormantVaultForWorldbookScan(opts.backstageVaultText);
  const vaultLower = vaultRaw.toLowerCase();
  const maxFullChars = Math.max(3_200, Math.round(opts.maxFullChars || 52_000));
  const maxCatalogItems = Math.max(20, Math.round(opts.maxCatalogItems || 200));
  const maxCatalogChars = Math.max(1_200, Math.round(opts.maxCatalogChars || 6_000));

  const tier1Current: NormalizedWorldbookEntry[] = [];
  const tier1History: NormalizedWorldbookEntry[] = [];
  const tier2: NormalizedWorldbookEntry[] = [];
  const tier2CharBio: NormalizedWorldbookEntry[] = [];
  let tier3: NormalizedWorldbookEntry[] = [];

  for (const item of cleanEntries) {
    if (matchesWorldbookQuery(item, currentRaw, currentLower)) {
      tier1Current.push(item);
      continue;
    }
    if (historyLower && matchesWorldbookQuery(item, historyRaw, historyLower)) {
      tier1History.push(item);
      continue;
    }
    // Global constant books stay in Tier 3 catalog unless explicitly triggered by story text or user query
    let hitStory = item.isConstant && item.sourceRank < 2;
    if (!hitStory && recentRaw && item.keys.length > 0) {
      const minKeyLen = item.sourceRank >= 1.5 ? 2 : 1;
      hitStory = item.keys.some((k) => matchesWorldbookKey(k, recentRaw, recentLower, minKeyLen));
    }
    if (hitStory) {
      tier2.push(item);
    } else if (item.sourceRank <= 1 && bioRaw && item.keys.length > 0 && item.keys.some((k) => matchesWorldbookKey(k, bioRaw, bioLower, 2))) {
      tier2CharBio.push(item);
    } else {
      tier3.push(item);
    }
  }

  const sortByPriority = (a: NormalizedWorldbookEntry, b: NormalizedWorldbookEntry) =>
    Number(b.isDynamicController) - Number(a.isDynamicController) ||
    a.sourceRank - b.sourceRank ||
    Number(a.isConstant) - Number(b.isConstant);
  tier1Current.sort(sortByPriority);
  tier1History.sort(sortByPriority);
  tier2.sort(sortByPriority);
  tier2CharBio.sort(sortByPriority);

  // Safe 1-pass recursion aligned with Brain (query hits prioritized ahead of story entries; charBio after constants; never displaces Tier 1/2)
  const tier1 = [...tier1Current, ...tier1History];
  const tier2Ordered = [...tier2, ...tier2CharBio];
  const rec = collectRecursiveWorldbookMatches([...tier1, ...tier2Ordered], tier3);
  const tier2Recursive = rec.recursiveMatched.sort((a, b) => a.sourceRank - b.sourceRank);
  tier3 = rec.stillUnmatched;

  // Guarded Tier 2.5 backstageVault recall for Writers' Room (ranked by relevance, never recurses, max 5 entries / 22% budget)
  const tier2Backstage: NormalizedWorldbookEntry[] = [];
  if (vaultLower && tier3.length > 0) {
    const stillUnmatched: NormalizedWorldbookEntry[] = [];
    const vaultHits: Array<{ item: NormalizedWorldbookEntry; score: number }> = [];
    for (const item of tier3) {
      if (item.sourceRank < 2) {
        const score = scoreBackstageVaultRecall(item, vaultRaw, vaultLower);
        if (score > 0) {
          vaultHits.push({ item, score });
          continue;
        }
      }
      stillUnmatched.push(item);
    }
    vaultHits.sort((a, b) => b.score - a.score || a.item.sourceRank - b.item.sourceRank);
    for (const h of vaultHits) tier2Backstage.push(h.item);
    tier3 = stillUnmatched;
  }
  tier3.sort((a, b) => a.sourceRank - b.sourceRank);

  const queryChunks: string[] = [];
  const queryKeys: string[] = [];
  const storyChunks: string[] = [];
  const storyKeys: string[] = [];
  const overflowToCatalog: NormalizedWorldbookEntry[] = [];
  const backstageFallbackCatalog: NormalizedWorldbookEntry[] = [];
  const tier1SoftCap = tier2Ordered.length > 0 ? Math.round(maxFullChars * 0.7) : maxFullChars;
  let usedChars = 0;
  const deferredTier1: NormalizedWorldbookEntry[] = [];

  const appendBlock = (
    item: NormalizedWorldbookEntry,
    chunks: string[],
    keys: string[],
    limit: number
  ): boolean => {
    const block = `【${item.title}】\n${item.content}`;
    if (usedChars + block.length <= limit) {
      chunks.push(block);
      keys.push(item.title);
      usedChars += block.length + 2;
      return true;
    }
    const remain = limit - usedChars;
    if (remain > 220) {
      chunks.push(block.slice(0, remain - 1) + "…");
      keys.push(item.title);
      usedChars = limit;
      return true;
    }
    return false;
  };

  for (const item of tier1) {
    if (!appendBlock(item, queryChunks, queryKeys, tier1SoftCap)) {
      deferredTier1.push(item);
    }
  }
  for (const item of tier2Ordered) {
    if (!appendBlock(item, storyChunks, storyKeys, maxFullChars)) {
      overflowToCatalog.push(item);
    }
  }
  for (const item of deferredTier1) {
    if (!appendBlock(item, queryChunks, queryKeys, maxFullChars)) {
      overflowToCatalog.push(item);
    }
  }
  for (const item of tier2Recursive) {
    if (!appendBlock(item, storyChunks, storyKeys, maxFullChars)) {
      overflowToCatalog.push(item);
    }
  }

  let backstageUsedCount = 0;
  let backstageUsedChars = 0;
  const maxBackstageEntries = 5;
  const maxBackstageChars = Math.max(4_000, Math.round(maxFullChars * 0.22));
  for (const item of tier2Backstage) {
    if (backstageUsedCount >= maxBackstageEntries || backstageUsedChars >= maxBackstageChars) {
      backstageFallbackCatalog.push(item);
      continue;
    }
    const block = `【${item.title}】\n${item.content}`;
    const avail = Math.min(maxFullChars - usedChars, maxBackstageChars - backstageUsedChars);
    if (block.length <= avail) {
      storyChunks.push(block);
      storyKeys.push(item.title);
      usedChars += block.length + 2;
      backstageUsedChars += block.length + 2;
      backstageUsedCount += 1;
    } else if (avail > 220) {
      const clipped = block.slice(0, avail - 1) + "…";
      storyChunks.push(clipped);
      storyKeys.push(item.title);
      usedChars += clipped.length + 2;
      backstageUsedChars += clipped.length + 2;
      backstageUsedCount += 1;
    } else {
      backstageFallbackCatalog.push(item);
    }
  }

  const catalogPool = [...overflowToCatalog, ...backstageFallbackCatalog, ...tier3];
  const catalogText = formatWorldbookCatalog(catalogPool, maxCatalogItems, maxCatalogChars);

  return {
    queryLoreText: queryChunks.join("\n\n"),
    storyLoreText: storyChunks.join("\n\n"),
    catalogText,
    queryKeys,
    storyKeys,
    catalogCount: catalogPool.length,
    totalValidEntries: cleanEntries.length,
  };
}

const PRESET_STYLE_VAR_KEY_RE =
  /^(?:字数要求|状态栏|人格|人格内容|talk|主奴情趣化|nsfw逻辑|nsfw|男性向|女性向|文风|写作风格|破甲|思维链|输出格式|选项开关|摘要开关|文风开关|视角切换|防抢话|防重复|catgod_oracle|nde_v5_story_ecology|preset_|prompt_|style_|nsfw_|cot_|ui_|system_|_)/i;

const PRESET_PROMPT_BLOB_RE =
  /SOP补充协议|文风创作核心规则|开始自言自语地思考|暴躁老姐|糖糖公司|输出字数必须|作为AI|思维链规则/i;

/**
 * Filters out SillyTavern preset style switches / NSFW SOP prompt blobs from chatMetadata.variables
 * and prioritizes real in-world MVU `stat_data` so the Macro Brain only sees clean story state.
 */
export function sanitizeMvuVariables(raw: unknown): Record<string, unknown> | null {
  if (!raw || typeof raw !== "object") return null;

  // If SillyTavern message.variables array was passed directly, unwrap latest object element
  if (Array.isArray(raw)) {
    for (let i = raw.length - 1; i >= 0; i--) {
      const cleaned = sanitizeMvuVariables(raw[i]);
      if (cleaned) return cleaned;
    }
    return null;
  }

  const obj = raw as Record<string, unknown>;

  // Standard MVU (MagVarUpdate) stores clean in-world state under `stat_data`
  if (obj.stat_data && typeof obj.stat_data === "object" && !Array.isArray(obj.stat_data)) {
    const cleanStat = stripPollutedEntries(obj.stat_data as Record<string, unknown>, 0);
    if (cleanStat && Object.keys(cleanStat).length > 0) {
      return { stat_data: cleanStat };
    }
  }

  const cleaned = stripPollutedEntries(obj, 0);
  return cleaned && Object.keys(cleaned).length > 0 ? cleaned : null;
}

function stripPollutedEntries(
  obj: Record<string, unknown>,
  depth: number
): Record<string, unknown> | null {
  if (depth > 4) return null;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    const key = String(k || "").trim();
    if (!key) continue;
    if (PRESET_STYLE_VAR_KEY_RE.test(key)) continue;
    if (v === null || v === undefined) continue;

    if (typeof v === "string") {
      const trimmed = v.trim();
      if (!trimmed) continue;
      if (PRESET_PROMPT_BLOB_RE.test(trimmed)) continue;
      // Drop multi-paragraph instruction blobs stored in preset toggle variables
      if (trimmed.length > 600 && /(?:规则|协议|视角|描写手法|指令|必须|严禁)/.test(trimmed)) {
        continue;
      }
      out[key] = trimmed;
    } else if (typeof v === "number" || typeof v === "boolean") {
      out[key] = v;
    } else if (Array.isArray(v)) {
      const cleanArr = v
        .filter((item) => {
          if (item === null || item === undefined) return false;
          if (typeof item === "string") {
            const s = item.trim();
            return Boolean(s) && !PRESET_PROMPT_BLOB_RE.test(s);
          }
          return true;
        })
        .slice(0, 30);
      if (cleanArr.length > 0) out[key] = cleanArr;
    } else if (typeof v === "object") {
      const nested = stripPollutedEntries(v as Record<string, unknown>, depth + 1);
      if (nested && Object.keys(nested).length > 0) {
        out[key] = nested;
      }
    }
  }
  return Object.keys(out).length > 0 ? out : null;
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return Boolean(v) && typeof v === "object" && !Array.isArray(v);
}

function hasDirectScalar(obj: Record<string, unknown>): boolean {
  for (const v of Object.values(obj)) {
    if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") {
      return true;
    }
  }
  return false;
}

/**
 * Identifies an entity dictionary (e.g. `人物: { 林雪: {好感: 60}, 柳青: {好感: 20}, ... }`)
 * while refusing to misclassify top-level containers of nested dictionaries (e.g. `stat_data: { 世界, 主角, 人物, 任务 }`).
 */
function isEntityDictionary(obj: Record<string, unknown>): boolean {
  const entries = Object.entries(obj);
  if (entries.length < 3) return false;
  let objCount = 0;
  let scalarBearingCount = 0;
  for (const [, v] of entries) {
    if (isPlainObject(v)) {
      objCount += 1;
      if (hasDirectScalar(v)) scalarBearingCount += 1;
    }
  }
  return (
    objCount >= 3 &&
    objCount / entries.length >= 0.6 &&
    scalarBearingCount >= Math.ceil(objCount * 0.5)
  );
}

function trimStringLeaf(v: string, maxLen: number): string {
  return v.length > maxLen ? v.slice(0, maxLen - 1) + "…" : v;
}

function summarizeRecordScalars(obj: Record<string, unknown>, maxFields = 4, strCap = 60): Record<string, unknown> {
  const summary: Record<string, unknown> = {};
  let count = 0;
  for (const [k, v] of Object.entries(obj)) {
    if (count >= maxFields) break;
    if (typeof v === "number" || typeof v === "boolean") {
      summary[k] = v;
      count += 1;
    } else if (typeof v === "string") {
      summary[k] = trimStringLeaf(v, strCap);
      count += 1;
    }
  }
  if (count === 0) {
    summary["…"] = `${Object.keys(obj).length}项`;
  }
  return summary;
}

/**
 * Nested-aware compaction fallback: if `obj` contains nested entity objects (like `人物` or `任务`),
 * preserves prose-mentioned sub-entries (or top sub-entries) summarized to scalars instead of collapsing
 * the entire container into an opaque `{"…":"N项"}`.
 */
function compactFallbackObject(
  obj: Record<string, unknown>,
  recentLower: string,
  maxFields = 4,
  strCap = 50,
  maxNestedKept = 4
): Record<string, unknown> {
  const entries = Object.entries(obj);
  const plainSubEntries = entries.filter(([, v]) => isPlainObject(v)) as Array<[string, Record<string, unknown>]>;

  if (plainSubEntries.length > 0 && (!hasDirectScalar(obj) || isEntityDictionary(obj))) {
    const mentioned: Array<[string, Record<string, unknown>]> = [];
    const unmentioned: Array<[string, Record<string, unknown>]> = [];
    for (const pair of plainSubEntries) {
      const kLow = pair[0].toLowerCase();
      if (kLow.length >= 2 && recentLower && recentLower.includes(kLow)) {
        mentioned.push(pair);
      } else {
        unmentioned.push(pair);
      }
    }
    const out: Record<string, unknown> = {};
    // Preserve any direct scalars on the container first (up to 2)
    let scalarAdded = 0;
    for (const [k, v] of entries) {
      if (scalarAdded >= 2) break;
      if (typeof v === "number" || typeof v === "boolean") {
        out[k] = v;
        scalarAdded += 1;
      } else if (typeof v === "string") {
        out[k] = trimStringLeaf(v, strCap);
        scalarAdded += 1;
      }
    }
    const chosen = [
      ...mentioned.slice(0, maxNestedKept),
      ...unmentioned.slice(0, Math.max(0, maxNestedKept - mentioned.length)),
    ];
    for (const [k, v] of chosen) {
      out[k] = summarizeRecordScalars(v, Math.max(2, maxFields - 1), strCap);
    }
    const omitted = plainSubEntries.length - chosen.length;
    if (omitted > 0) {
      out["…其余"] = `${omitted}项`;
    }
    if (Object.keys(out).length > 0) return out;
  }

  return summarizeRecordScalars(obj, maxFields, strCap);
}

function compactMvuTree(
  val: unknown,
  recentLower: string,
  depth: number,
  aggressive: boolean
): unknown {
  if (typeof val === "string") {
    return trimStringLeaf(val, aggressive ? 80 : 160);
  }
  if (val === null || val === undefined || typeof val !== "object") {
    return val;
  }
  if (Array.isArray(val)) {
    const cap = aggressive ? 5 : 12;
    const sliced = val
      .slice(0, cap)
      .map((item) => compactMvuTree(item, recentLower, depth + 1, aggressive));
    if (val.length > cap) sliced.push(`…(+${val.length - cap})`);
    return sliced;
  }
  const obj = val as Record<string, unknown>;
  if (depth >= (aggressive ? 2 : 3)) {
    return compactFallbackObject(obj, recentLower, aggressive ? 3 : 5, aggressive ? 40 : 80, aggressive ? 3 : 6);
  }

  // Only treat depth >= 1 objects as entity dictionaries so top-level `stat_data` containers
  // (`世界 / 主角 / 人物 / 任务`) are NEVER misclassified and collapsed before recursing into them!
  if (depth >= 1 && isEntityDictionary(obj)) {
    const out: Record<string, unknown> = {};
    const mentioned: Array<[string, unknown]> = [];
    const unmentioned: Array<[string, unknown]> = [];
    for (const pair of Object.entries(obj)) {
      const kLow = pair[0].toLowerCase();
      if (kLow.length >= 2 && recentLower && recentLower.includes(kLow)) {
        mentioned.push(pair);
      } else {
        unmentioned.push(pair);
      }
    }
    for (const [k, v] of mentioned) {
      out[k] = compactMvuTree(v, recentLower, depth + 1, aggressive);
    }
    const maxCollapsed = aggressive ? 6 : 16;
    for (const [k, v] of unmentioned.slice(0, maxCollapsed)) {
      out[k] = isPlainObject(v)
        ? compactFallbackObject(v, recentLower, aggressive ? 2 : 4, aggressive ? 36 : 60, aggressive ? 2 : 4)
        : compactMvuTree(v, recentLower, depth + 1, true);
    }
    if (unmentioned.length > maxCollapsed) {
      out["…其余未出场"] = `${unmentioned.length - maxCollapsed}项`;
    }
    return out;
  }

  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    out[k] = compactMvuTree(v, recentLower, depth + 1, aggressive);
  }
  return out;
}

function packObjectWithinBudget(
  obj: Record<string, unknown>,
  maxChars: number,
  recentLower: string,
  wrapKey?: string
): string {
  const serialize = (data: Record<string, unknown>) =>
    JSON.stringify(wrapKey ? { [wrapKey]: data } : data);

  // Order keys: top-level primitives first, then small/mentioned objects, then large dictionaries
  const entries = Object.entries(obj).sort(([ka, va], [kb, vb]) => {
    const score = (k: string, v: unknown) => {
      if (!isPlainObject(v) && !Array.isArray(v)) return 0;
      const mentioned = k.length >= 2 && recentLower && recentLower.includes(k.toLowerCase());
      if (isPlainObject(v) && !isEntityDictionary(v)) return mentioned ? 1 : 2;
      return mentioned ? 3 : 4;
    };
    return score(ka, va) - score(kb, vb);
  });

  const packed: Record<string, unknown> = {};
  const packedOrder: Array<{ key: string; cost: number }> = [];
  // Exact serialized overhead of `{}` or `{"<wrapKey>":{}}`
  const baseOverhead = wrapKey ? JSON.stringify(wrapKey).length + 5 : 2;
  let currentLen = baseOverhead;
  let omitted = 0;

  const tryAddEntry = (k: string, val: unknown): boolean => {
    const valStr = JSON.stringify(val);
    if (valStr === undefined) return true;
    const keyPartLen = JSON.stringify(k).length + 1;
    const commaLen = packedOrder.length > 0 ? 1 : 0;
    const delta = commaLen + keyPartLen + valStr.length;
    if (currentLen + delta <= maxChars) {
      packed[k] = val;
      packedOrder.push({ key: k, cost: keyPartLen + valStr.length });
      currentLen += delta;
      return true;
    }
    return false;
  };

  for (const [k, v] of entries) {
    if (tryAddEntry(k, v)) continue;
    // Try nested-aware compaction (preserves prose-mentioned sub-entities inside dictionaries like `人物`/`任务`)
    if (isPlainObject(v)) {
      if (tryAddEntry(k, compactFallbackObject(v, recentLower, 3, 40, 4))) continue;
      if (tryAddEntry(k, compactFallbackObject(v, recentLower, 2, 28, 2))) continue;
    }
    omitted += 1;
  }
  if (omitted > 0) {
    const omittedKeyLen = JSON.stringify("…省略字段").length + 1;
    let totalOmitted = omitted;
    while (true) {
      const omitValLen = String(totalOmitted).length;
      const commaLen = packedOrder.length > 0 ? 1 : 0;
      if (currentLen + commaLen + omittedKeyLen + omitValLen <= maxChars) {
        packed["…省略字段"] = totalOmitted;
        break;
      }
      const popped = packedOrder.pop();
      if (!popped) break;
      delete packed[popped.key];
      currentLen -= popped.cost + (packedOrder.length > 0 ? 1 : 0);
      totalOmitted += 1;
    }
  }
  const finalStr = serialize(packed);
  return finalStr.length <= maxChars ? finalStr : "";
}

/**
 * Structure-aware MVU snapshot serializer:
 * - Fast-path returns full sanitized JSON unchanged when within `maxChars`.
 * - When over budget, preserves top-level scalars/stage/route objects & recent-prose-mentioned entities,
 *   collapsing unmentioned large dictionaries so the output is ALWAYS valid, complete JSON (never mid-sliced).
 */
export function formatMvuSnapshot(
  mvuVariables: unknown,
  maxChars = 4_000,
  recentScanText = ""
): string {
  const cleaned = sanitizeMvuVariables(mvuVariables);
  if (!cleaned) return "";
  try {
    const raw = JSON.stringify(cleaned);
    if (!raw || raw === "{}" || raw === "[]") return "";
    if (raw.length <= maxChars) return raw;

    const recentLower = String(recentScanText || "").toLowerCase();
    const isStatWrapped =
      Object.keys(cleaned).length === 1 && isPlainObject(cleaned.stat_data);
    const rootObj = (isStatWrapped ? cleaned.stat_data : cleaned) as Record<string, unknown>;
    const wrapKey = isStatWrapped ? "stat_data" : undefined;

    // Pass 1: Moderate structure-aware compaction (keep mentioned entities intact, collapse unmentioned)
    const pass1 = compactMvuTree(rootObj, recentLower, 0, false) as Record<string, unknown>;
    const s1 = JSON.stringify(wrapKey ? { [wrapKey]: pass1 } : pass1);
    if (s1.length <= maxChars) return s1;

    // Pass 2: Aggressive compaction
    const pass2 = compactMvuTree(rootObj, recentLower, 0, true) as Record<string, unknown>;
    const s2 = JSON.stringify(wrapKey ? { [wrapKey]: pass2 } : pass2);
    if (s2.length <= maxChars) return s2;

    // Pass 3: Greedy top-level packing guaranteeing valid complete JSON within maxChars
    return packObjectWithinBudget(pass2, maxChars, recentLower, wrapKey);
  } catch {
    return "";
  }
}

/**
 * Extracts historical <summary> blocks from ALL floors earlier than `recentStartIdx`
 * so deep chats (e.g. F20, F80, F200) never lose early-story memory.
 * If the chronicle exceeds maxChars, keeps the F0/earliest anchor + the most recent summaries.
 */
export function extractHistoricalSummaries(
  chat: RawChatMessage[],
  recentStartIdx: number,
  maxChars: number,
  proseOpts: ProseExtractOptions = {},
  fallbackFromFloor = Number.POSITIVE_INFINITY
): Array<{ floor: number; summary: string }> {
  if (recentStartIdx <= 0 || maxChars <= 0) return [];
  const all: Array<{ floor: number; summary: string }> = [];
  for (let i = 0; i < recentStartIdx; i++) {
    const m = chat[i];
    if (!m || m.is_system) continue;
    const raw = String(m.mes || "");
    if (!m.is_user) {
      const summary = extractSummaryFromMessage(raw);
      if (summary) {
        all.push({ floor: i, summary });
      } else if (i === 0 || i >= fallbackFromFloor) {
        // Preserve opening card anchor and any dynamically demoted recent floor lacking <summary>
        const prose = extractGameProse(raw, proseOpts);
        if (prose) {
          all.push({ floor: i, summary: buildProseFallbackExcerpt(prose, i === 0 ? 420 : 480) });
        }
      }
    }
  }
  if (all.length === 0) return [];

  const totalLen = all.reduce((acc, item) => acc + item.summary.length + 12, 0);
  if (totalLen <= maxChars) return all;

  // Keep earliest anchor + newest summaries that fit within budget
  const anchor = all[0];
  let budget = maxChars - (anchor.summary.length + 12);
  const tailKept: Array<{ floor: number; summary: string }> = [];
  for (let i = all.length - 1; i >= 1; i--) {
    const cost = all[i].summary.length + 12;
    if (budget - cost < 0) break;
    tailKept.unshift(all[i]);
    budget -= cost;
  }
  return [anchor, ...tailKept];
}

export function harvestContext(input: HarvestInput): HarvestedContext {
  const chat = Array.isArray(input.chat) ? input.chat : [];
  const totalFloors = chat.length;
  const lastFloor = totalFloors - 1;
  const lastMsg = lastFloor >= 0 ? chat[lastFloor] : null;
  const lastIsUser = Boolean(lastMsg && lastMsg.is_user);

  const budgets = computeHarvestBudgets(input.contextTokenBudget ?? 100_000);

  const charName = String(input.charName || "UnknownChar").trim();
  const userName = String(input.userName || "Player").trim();
  const chatId = String(input.chatId || "default_chat").trim();
  const charHash = hashSimple(charName);
  const explicitBinding = typeof input.chatBindingKey === "string" ? input.chatBindingKey.trim() : "";
  const chatBindingKey = explicitBinding || `${chatId}::${charHash}`;

  const proseOpts: ProseExtractOptions = {
    proseTags: input.customProseTags,
    stripTags: input.customStripTags,
  };
  let latestUserText = "";
  for (let i = lastFloor; i >= 0; i--) {
    if (chat[i]?.is_user) {
      latestUserText = stripNoiseTagsFromUserText(String(chat[i].mes || ""), proseOpts.stripTags);
      break;
    }
  }

  const limit = Math.max(4, input.recentTurnLimit || budgets.recentTurnLimit);
  const startIdx = Math.max(0, totalFloors - limit);

  const candidateRecentTurns: HarvestedTurn[] = [];
  for (let i = startIdx; i < totalFloors; i++) {
    const m = chat[i];
    if (!m || m.is_system) continue;
    const raw = String(m.mes || "");
    const role: "user" | "assistant" = m.is_user ? "user" : "assistant";
    const summary = role === "assistant" ? extractSummaryFromMessage(raw) : "";
    const prose =
      role === "assistant"
        ? extractGameProse(raw, proseOpts)
        : stripNoiseTagsFromUserText(raw, proseOpts.stripTags);
    const excerpt =
      role === "assistant"
        ? buildProseFallbackExcerpt(prose, budgets.assistantProseChars)
        : buildUserTextExcerpt(prose, budgets.userProseChars);
    const wasTruncated =
      role === "assistant"
        ? prose.trim().length > budgets.assistantProseChars
        : prose.trim().length > budgets.userProseChars;
    const cleanProseLength = normalizeProseForTimelineGuard(prose).length;

    candidateRecentTurns.push({
      floor: i,
      role,
      summary,
      proseExcerpt: excerpt,
      rawLength: raw.length,
      cleanProseLength,
      swipeId: typeof m.swipe_id === "number" ? m.swipe_id : 0,
      ...(wasTruncated ? { wasTruncated: true } : {}),
    });
  }

  // Harvest bio & MVU first so unused static budget can flow to Worldbook and Recent Prose
  const cleanDesc = stripSillyTavernComments(String(input.charDescription || ""));
  const cleanPers = stripSillyTavernComments(String(input.charPersonality || ""));
  const cleanScen = stripSillyTavernComments(String(input.charScenario || ""));
  const bioParts = [
    cleanDesc ? `【角色设定】\n${cleanDesc}` : "",
    cleanPers ? `【性格基调】\n${cleanPers}` : "",
    cleanScen ? `【开局情境】\n${cleanScen}` : "",
  ].filter(Boolean);
  const charCardBio = bioParts.join("\n\n").slice(0, budgets.charBioChars);

  const externalMemorySources = Array.isArray(input.externalMemorySources)
    ? input.externalMemorySources.filter(Boolean)
    : [];
  const externalMemoryChronicle = String(input.externalMemoryChronicle || "").trim();
  const externalMemoryLedger = String(input.externalMemoryLedger || "").trim();
  const externalMemoryReplacesSummaries = Boolean(
    input.externalMemoryReplacesSummaries && externalMemoryChronicle
  );
  const externalMemoryBeforeFloor = externalMemoryChronicle
    ? typeof input.externalMemoryBeforeFloor === "number"
      ? input.externalMemoryBeforeFloor
      : startIdx
    : undefined;

  // When an external multi-layer chronicle (e.g. ST-BaiBai-Book) reliably covers earlier floors,
  // skip duplicating raw per-floor `<summary>` lines to save Brain tokens and avoid double-feeding.
  let historicalSummaries = externalMemoryReplacesSummaries
    ? []
    : extractHistoricalSummaries(
        chat,
        startIdx,
        budgets.historicalSummariesChars,
        proseOpts
      );

  // Scan ALL candidate recent turns + historical summaries so worldbook triggers & MVU entity selection stay accurate
  const scanParts = [
    ...historicalSummaries.slice(-12).map((h) => h.summary),
    ...candidateRecentTurns.map((t) => `${t.summary}\n${t.proseExcerpt}`),
  ];
  const recentScanText = scanParts.join("\n");
  const mvuSnapshot = formatMvuSnapshot(input.mvuVariables, budgets.mvuChars, recentScanText);

  // Dynamic Bidirectional Budget Spillover:
  // When story prose & external memory occupy less of the window (e.g. early turns / lore-heavy cards),
  // let the worldbook borrow idle budget up to a 75% total ceiling (including catalog) while still
  // protecting actual recent story + chronicle (capped at a 30% protected floor during long chats).
  const promptOverheadChars = Math.min(6_000, Math.round(budgets.totalChars * 0.08));
  const backstageVaultChars =
    typeof input.backstageVaultChars === "number"
      ? Math.max(0, Math.round(input.backstageVaultChars))
      : String(input.backstageVaultText || "").length;
  const measureTurnChars = (t: HarvestedTurn) => t.proseExcerpt.length + t.summary.length + 24;
  const rawRecentTotalChars = candidateRecentTurns.reduce((acc, t) => acc + measureTurnChars(t), 0);
  const earlyHistoryChars = historicalSummaries.reduce((acc, h) => acc + h.summary.length + 14, 0);
  const storyProtectedChars = Math.min(
    rawRecentTotalChars + earlyHistoryChars,
    Math.max(3_000, Math.round(budgets.totalChars * 0.3))
  );
  const nonWorldbookReservedChars =
    promptOverheadChars +
    backstageVaultChars +
    charCardBio.length +
    mvuSnapshot.length +
    externalMemoryChronicle.length +
    externalMemoryLedger.length +
    storyProtectedChars;
  const wbCatalogBudget = Math.max(3_000, Math.round(budgets.totalChars * 0.06));
  const worldbookHardCapChars = Math.max(
    budgets.worldbookChars,
    Math.round(budgets.totalChars * 0.75) - wbCatalogBudget
  );
  const effectiveWorldbookBudget =
    input.maxWorldbookChars ||
    Math.max(
      budgets.worldbookChars,
      Math.min(
        worldbookHardCapChars,
        budgets.totalChars - nonWorldbookReservedChars - wbCatalogBudget
      )
    );
  const charBioWorldbookScanText = [cleanDesc, cleanScen].filter(Boolean).join("\n");
  const wb = selectActiveWorldbookLore(
    input.worldbookEntries || [],
    recentScanText,
    effectiveWorldbookBudget,
    200,
    wbCatalogBudget,
    {
      queryText: input.extraWorldbookScanText,
      charBioText: charBioWorldbookScanText,
      backstageVaultText: input.backstageVaultText,
    }
  );

  // Dynamic Recent-Prose Pool with Idle-Budget Spillover:
  // Preserves full 20,000-char ceiling per recent turn; if total context would exceed the user's
  // budget tier, unconditionally guarantees at least the newest 2 assistant turns (plus paired user turns)
  // and gracefully demotes older floors in the recent window back into historicalSummaries.
  const usedStaticChars =
    promptOverheadChars +
    backstageVaultChars +
    charCardBio.length +
    wb.text.length +
    (wb.catalogText ? wb.catalogText.length : 0) +
    mvuSnapshot.length +
    externalMemoryChronicle.length +
    externalMemoryLedger.length;
  const remainingForStory = Math.max(0, budgets.totalChars - usedStaticChars);

  let recentTurns: HarvestedTurn[] = candidateRecentTurns;
  let storyDemotedFloors = 0;
  if (candidateRecentTurns.length > 0 && rawRecentTotalChars + earlyHistoryChars > remainingForStory) {
    const chronicleReserve = Math.min(
      earlyHistoryChars,
      Math.min(budgets.historicalSummariesChars, Math.max(3_000, Math.round(remainingForStory * 0.22)))
    );
    const recentProseBudget = Math.max(0, remainingForStory - chronicleReserve);

    const keptRev: HarvestedTurn[] = [];
    let usedRecent = 0;
    let keptAssistantCount = 0;

    for (let i = candidateRecentTurns.length - 1; i >= 0; i--) {
      const t = candidateRecentTurns[i];
      const cost = measureTurnChars(t);
      // Unconditionally preserve the latest 2 assistant turns (and interleaved user messages)
      const mustKeep = keptAssistantCount < 2;
      if (mustKeep || usedRecent + cost <= recentProseBudget) {
        keptRev.push(t);
        usedRecent += cost;
        if (t.role === "assistant") keptAssistantCount += 1;
      } else {
        break;
      }
    }
    keptRev.reverse();
    if (keptRev.length > 0 && keptRev.length < candidateRecentTurns.length) {
      storyDemotedFloors = candidateRecentTurns.length - keptRev.length;
      recentTurns = keptRev;
      const newRecentStartFloor = recentTurns[0].floor;
      const historyBudgetAfterProse = Math.min(
        budgets.historicalSummariesChars,
        Math.max(3_000, remainingForStory - usedRecent)
      );
      const demoted = extractHistoricalSummaries(
        chat,
        newRecentStartFloor,
        historyBudgetAfterProse,
        proseOpts,
        startIdx
      );
      historicalSummaries = externalMemoryReplacesSummaries
        ? demoted.filter((h) => h.floor >= startIdx)
        : demoted;
    } else if (earlyHistoryChars > Math.max(3_000, remainingForStory - rawRecentTotalChars)) {
      // Recent turns already fit, only trim historical chronicle to stay inside total budget
      const historyBudgetAfterProse = Math.min(
        budgets.historicalSummariesChars,
        Math.max(3_000, remainingForStory - rawRecentTotalChars)
      );
      historicalSummaries = extractHistoricalSummaries(
        chat,
        startIdx,
        historyBudgetAfterProse,
        proseOpts
      );
    }
  }

  let latestAssistantTurn: HarvestedTurn | null = null;
  for (let i = recentTurns.length - 1; i >= 0; i--) {
    if (recentTurns[i].role === "assistant") {
      latestAssistantTurn = recentTurns[i];
      break;
    }
  }

  // Count actual generated assistant turns (skip F0 greeting card at index 0!)
  let assistantTurnCount = 0;
  for (let i = 1; i < chat.length; i++) {
    const m = chat[i];
    if (m && !m.is_system && !m.is_user && String(m.mes || "").trim()) {
      assistantTurnCount += 1;
    }
  }
  const isBlankOrMinimalCard = !charCardBio.trim() && wb.text.trim().length < 180;
  const keptStoryChars =
    recentTurns.reduce((acc, t) => acc + measureTurnChars(t), 0) +
    historicalSummaries.reduce((acc, h) => acc + h.summary.length + 14, 0);
  const memorySourcesCombined = [
    ...externalMemorySources,
    ...(mvuSnapshot ? ["MVU"] : []),
  ];
  const detectedTags = input.skipTagDetection
    ? []
    : detectChatXmlTags(chat, {
        customProseTags: input.customProseTags,
        maxMessages: Math.max(16, limit),
      });
  const truncatedFloors = recentTurns
    .filter((t) => t.role === "assistant" && t.wasTruncated)
    .map((t) => t.floor);
  const tokenSnapshot: ContextTokenSnapshot = {
    chatBindingKey,
    budgetTokens: Math.max(4_000, Math.min(1_000_000, Math.round(input.contextTokenBudget ?? 100_000))),
    measuredAtFloor: lastFloor,
    measuredAt: Date.now(),
    worldbookChars: wb.text.length + (wb.catalogText ? wb.catalogText.length : 0),
    worldbookActiveCount: wb.keys.length,
    worldbookCatalogCount: wb.catalogCount,
    worldbookOverflowCount: wb.overflowCount,
    storyChars: keptStoryChars,
    recentTurnsCount: recentTurns.length,
    storyDemotedFloors,
    memoryChars:
      externalMemoryChronicle.length + externalMemoryLedger.length + mvuSnapshot.length,
    memorySources: memorySourcesCombined,
    charCardChars: charCardBio.length,
    frameworkChars: Math.min(4_500, promptOverheadChars) + backstageVaultChars,
    detectedTags,
    truncatedTurnCount: truncatedFloors.length,
    truncatedFloors,
  };

  return {
    chatId,
    charName,
    charHash,
    userName,
    chatBindingKey,
    totalFloors,
    lastFloor,
    lastIsUser,
    latestUserText,
    hasExplicitDirectorNote: detectExplicitDirectorNote(latestUserText),
    isBypassMode: Boolean(input.isChatMode || input.isOffStageMode),
    charCardBio,
    activeWorldbookLore: wb.text,
    staticWorldbookLore: wb.staticText,
    dynamicWorldbookLore: wb.dynamicText,
    activeWorldbookKeys: wb.keys,
    worldbookCatalogText: wb.catalogText,
    worldbookCatalogCount: wb.catalogCount,
    controllerActiveTitles: Array.isArray(input.controllerActiveTitles) ? input.controllerActiveTitles : [],
    controllerRenderSig: String(input.controllerRenderSig || ""),
    controllerRenderSkeleton: String(input.controllerRenderSkeleton || ""),
    externalMemorySources,
    externalMemoryChronicle,
    externalMemoryLedger,
    externalMemoryReplacesSummaries,
    externalMemoryBeforeFloor,
    rawWorldbookEntries: Array.isArray(input.worldbookEntries) ? input.worldbookEntries : [],
    recentScanText,
    charBioWorldbookScanText,
    budgets,
    tokenSnapshot,
    detectedTags,
    mvuSnapshot,
    mvuSourceFloor: typeof input.mvuSourceFloor === "number" ? input.mvuSourceFloor : null,
    historicalSummaries,
    recentTurns,
    latestAssistantTurn,
    assistantTurnCount,
    isBlankOrMinimalCard,
  };
}

export type ContextMeterSegmentKey = "worldbook" | "story" | "memory" | "charCard" | "framework";

export interface ContextMeterSegment {
  key: ContextMeterSegmentKey;
  label: string;
  tokens: number;
  shareOfBudgetPct: number;
  detail: string;
}

export interface ContextMeterBreakdown {
  budgetTokens: number;
  snapshotBudgetTokens: number;
  usedTokens: number;
  usagePct: number;
  status: "empty" | "comfortable" | "tight" | "overflow";
  advisoryText: string | null;
  suggestedBudget: number | null;
  measuredAtFloor: number;
  segments: ContextMeterSegment[];
}

export function formatCompactTokenCount(tokens: number): string {
  const safe = Math.max(0, Math.round(tokens));
  if (safe >= 100_000) return `${(safe / 1_000).toFixed(0)}K`;
  if (safe >= 1_000) {
    const k = (safe / 1_000).toFixed(1);
    return `${k.endsWith(".0") ? k.slice(0, -2) : k}K`;
  }
  return `${safe}`;
}

export function buildContextTokenBreakdown(
  snapshot: ContextTokenSnapshot | null,
  liveBudgetTokens: number
): ContextMeterBreakdown {
  const budgetTokens = Math.max(4_000, Math.min(1_000_000, Math.round(liveBudgetTokens || 100_000)));
  if (!snapshot) {
    return {
      budgetTokens,
      snapshotBudgetTokens: budgetTokens,
      usedTokens: 0,
      usagePct: 0,
      status: "empty",
      advisoryText: null,
      suggestedBudget: null,
      measuredAtFloor: 0,
      segments: [],
    };
  }

  const toTok = (chars: number) => (chars > 0 ? Math.max(1, Math.round(chars / 1.45)) : 0);
  const wbTokens = toTok(snapshot.worldbookChars);
  const storyTokens = toTok(snapshot.storyChars);
  const memTokens = toTok(snapshot.memoryChars);
  const charTokens = toTok(snapshot.charCardChars);
  const fwTokens = toTok(snapshot.frameworkChars);
  const usedTokens = wbTokens + storyTokens + memTokens + charTokens + fwTokens;
  const usagePct = Math.min(100, Math.round((usedTokens / budgetTokens) * 100));

  const rawSegments: ContextMeterSegment[] = [
    {
      key: "worldbook",
      label: "世界书",
      tokens: wbTokens,
      shareOfBudgetPct: (wbTokens / budgetTokens) * 100,
      detail:
        snapshot.worldbookOverflowCount > 0
          ? `展开 ${snapshot.worldbookActiveCount} 条全文，${snapshot.worldbookOverflowCount} 条因上限退回目录`
          : `展开 ${snapshot.worldbookActiveCount} 条全文，目录 ${snapshot.worldbookCatalogCount} 条`,
    },
    {
      key: "story",
      label: "正文与编年史",
      tokens: storyTokens,
      shareOfBudgetPct: (storyTokens / budgetTokens) * 100,
      detail:
        snapshot.storyDemotedFloors > 0
          ? `保留近 ${snapshot.recentTurnsCount} 轮原文，${snapshot.storyDemotedFloors} 层更早楼层已自动折叠为摘要`
          : `完整保留近 ${snapshot.recentTurnsCount} 轮原文与早年编年史`,
    },
    {
      key: "memory",
      label: "外部记忆与变量",
      tokens: memTokens,
      shareOfBudgetPct: (memTokens / budgetTokens) * 100,
      detail:
        snapshot.memorySources.length > 0
          ? `已接入 ${snapshot.memorySources.join(" · ")}`
          : "未检测到外部记忆或状态变量",
    },
    {
      key: "charCard",
      label: "角色卡设定",
      tokens: charTokens,
      shareOfBudgetPct: (charTokens / budgetTokens) * 100,
      detail: "包含角色描述、性格与开局情境",
    },
    {
      key: "framework",
      label: "导演框架",
      tokens: fwTokens,
      shareOfBudgetPct: (fwTokens / budgetTokens) * 100,
      detail: "总编剧推演指令、后台底牌与愿望钉板",
    },
  ];
  const segments = rawSegments.filter((s) => s.tokens > 0);

  const hasOverflow =
    snapshot.worldbookOverflowCount > 0 || snapshot.storyDemotedFloors > 0 || usedTokens > budgetTokens;
  let status: ContextMeterBreakdown["status"] = "comfortable";
  let advisoryText: string | null = null;
  let suggestedBudget: number | null = null;

  if (hasOverflow) {
    status = "overflow";
    const parts: string[] = [];
    if (snapshot.worldbookOverflowCount > 0) {
      parts.push(`世界书有 ${snapshot.worldbookOverflowCount} 条因上限退回目录`);
    }
    if (snapshot.storyDemotedFloors > 0) {
      parts.push(`${snapshot.storyDemotedFloors} 层较早正文已自动退回摘要`);
    }
    if (parts.length === 0) {
      parts.push("当前上下文已超出所选预算上限");
    }
    suggestedBudget = budgetTokens < 100_000 ? 100_000 : budgetTokens < 200_000 ? 200_000 : null;
    const suggestLabel = suggestedBudget ? formatCompactTokenCount(suggestedBudget) : "更高预算";
    advisoryText = `${parts.join("，")}；若希望总编剧看全，建议调高至 ${suggestLabel}。`;
  } else if (usagePct >= 82) {
    status = "tight";
    advisoryText = `当前预算已占用 ${usagePct}%，继续长篇推进时更早楼层会自动退回摘要防爆窗。`;
  }

  return {
    budgetTokens,
    snapshotBudgetTokens: snapshot.budgetTokens,
    usedTokens,
    usagePct,
    status,
    advisoryText,
    suggestedBudget,
    measuredAtFloor: snapshot.measuredAtFloor,
    segments,
  };
}

const PURE_JSON_API_ERROR_RE =
  /^\s*\{\s*"(?:error|detail|message|status|code|type)"\s*:[\s\S]{0,2200}\}\s*$/i;
const PURE_JSON_ERROR_SIGNAL_RE =
  /"error"\s*:\s*(?:\{|"(?:[^"\\]|\\.){2,}"|true)|"(?:code|status|status_code|statusCode)"\s*:\s*[45]\d{2}\b|"(?:code|status|type)"\s*:\s*"(?:error|failed|fail|RESOURCE_EXHAUSTED|PROHIBITED_CONTENT|SERVICE_UNAVAILABLE|INTERNAL_ERROR|OVERLOADED|MODEL_OVERLOADED|RATE_LIMIT_EXCEEDED|INSUFFICIENT_QUOTA|rate_limit(?:_error)?|insufficient_quota|invalid_api_key|bad_gateway|gateway_timeout|authentication_error|permission_error|invalid_request_error|api_error|not_found_error|too_many_requests|unauthorized|forbidden|internal_server_error|model_not_found|context_length_exceeded|content_filter)"|RESOURCE_EXHAUSTED|PROHIBITED_CONTENT|SERVICE_UNAVAILABLE|MODEL_OVERLOADED|RATE_LIMIT_EXCEEDED|INSUFFICIENT_QUOTA|rate_limit|insufficient_quota|invalid_api_key|bad_gateway|gateway_timeout|authentication_error|invalid_request_error/i;
const BRACKETED_API_ERROR_HEADER_RE =
  /^[\[【]\s*(?:(?:API|HTTP|Proxy|OpenAI|Gemini|GoogleGenerativeAI|Anthropic|Claude|DeepSeek|SillyTavern|Server|Network|Upstream|Gateway|Completion|Generate)\s*(?:Error|Exception|Warning|Failed|Timeout|Busy|Overloaded|错误|报错|失败|异常|超时)|(?:接口|代理|网络|请求|生成|模型|上游|服务器)\s*(?:错误|报错|失败|异常|超时))\s*[\]】](?:[\s:：\n]|$)/i;
const BRACKETED_API_ERROR_BODY_CLUE_RE =
  /(?:请求地址|自定义接口地址|接口地址|安全连接|证书校验|系统时间|代理拦截|代理错误|代理设置|网络环境|检查网络|网络连接|网络不稳定|连接可能不稳定|响应读取|读取中断|连接中断|提前断开|断开了连接|目标服务|VPN|请稍后重试|然后重试|状态码|错误代码|连接超时|请求超时|响应超时|连接被拒绝|无法连接|密钥无效|余额不足|额度不足|配额不足|触发频率限制|频率限制|模型不可用|模型过载|服务器繁忙|服务暂不可用|返回为空|安全策略|https?:\/\/|HTTP\s*[45]\d{2}|\b(?:429|500|502|503|504)\b|Error|Exception|Failed|Timeout|ECONN|ETIMEDOUT|RESOURCE_EXHAUSTED|PROHIBITED_CONTENT|SERVICE_UNAVAILABLE)/i;
const API_ERROR_START_RE =
  /^(?:[\[【]?(?:API|HTTP|Proxy|OpenAI|Gemini|GoogleGenerativeAI|Anthropic|Claude|DeepSeek|SillyTavern|Server|Network|Upstream|Gateway|Completion|Generate)\s*(?:Error|Exception|Warning|Failed|Timeout|Busy|Overloaded|错误|报错|失败|异常|超时)[\]】]?[\s:：-]|Error\s*[:：]\s*(?:HTTP\s*)?[45]\d{2}|Error\s*[:：]\s*(?:Request failed|Failed to fetch|NetworkError|ECONN|ETIMEDOUT|socket hang up|No response|Empty response|Could not extract|PROHIBITED_CONTENT|SAFETY|RECITATION|RESOURCE_EXHAUSTED|Rate limit|Quota|Service Unavailable|Internal Server Error|Bad Gateway|Gateway Timeout|Model overloaded)|HTTP\s*[45]\d{2}\b|(?:429|500|502|503|504)\s+(?:Too Many Requests|Internal Server Error|Bad Gateway|Service Unavailable|Gateway Timeout)|[\[【]?(?:请求失败|接口异常|接口报错|接口错误|生成失败|模型响应失败|模型返回空|上游错误|代理错误|网络错误|安全连接失败|触发频率限制|配额不足|服务器繁忙|服务暂不可用|内容被安全策略拦截|无法提取文本|API\s*错误|API\s*请求失败)[\]】]?[：:（(\s\n])/i;
const BARE_API_ERROR_TOKEN_RE =
  /(?:RESOURCE_EXHAUSTED|PROHIBITED_CONTENT|IMAGE_SAFETY|RECITATION|SERVICE_UNAVAILABLE|INTERNAL_ERROR|MODEL_OVERLOADED|RATE_LIMIT_EXCEEDED|INSUFFICIENT_QUOTA|ECONNRESET|ETIMEDOUT|ECONNREFUSED|Could not extract text|Empty response from|No candidates returned|Failed to fetch|NetworkError when attempting to fetch|503\s+Service\s+Unavailable|429\s+Too\s+Many\s+Requests|502\s+Bad\s+Gateway|504\s+Gateway\s+Timeout|500\s+Internal\s+Server\s+Error)/i;

const TECH_ERROR_META_LINE_RE =
  /^\s*(?:https?:\/\/\S+|at\s+\S+\s*\([^)]+\)|(?:请求地址|自定义接口地址|接口地址|错误代码|状态码|status|code|error|detail|message|url|endpoint|request[\s_-]?id|trace[\s_-]?id)\s*[:：]\s*\S+)/i;

const TERMINAL_ERROR_FOOTER_RE =
  /^\s*(?:请求地址|自定义接口地址|接口地址|url|endpoint|request[\s_-]?id|trace[\s_-]?id)\s*[:：]\s*\S+|^\s*https?:\/\/\S+\s*$/i;

function isTechnicalErrorLine(line: string): boolean {
  const trimmed = String(line || "").trim();
  if (!trimmed) return false;
  // Story dialogue quotes are never part of a technical API error template
  if (/[「」『』“”]/.test(trimmed)) return false;
  return (
    BRACKETED_API_ERROR_HEADER_RE.test(trimmed) ||
    BRACKETED_API_ERROR_BODY_CLUE_RE.test(trimmed) ||
    BARE_API_ERROR_TOKEN_RE.test(trimmed) ||
    TECH_ERROR_META_LINE_RE.test(trimmed)
  );
}

/**
 * Structurally splits a message starting with a bracketed API error header (e.g. `[API 错误]`,
 * `【API 错误】`, `[Proxy Error]`) into its leading technical error block vs. any trailing
 * non-error narrative prose (such as same-floor Continue output—whether separated by a blank
 * line or a single newline, short Chinese, or English).
 *
 * Avoids brittle CJK character-count thresholds for standard error templates so newly seen
 * proxy error wordings (e.g. "响应读取中断：网络连接可能不稳定，或目标服务提前断开了连接。")
 * are reliably recognized as pure errors when no story prose follows.
 */
function splitLeadingBracketedApiError(text: string): {
  isBracketedError: boolean;
  hasErrorClue: boolean;
  trailingProse: string;
} {
  const src = String(text || "").replace(/\r\n/g, "\n").trim();
  if (!src || !BRACKETED_API_ERROR_HEADER_RE.test(src)) {
    return { isBracketedError: false, hasErrorClue: false, trailingProse: src };
  }

  const lines = src.split("\n");
  let hasErrorClue =
    BRACKETED_API_ERROR_BODY_CLUE_RE.test(lines[0]) ||
    BARE_API_ERROR_TOKEN_RE.test(lines[0]) ||
    TECH_ERROR_META_LINE_RE.test(lines[0]);

  let sawTerminalFooter = TERMINAL_ERROR_FOOTER_RE.test(lines[0].trim());
  let idx = 1;
  while (idx < lines.length) {
    const trimmed = lines[idx].trim();
    if (!trimmed) {
      // Peek ahead to next non-empty line: only consume blank separator if more tech error lines follow
      let nextNonEmpty = idx + 1;
      while (nextNonEmpty < lines.length && !lines[nextNonEmpty].trim()) {
        nextNonEmpty += 1;
      }
      if (nextNonEmpty < lines.length) {
        const peek = lines[nextNonEmpty].trim();
        const isStrictContinuation = sawTerminalFooter
          ? BRACKETED_API_ERROR_HEADER_RE.test(peek) ||
            TECH_ERROR_META_LINE_RE.test(peek) ||
            BARE_API_ERROR_TOKEN_RE.test(peek)
          : isTechnicalErrorLine(peek);
        if (isStrictContinuation) {
          idx += 1;
          continue;
        }
      }
      // Blank line terminates the technical error block (either end-of-message or trailing prose follows)
      idx = nextNonEmpty;
      break;
    }
    if (isTechnicalErrorLine(trimmed)) {
      hasErrorClue = true;
      if (TERMINAL_ERROR_FOOTER_RE.test(trimmed)) sawTerminalFooter = true;
      idx += 1;
      continue;
    }
    break;
  }

  const trailingProse = lines.slice(idx).join("\n").trim();
  return {
    isBracketedError: true,
    hasErrorClue,
    trailingProse,
  };
}

function countNonErrorCjk(text: string): number {
  const strippedErrZh = String(text || "")
    .replace(
      /(?:请求失败|接口异常|接口报错|接口错误|生成失败|模型响应失败|模型返回空|上游错误|代理错误|网络错误|安全连接失败|响应读取中断|证书校验|系统时间|代理拦截|网络环境|可能异常|可能不稳定|目标服务|提前断开了连接|自定义接口地址|请求地址|触发频率限制|配额不足|余额不足|额度不足|密钥无效|服务器繁忙|服务暂不可用|模型不可用|模型过载|内容被安全策略拦截|无法提取文本|请检查网络连接|请检查网络|网络连接失败|连接超时|连接被拒绝|无法连接|请稍后重试|然后重试|超时|错误代码|状态码|返回为空|未知错误|或|、|，|。|：|:)/g,
      ""
    )
    .replace(/https?:\/\/\S+/gi, "");
  return (strippedErrZh.match(/[\u4e00-\u9fff]/g) || []).length;
}

/**
 * Strips a leading bracketed technical API error template (e.g. `[API 错误]\n安全连接失败……`)
 * ONLY when real narrative prose follows (whether after a blank line or single newline, short
 * Chinese, or English). Pure API error messages with no following story prose are returned
 * untouched so `isPureApiErrorPlaceholder` still blocks them completely.
 */
function stripLeadingApiErrorPrefix(text: string): string {
  const src = String(text || "").trim();
  const split = splitLeadingBracketedApiError(src);
  if (split.isBracketedError && split.hasErrorClue && split.trailingProse) {
    return split.trailingProse;
  }
  return src;
}

/**
 * Detects pure API/proxy error placeholder messages (e.g. HTTP 429/500/502/503/504, JSON error
 * payloads, empty/shell-only replies, or SillyTavern/Chinese proxy `[API 错误]` failure dumps)
 * so NDE does not waste Sync/Brain calls or advance `lastSyncedFloor` on broken error turns.
 *
 * Strictly guarded against false positives on normal RP prose (even modern/tech stories mentioning
 * "报错" or "503"), non-error JSON objects (e.g. `{"status":"健康","name":"小明"}`), and mixed
 * Continue messages where real narrative prose (Chinese, short sentence, or English) was appended
 * after an `[API 错误]` header.
 */
export function isPureApiErrorPlaceholder(rawMes: string, cleanedProse?: string): boolean {
  const raw = String(rawMes || "").trim();
  const clean = String(cleanedProse ?? raw).trim();
  if (!raw || !clean) return true;

  // 1. Pure JSON API error object dump (tightened to avoid matching RPG status JSON like {"status":"健康"})
  if (
    clean.length <= 2400 &&
    PURE_JSON_API_ERROR_RE.test(clean) &&
    PURE_JSON_ERROR_SIGNAL_RE.test(clean)
  ) {
    return true;
  }

  // 2. Explicit bracketed technical error header (e.g. "[API 错误]\n响应读取中断：...\n请求地址: ...")
  // Structurally separates technical error lines from any trailing narrative prose without
  // relying on fragile CJK character-count thresholds.
  const bracketSplit = splitLeadingBracketedApiError(clean);
  if (bracketSplit.isBracketedError && bracketSplit.hasErrorClue) {
    return bracketSplit.trailingProse.length === 0;
  }

  // Real narrative paragraphs are never pure API error placeholders
  if (clean.length > 900) return false;
  // Dialogue quotes are a strong story-prose indicator
  if (/[「」『』“”]/.test(clean)) return false;

  const nonErrorCjkCount = countNonErrorCjk(clean);

  // 3. Explicit start-anchored API/HTTP/proxy error header with minimal non-error Chinese prose
  if (API_ERROR_START_RE.test(clean) && nonErrorCjkCount <= 28) {
    return true;
  }

  // 4. Short bare error-code / failure dump (e.g. "503 Service Unavailable", "RESOURCE_EXHAUSTED: ...")
  if (clean.length <= 240 && BARE_API_ERROR_TOKEN_RE.test(clean) && nonErrorCjkCount <= 16) {
    return true;
  }

  return false;
}

/**
 * Builds an on-demand, zero-LLM, zero-persistence preview of what NDE actually reads from recent
 * chat messages (using the exact same `extractGameProse` / `stripNoiseTagsFromUserText` pipeline
 * as `harvestContext`), along with human-readable filter reasons per turn.
 */
export function buildReadContentPreview(
  chat: RawChatMessage[],
  opts: {
    customProseTags?: string[];
    customStripTags?: string[];
    contextTokenBudget?: number;
    maxTurns?: number;
  } = {}
): ReadContentPreviewTurn[] {
  if (!Array.isArray(chat) || chat.length === 0) return [];
  const budgets = computeHarvestBudgets(opts.contextTokenBudget ?? 100_000);
  const proseOpts: ProseExtractOptions = {
    proseTags: opts.customProseTags,
    stripTags: opts.customStripTags,
  };
  const proseTagCandidates = Array.from(
    new Set([...(opts.customProseTags || []), "game"].filter((s) => /^[a-zA-Z_][\w-]{0,31}$/.test(s)))
  );
  const proseTagSet = new Set(proseTagCandidates.map((s) => s.toLowerCase()));
  const customStripSet = new Set(
    (opts.customStripTags || [])
      .map((s) => String(s || "").trim().toLowerCase())
      .filter((s) => /^[a-zA-Z_][\w-]{0,31}$/.test(s))
  );
  const maxTurns = Math.max(4, Math.min(opts.maxTurns ?? 12, budgets.recentTurnLimit));
  const MAX_RAW_PREVIEW_CHARS = 12_000;

  const out: ReadContentPreviewTurn[] = [];
  for (let i = chat.length - 1; i >= 0 && out.length < maxTurns; i--) {
    const m = chat[i];
    if (!m || m.is_system) continue;
    const raw = String(m.mes || "");
    const role: "user" | "assistant" = m.is_user ? "user" : "assistant";
    const prose =
      role === "assistant"
        ? extractGameProse(raw, proseOpts)
        : stripNoiseTagsFromUserText(raw, proseOpts.stripTags);
    const readText =
      role === "assistant"
        ? buildProseFallbackExcerpt(prose, budgets.assistantProseChars)
        : prose.slice(0, budgets.userProseChars);
    const wasTruncated =
      role === "assistant"
        ? prose.trim().length > budgets.assistantProseChars
        : prose.length > budgets.userProseChars;
    const cleanProseLength = normalizeProseForTimelineGuard(prose).length;
    const isApiErr = role === "assistant" && isPureApiErrorPlaceholder(raw, prose);

    // Inspect what filters actually fired on this specific floor
    const filteredLabels: string[] = [];
    let activeRegion = raw;
    if (role === "assistant") {
      for (const pTag of proseTagCandidates) {
        const re = new RegExp(
          `<${escapeRegexLiteral(pTag)}\\b[^>]*>([\\s\\S]*?)<\\/${escapeRegexLiteral(pTag)}>`,
          "i"
        );
        const pm = re.exec(raw);
        if (pm && pm[1] && pm[1].trim()) {
          activeRegion = pm[1];
          const outsideLen = raw.length - pm[0].length;
          if (outsideLen > 6) {
            filteredLabels.push(`已提取 <${pTag}> 正文（外部标签已忽略）`);
          }
          break;
        }
      }
    }

    // Detect stripped tags inside active region
    const strippedCot: string[] = [];
    const strippedStatus: string[] = [];
    const strippedCustom: string[] = [];
    const strippedOther: string[] = [];
    if (activeRegion.includes("<") && activeRegion.includes("</")) {
      const seenTag = new Set<string>();
      const closeRe = /<\/([a-zA-Z_][\w-]{0,31})\s*>/g;
      let cm: RegExpExecArray | null;
      while ((cm = closeRe.exec(activeRegion)) !== null) {
        const rawName = cm[1];
        const lower = rawName.toLowerCase();
        if (seenTag.has(lower) || STANDARD_HTML_IGNORE_TAGS.has(lower) || proseTagSet.has(lower)) {
          continue;
        }
        seenTag.add(lower);
        if (customStripSet.has(lower)) {
          strippedCustom.push(`<${rawName}>`);
          continue;
        }
        if (role === "assistant") {
          const reason = classifyAutoNoiseTag(rawName, "", proseTagSet);
          if (reason) {
            if (/think|thought|cot|reason|chain|scratch|analysis|plan|draft|reflect|meta/i.test(lower)) {
              strippedCot.push(`<${rawName}>`);
            } else if (/status|hud|state|stat|mvu|panel|card|detail|summary|update|var/i.test(lower)) {
              strippedStatus.push(`<${rawName}>`);
            } else {
              strippedOther.push(`<${rawName}>`);
            }
          }
        } else if (DEFAULT_STRIP_TAG_SET.has(lower)) {
          strippedOther.push(`<${rawName}>`);
        }
      }
    }
    if (strippedCot.length > 0) {
      filteredLabels.push(`思考过程 ${strippedCot.slice(0, 3).join(" ")}`);
    }
    if (strippedStatus.length > 0) {
      filteredLabels.push(`状态栏/面板 ${strippedStatus.slice(0, 3).join(" ")}`);
    }
    if (strippedCustom.length > 0) {
      filteredLabels.push(`自定义排除 ${strippedCustom.slice(0, 3).join(" ")}`);
    }
    if (strippedOther.length > 0) {
      filteredLabels.push(`其他外壳 ${strippedOther.slice(0, 3).join(" ")}`);
    }
    if (/<!--[\s\S]*?-->/.test(activeRegion)) {
      filteredLabels.push("HTML 注释");
    }
    if (
      /<(figure|picture|svg)\b[^>]*>[\s\S]*?<\/\1>/i.test(activeRegion) ||
      /data:image\//i.test(activeRegion)
    ) {
      filteredLabels.push("内嵌图片/SVG");
    }
    if (role === "assistant" && /```(?:html|css|json|yaml|yml|xml|status|hud)\b/i.test(activeRegion)) {
      filteredLabels.push("状态代码块");
    }
    if (wasTruncated) {
      filteredLabels.push("单楼超长已裁剪");
    }
    if (isApiErr) {
      filteredLabels.push("纯 API 报错占位（不触发推演）");
    }

    const rawTrimmed = raw.length > MAX_RAW_PREVIEW_CHARS;
    out.push({
      floor: i,
      role,
      rawLength: raw.length,
      cleanProseLength,
      readLength: readText.length,
      wasTruncated,
      readText,
      rawText: rawTrimmed ? raw.slice(0, MAX_RAW_PREVIEW_CHARS) : raw,
      ...(rawTrimmed ? { rawTrimmed: true } : {}),
      filteredLabels,
      ...(isApiErr ? { isApiErrorPlaceholder: true } : {}),
    });
  }
  return out;
}

