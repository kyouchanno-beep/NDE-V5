import type {
  HarvestBudgetAllocation,
  HarvestedContext,
  HarvestedTurn,
  WorldbookEntryLike,
} from "./types";

export type { HarvestBudgetAllocation, WorldbookEntryLike };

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
  charDescription?: string;
  charPersonality?: string;
  charScenario?: string;
  chat: RawChatMessage[];
  worldbookEntries?: WorldbookEntryLike[];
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
  const m = String(mes).match(/<summary\b[^>]*>([\s\S]*?)<\/summary>/i);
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

const DEFAULT_STRIP_TAGS = [
  "think_nya",
  "think",
  "thinking",
  "thought",
  "cot",
  "audit",
  "summary",
  "options",
  "comment",
  "nde_meta",
  "UpdateVariable",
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

function escapeRegexLiteral(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function extractGameProse(mes: string, opts: ProseExtractOptions = {}): string {
  if (!mes) return "";
  const raw = String(mes);
  const proseTagCandidates = Array.from(
    new Set([...(opts.proseTags || []), "game"].filter((s) => /^[a-zA-Z_][\w-]{0,31}$/.test(s)))
  );

  for (const tag of proseTagCandidates) {
    const re = new RegExp(`<${escapeRegexLiteral(tag)}\\b[^>]*>([\\s\\S]*?)<\\/${escapeRegexLiteral(tag)}>`, "i");
    const m = raw.match(re);
    if (m && m[1] && m[1].trim()) {
      return m[1].replace(/\n{3,}/g, "\n\n").trim();
    }
  }

  let t = raw;
  // Strip HTML comments & common UI placeholder tags
  t = t.replace(/<!--[\s\S]*?-->/g, "").replace(/<StatusPlaceHolderImpl\s*\/?>/gi, "");

  // Strip CoT, status bars, collapsible panels, styles/scripts, and any user-configured tags
  const allStripTags = Array.from(
    new Set([...DEFAULT_STRIP_TAGS, ...(opts.stripTags || [])].filter((s) => /^[a-zA-Z_][\w-]{0,31}$/.test(s)))
  );
  if (allStripTags.length > 0) {
    const alt = allStripTags.map(escapeRegexLiteral).join("|");
    const blockRe = new RegExp(`<(${alt})\\b[^>]*>[\\s\\S]*?<\\/\\1>`, "gi");
    t = t.replace(blockRe, "");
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

  if (cleaned) return cleaned;
  // Safety fallback if entire reply lived inside a styled wrapper
  return raw.replace(/<[^>]+>/g, " ").replace(/\s{2,}/g, " ").trim();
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

const WORLDBOOK_NOISE_TITLE_RE =
  /(?:^\[mvu_update\]|^TavernDB-ACU-|^ACU[-_]|变量更新规则|变量输出格式|变量列表|-(?:开始|结束|表头|索引)$|Wrapper(?:Start|End)$|包裹-(?:上|下)$|内容指导控制器|癖好指导控制器|剧情控制器|核心指导|NPC生成规则|NSFW元数据|自动(?:剧情)?总结|第三方总结)/i;

const WORLDBOOK_ACU_CONTENT_RE =
  /(?:TavernDB-ACU-|ACU-CustomExport|<!--\s*ACU|【重要角色表】[\s\S]{0,80}\|.*\||自动剧情总结生成)/i;

const GLOBAL_WB_HARD_TITLE_RE =
  /^(?:[\d_.\-#、·:：\s]+|(?:[【\[（(][^】\]）)]+[】\]）)]\s*))*(?:破甲|越狱|防抢话|思维链|输出格式|格式要求|字数要求|系统指令|jailbreak|cot\b|system[\s_-]?prompt)/i;

const GLOBAL_WB_HARD_CONTENT_RE =
  /(?:禁止抢话|严禁抢话|不要替\{\{user\}\}|严禁替\{\{user\}\}|严禁替玩家|不要代替用户|输出字数必须|正文不得少于)/i;

interface NormalizedWorldbookEntry {
  title: string;
  content: string;
  isConstant: boolean;
  keys: string[];
  /** 0 = char, 1 = chat, 2 = global */
  sourceRank: number;
}

function normalizeWorldbookEntries(entries: WorldbookEntryLike[]): NormalizedWorldbookEntry[] {
  if (!Array.isArray(entries) || entries.length === 0) return [];
  const out: NormalizedWorldbookEntry[] = [];
  const seenSig = new Set<string>();

  for (const e of entries) {
    if (!e || e.enabled === false || e.disable === true) continue;
    const content = stripSillyTavernComments(String(e.content || ""));
    if (!content) continue;
    const title = String(e.name || e.comment || "未命名词条").trim();
    if (WORLDBOOK_NOISE_TITLE_RE.test(title)) continue;
    if (WORLDBOOK_ACU_CONTENT_RE.test(content)) continue;
    if (e.__ndeBookSource === "global") {
      if (
        GLOBAL_WB_HARD_TITLE_RE.test(title) ||
        PRESET_PROMPT_BLOB_RE.test(content) ||
        GLOBAL_WB_HARD_CONTENT_RE.test(content)
      ) {
        continue;
      }
    }
    // Skip pure XML wrapper stubs (e.g. "<lore>" or "</lore>") that carry no narrative content
    if (content.length < 48 && /^<\/?[a-zA-Z0-9_\-\u4e00-\u9fff]+>$/.test(content)) continue;

    const sig = `${title}::${hashSimple(content)}`;
    if (seenSig.has(sig)) continue;
    seenSig.add(sig);

    const isConstant = Boolean(e.constant || e.strategy?.type === "constant");
    const rawKeys: string[] = Array.isArray(e.strategy?.keys)
      ? e.strategy.keys
      : Array.isArray(e.keys)
        ? e.keys
        : Array.isArray(e.key)
          ? e.key
          : [];
    const keys = rawKeys.map((k) => String(k || "").trim()).filter(Boolean);
    const sourceRank = e.__ndeBookSource === "global" ? 2 : e.__ndeBookSource === "chat" ? 1 : 0;
    out.push({ title, content, isConstant, keys, sourceRank });
  }
  return out;
}

/**
 * Incremental & Budgeted Worldbook Harvester:
 * - Includes character & chat constant entries (excluding noise/MVU/ACU auto-summaries).
 * - Global worldbooks (`sourceRank === 2`) NEVER auto-inject via `constant: true` to avoid flooding
 *   Brain prompts with unrelated global style guides / utility books; global entries only activate
 *   when a real >=2-char keyword matches harvested story text.
 * - Prioritizes char > chat > global, and keyword-triggered before constant entries.
 */
export function selectActiveWorldbookLore(
  entries: WorldbookEntryLike[],
  recentScanText: string,
  maxChars = 48_000,
  maxCatalogItems = 200,
  maxCatalogChars = 6_000
): { text: string; keys: string[]; catalogText: string; catalogCount: number } {
  const cleanEntries = normalizeWorldbookEntries(entries);
  if (cleanEntries.length === 0) {
    return { text: "", keys: [], catalogText: "", catalogCount: 0 };
  }
  const scanLower = String(recentScanText || "").toLowerCase();
  const matched: NormalizedWorldbookEntry[] = [];
  const unmatched: NormalizedWorldbookEntry[] = [];

  for (const item of cleanEntries) {
    // Only auto-include constant entries from character/chat lorebooks (never global utility/style books)
    let hit = item.isConstant && item.sourceRank < 2;
    if (!hit && item.keys.length > 0 && scanLower) {
      const minKeyLen = item.sourceRank === 2 ? 2 : 1;
      hit = item.keys.some((k) => {
        const kw = k.toLowerCase();
        return kw.length >= minKeyLen && scanLower.includes(kw);
      });
    }
    if (hit) matched.push(item);
    else unmatched.push(item);
  }

  matched.sort((a, b) => a.sourceRank - b.sourceRank || Number(a.isConstant) - Number(b.isConstant));
  unmatched.sort((a, b) => a.sourceRank - b.sourceRank);

  const chunks: string[] = [];
  const usedKeys: string[] = [];
  const overflowToCatalog: NormalizedWorldbookEntry[] = [];
  let usedChars = 0;

  for (const item of matched) {
    const block = `【${item.title}】\n${item.content}`;
    if (usedChars + block.length > maxChars) {
      const remain = maxChars - usedChars;
      if (remain > 180) {
        chunks.push(block.slice(0, remain - 1) + "…");
        usedKeys.push(item.title);
        usedChars = maxChars;
      } else {
        overflowToCatalog.push(item);
      }
      continue;
    }
    chunks.push(block);
    usedKeys.push(item.title);
    usedChars += block.length + 2;
  }

  const catalogPool = [...overflowToCatalog, ...unmatched];
  const catalogLines: string[] = [];
  let catalogChars = 0;
  for (const item of catalogPool) {
    if (catalogLines.length >= maxCatalogItems) break;
    const shownKeys = item.keys
      .filter((k) => k.toLowerCase() !== item.title.toLowerCase())
      .slice(0, 4);
    const keyPart =
      shownKeys.length > 0
        ? `（触发词：${shownKeys.join("、")}）`
        : item.isConstant
          ? "（常驻）"
          : "";
    const line = `- ${item.title}${keyPart}`;
    if (catalogChars + line.length + 1 > maxCatalogChars) break;
    catalogLines.push(line);
    catalogChars += line.length + 1;
  }
  const omitted = catalogPool.length - catalogLines.length;
  if (omitted > 0) {
    catalogLines.push(`…另有 ${omitted} 条未展开词条`);
  }

  return {
    text: chunks.join("\n\n"),
    keys: usedKeys,
    catalogText: catalogLines.join("\n"),
    catalogCount: catalogPool.length,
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

function matchesWorldbookQuery(item: NormalizedWorldbookEntry, queryLower: string): boolean {
  if (!queryLower) return false;
  const titleLow = item.title.toLowerCase();
  const coreTitle = titleLow
    .replace(/^(?:[\d_.\-#、·:：\s]+|(?:[【\[（(][^】\]）)]+[】\]）)]\s*))+/, "")
    .replace(/(?:\s*[【\[（(][^】\]）)]+[】\]）)])+$/, "")
    .trim();
  const isGenericStripped =
    coreTitle !== titleLow &&
    /^(?:背景|历史|设定|规则|人物|关系|能力|简介|说明|总览|补充|备注|世界|剧情)$/.test(coreTitle);
  if (
    (titleLow.length >= 2 && item.title !== "未命名词条" && queryLower.includes(titleLow)) ||
    (!isGenericStripped && coreTitle.length >= 2 && coreTitle !== "未命名词条" && queryLower.includes(coreTitle))
  ) {
    return true;
  }
  if (item.keys.length > 0) {
    // Enforce >= 2 chars on trigger keys to prevent single-character false positives in chatty Writers' Room messages
    return item.keys.some((k) => {
      const kw = k.toLowerCase();
      return kw.length >= 2 && queryLower.includes(kw);
    });
  }
  return false;
}

/**
 * 3-Tier Writers' Room Worldbook Funnel:
 * - Tier 1a: Matches current player question (highest priority)
 * - Tier 1b: Matches recent prior Writers' Room user turns (follow-up continuity without overriding topic shifts)
 * - Tier 2: Active story entries (char/chat constant or matched in recent prose; global constant stays in catalog)
 * - Tier 3: Compact catalog (title + trigger keys) for all remaining/overflow entries so Brain never hallucinates conflicts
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

  const currentLower = String(opts.currentQueryText ?? opts.queryScanText ?? "").toLowerCase();
  const historyLower = String(opts.historyQueryText ?? "").toLowerCase();
  const recentLower = String(opts.recentScanText || "").toLowerCase();
  const maxFullChars = Math.max(3_200, Math.round(opts.maxFullChars || 52_000));
  const maxCatalogItems = Math.max(20, Math.round(opts.maxCatalogItems || 200));
  const maxCatalogChars = Math.max(1_200, Math.round(opts.maxCatalogChars || 6_000));

  const tier1Current: NormalizedWorldbookEntry[] = [];
  const tier1History: NormalizedWorldbookEntry[] = [];
  const tier2: NormalizedWorldbookEntry[] = [];
  const tier3: NormalizedWorldbookEntry[] = [];

  for (const item of cleanEntries) {
    if (matchesWorldbookQuery(item, currentLower)) {
      tier1Current.push(item);
      continue;
    }
    if (historyLower && matchesWorldbookQuery(item, historyLower)) {
      tier1History.push(item);
      continue;
    }
    // Global constant books stay in Tier 3 catalog unless explicitly triggered by story text or user query
    let hitStory = item.isConstant && item.sourceRank < 2;
    if (!hitStory && recentLower && item.keys.length > 0) {
      const minKeyLen = item.sourceRank === 2 ? 2 : 1;
      hitStory = item.keys.some((k) => {
        const kw = k.toLowerCase();
        return kw.length >= minKeyLen && recentLower.includes(kw);
      });
    }
    if (hitStory) {
      tier2.push(item);
    } else {
      tier3.push(item);
    }
  }

  const sortByPriority = (a: NormalizedWorldbookEntry, b: NormalizedWorldbookEntry) =>
    a.sourceRank - b.sourceRank || Number(a.isConstant) - Number(b.isConstant);
  tier1Current.sort(sortByPriority);
  tier1History.sort(sortByPriority);
  tier2.sort(sortByPriority);
  tier3.sort((a, b) => a.sourceRank - b.sourceRank);

  const tier1 = [...tier1Current, ...tier1History];
  const queryChunks: string[] = [];
  const queryKeys: string[] = [];
  const storyChunks: string[] = [];
  const storyKeys: string[] = [];
  const overflowToCatalog: NormalizedWorldbookEntry[] = [];
  const tier1SoftCap = tier2.length > 0 ? Math.round(maxFullChars * 0.7) : maxFullChars;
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
  for (const item of tier2) {
    if (!appendBlock(item, storyChunks, storyKeys, maxFullChars)) {
      overflowToCatalog.push(item);
    }
  }
  for (const item of deferredTier1) {
    if (!appendBlock(item, queryChunks, queryKeys, maxFullChars)) {
      overflowToCatalog.push(item);
    }
  }

  const catalogPool = [...overflowToCatalog, ...tier3];
  const catalogLines: string[] = [];
  let catalogChars = 0;
  for (const item of catalogPool) {
    if (catalogLines.length >= maxCatalogItems) break;
    const shownKeys = item.keys
      .filter((k) => k.toLowerCase() !== item.title.toLowerCase())
      .slice(0, 4);
    const keyPart =
      shownKeys.length > 0
        ? `（触发词：${shownKeys.join("、")}）`
        : item.isConstant
          ? "（常驻）"
          : "";
    const line = `- ${item.title}${keyPart}`;
    if (catalogChars + line.length + 1 > maxCatalogChars) break;
    catalogLines.push(line);
    catalogChars += line.length + 1;
  }
  const omitted = catalogPool.length - catalogLines.length;
  if (omitted > 0) {
    catalogLines.push(`…另有 ${omitted} 条未展开词条`);
  }

  return {
    queryLoreText: queryChunks.join("\n\n"),
    storyLoreText: storyChunks.join("\n\n"),
    catalogText: catalogLines.join("\n"),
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

export function formatMvuSnapshot(mvuVariables: unknown, maxChars = 4_000): string {
  const cleaned = sanitizeMvuVariables(mvuVariables);
  if (!cleaned) return "";
  try {
    const raw = JSON.stringify(cleaned);
    if (!raw || raw === "{}" || raw === "[]") return "";
    return raw.length > maxChars ? raw.slice(0, maxChars) + "…" : raw;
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
  const chatBindingKey = `${chatId}::${charHash}`;

  let latestUserText = "";
  for (let i = lastFloor; i >= 0; i--) {
    if (chat[i]?.is_user) {
      latestUserText = String(chat[i].mes || "").trim();
      break;
    }
  }

  const proseOpts: ProseExtractOptions = {
    proseTags: input.customProseTags,
    stripTags: input.customStripTags,
  };
  const limit = Math.max(4, input.recentTurnLimit || budgets.recentTurnLimit);
  const startIdx = Math.max(0, totalFloors - limit);

  const candidateRecentTurns: HarvestedTurn[] = [];
  for (let i = startIdx; i < totalFloors; i++) {
    const m = chat[i];
    if (!m || m.is_system) continue;
    const raw = String(m.mes || "");
    const role: "user" | "assistant" = m.is_user ? "user" : "assistant";
    const summary = role === "assistant" ? extractSummaryFromMessage(raw) : "";
    const prose = role === "assistant" ? extractGameProse(raw, proseOpts) : raw.trim();
    const excerpt =
      role === "assistant"
        ? buildProseFallbackExcerpt(prose, budgets.assistantProseChars)
        : prose.slice(0, budgets.userProseChars);

    candidateRecentTurns.push({
      floor: i,
      role,
      summary,
      proseExcerpt: excerpt,
      rawLength: raw.length,
      swipeId: typeof m.swipe_id === "number" ? m.swipe_id : 0,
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
  const mvuSnapshot = formatMvuSnapshot(input.mvuVariables, budgets.mvuChars);

  let historicalSummaries = extractHistoricalSummaries(
    chat,
    startIdx,
    budgets.historicalSummariesChars,
    proseOpts
  );

  // Scan ALL candidate recent turns + historical summaries so worldbook triggers stay 100% accurate
  const scanParts = [
    ...historicalSummaries.slice(-12).map((h) => h.summary),
    ...candidateRecentTurns.map((t) => `${t.summary}\n${t.proseExcerpt}`),
  ];
  const recentScanText = scanParts.join("\n");

  const unusedBioChars = Math.max(0, budgets.charBioChars - charCardBio.length);
  const wbCatalogBudget = Math.max(3_000, Math.round(budgets.totalChars * 0.06));
  const effectiveWorldbookBudget =
    input.maxWorldbookChars || budgets.worldbookChars + Math.round(unusedBioChars * 0.5);
  const wb = selectActiveWorldbookLore(
    input.worldbookEntries || [],
    recentScanText,
    effectiveWorldbookBudget,
    200,
    wbCatalogBudget
  );

  // Dynamic Recent-Prose Pool with Idle-Budget Spillover:
  // Preserves full 20,000-char ceiling per recent turn; if total context would exceed the user's
  // budget tier, unconditionally guarantees at least the newest 2 assistant turns (plus paired user turns)
  // and gracefully demotes older floors in the recent window back into historicalSummaries.
  const promptOverheadChars = Math.min(6_000, Math.round(budgets.totalChars * 0.08));
  const usedStaticChars =
    promptOverheadChars +
    charCardBio.length +
    wb.text.length +
    (wb.catalogText ? wb.catalogText.length : 0) +
    mvuSnapshot.length;
  const remainingForStory = Math.max(0, budgets.totalChars - usedStaticChars);

  const measureTurnChars = (t: HarvestedTurn) => t.proseExcerpt.length + t.summary.length + 24;
  const rawRecentTotalChars = candidateRecentTurns.reduce((acc, t) => acc + measureTurnChars(t), 0);
  const earlyHistoryChars = historicalSummaries.reduce((acc, h) => acc + h.summary.length + 14, 0);

  let recentTurns: HarvestedTurn[] = candidateRecentTurns;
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
      recentTurns = keptRev;
      const newRecentStartFloor = recentTurns[0].floor;
      const historyBudgetAfterProse = Math.min(
        budgets.historicalSummariesChars,
        Math.max(3_000, remainingForStory - usedRecent)
      );
      historicalSummaries = extractHistoricalSummaries(
        chat,
        newRecentStartFloor,
        historyBudgetAfterProse,
        proseOpts,
        startIdx
      );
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
    activeWorldbookKeys: wb.keys,
    worldbookCatalogText: wb.catalogText,
    worldbookCatalogCount: wb.catalogCount,
    rawWorldbookEntries: Array.isArray(input.worldbookEntries) ? input.worldbookEntries : [],
    recentScanText,
    budgets,
    mvuSnapshot,
    mvuSourceFloor: typeof input.mvuSourceFloor === "number" ? input.mvuSourceFloor : null,
    historicalSummaries,
    recentTurns,
    latestAssistantTurn,
    assistantTurnCount,
    isBlankOrMinimalCard,
  };
}
