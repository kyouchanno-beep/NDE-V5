export type TokenScenarioId = "normal" | "heavy" | "empty";

export interface RawContextSample {
  id: TokenScenarioId;
  label: string;
  worldbookCharsRaw: number;
  worldbookActiveEntries: number;
  worldbookCatalogEntries: number;
  charCardChars: number;
  externalMemoryChars: number;
  mvuChars: number;
  externalSources: string[];
  chronicleChars: number;
  recentProseChars: number;
  recentTurnsCount: number;
  frameworkChars: number;
  measuredAtFloor: number;
}

export type SegmentKey = "worldbook" | "story" | "memory" | "charCard" | "framework";

export interface TokenSegmentResult {
  key: SegmentKey;
  label: string;
  tokens: number;
  shareOfBudgetPct: number;
  detail: string;
}

export interface TokenBudgetAnalysis {
  budgetTokens: number;
  usedTokens: number;
  usagePct: number;
  worldbookCapTokens: number;
  worldbookOverflowTokens: number;
  worldbookOverflowEntries: number;
  storyDemotedTokens: number;
  status: "empty" | "comfortable" | "tight" | "overflow";
  advisoryText: string | null;
  segments: TokenSegmentResult[];
}

const CHARS_PER_TOKEN = 1.45;

export const DRAFT_CONTEXT_SAMPLES: Record<TokenScenarioId, RawContextSample> = {
  normal: {
    id: "normal",
    label: "常规长篇",
    worldbookCharsRaw: 24_800,
    worldbookActiveEntries: 19,
    worldbookCatalogEntries: 28,
    charCardChars: 3_400,
    externalMemoryChars: 6_200,
    mvuChars: 1_900,
    externalSources: ["MemoGraph", "MVU"],
    chronicleChars: 4_800,
    recentProseChars: 16_400,
    recentTurnsCount: 14,
    frameworkChars: 3_900,
    measuredAtFloor: 36,
  },
  heavy: {
    id: "heavy",
    label: "厚世界书大卡",
    worldbookCharsRaw: 69_500,
    worldbookActiveEntries: 54,
    worldbookCatalogEntries: 86,
    charCardChars: 9_800,
    externalMemoryChars: 14_200,
    mvuChars: 4_800,
    externalSources: ["柏宝书", "MemoGraph", "MVU"],
    chronicleChars: 13_600,
    recentProseChars: 29_500,
    recentTurnsCount: 16,
    frameworkChars: 4_400,
    measuredAtFloor: 92,
  },
  empty: {
    id: "empty",
    label: "首次未测算",
    worldbookCharsRaw: 0,
    worldbookActiveEntries: 0,
    worldbookCatalogEntries: 0,
    charCardChars: 0,
    externalMemoryChars: 0,
    mvuChars: 0,
    externalSources: [],
    chronicleChars: 0,
    recentProseChars: 0,
    recentTurnsCount: 0,
    frameworkChars: 0,
    measuredAtFloor: 0,
  },
};

export function charsToTokens(chars: number): number {
  if (!Number.isFinite(chars) || chars <= 0) return 0;
  return Math.round(chars / CHARS_PER_TOKEN);
}

export function formatTokenCount(tokens: number): string {
  const safe = Math.max(0, Math.round(tokens));
  if (safe >= 100_000) return `${(safe / 1_000).toFixed(0)}K`;
  if (safe >= 1_000) {
    const k = (safe / 1_000).toFixed(1);
    return `${k.endsWith(".0") ? k.slice(0, -2) : k}K`;
  }
  return `${safe}`;
}

/**
 * Mirrors NDE V5's computeHarvestBudgets() proportional allocation so the preview
 * bar accurately reflects how 64K / 100K / 200K / custom budgets cap & spill over.
 */
export function analyzeContextBudget(
  budgetTokensInput: number,
  sample: RawContextSample
): TokenBudgetAnalysis {
  const budgetTokens = Math.max(4_000, Math.min(1_000_000, Math.round(budgetTokensInput || 100_000)));
  const totalChars = Math.round(budgetTokens * CHARS_PER_TOKEN);
  const charBioBudgetChars = Math.max(2_400, Math.round(totalChars * 0.16));
  const baseWorldbookChars = Math.max(3_200, Math.round(totalChars * 0.36));
  const mvuCapChars = Math.max(2_400, Math.min(24_000, Math.round(totalChars * 0.1)));
  const catalogCapChars = Math.max(3_000, Math.round(totalChars * 0.06));
  const promptOverheadCap = Math.min(6_000, Math.round(totalChars * 0.08));

  if (sample.id === "empty") {
    return {
      budgetTokens,
      usedTokens: 0,
      usagePct: 0,
      worldbookCapTokens: charsToTokens(baseWorldbookChars + Math.round(charBioBudgetChars * 0.5)),
      worldbookOverflowTokens: 0,
      worldbookOverflowEntries: 0,
      storyDemotedTokens: 0,
      status: "empty",
      advisoryText: null,
      segments: [],
    };
  }

  const effectiveCharCardChars = Math.min(sample.charCardChars, charBioBudgetChars);
  const unusedBioChars = Math.max(0, charBioBudgetChars - effectiveCharCardChars);
  const effectiveWorldbookCapChars = baseWorldbookChars + Math.round(unusedBioChars * 0.5);

  const keptWorldbookBodyChars = Math.min(sample.worldbookCharsRaw, effectiveWorldbookCapChars);
  const worldbookOverflowChars = Math.max(0, sample.worldbookCharsRaw - effectiveWorldbookCapChars);
  const worldbookCatalogChars =
    sample.worldbookCatalogEntries > 0
      ? Math.min(catalogCapChars, sample.worldbookCatalogEntries * 68)
      : 0;
  const totalWorldbookChars = keptWorldbookBodyChars + worldbookCatalogChars;

  const worldbookOverflowEntries =
    worldbookOverflowChars > 0 && sample.worldbookCharsRaw > 0
      ? Math.max(
          1,
          Math.round((worldbookOverflowChars / sample.worldbookCharsRaw) * sample.worldbookActiveEntries)
        )
      : 0;

  const effectiveMvuChars = Math.min(sample.mvuChars, mvuCapChars);
  const totalMemoryChars = sample.externalMemoryChars + effectiveMvuChars;
  const effectiveFrameworkChars = Math.min(sample.frameworkChars, promptOverheadCap);

  const usedStaticChars =
    effectiveFrameworkChars + effectiveCharCardChars + totalWorldbookChars + totalMemoryChars;
  const remainingForStoryChars = Math.max(0, totalChars - usedStaticChars);
  const rawStoryChars = sample.chronicleChars + sample.recentProseChars;
  const keptStoryChars = Math.min(rawStoryChars, remainingForStoryChars);
  const storyDemotedChars = Math.max(0, rawStoryChars - keptStoryChars);

  const wbTokens = charsToTokens(totalWorldbookChars);
  const storyTokens = charsToTokens(keptStoryChars);
  const memTokens = charsToTokens(totalMemoryChars);
  const charTokens = charsToTokens(effectiveCharCardChars);
  const fwTokens = charsToTokens(effectiveFrameworkChars);

  const usedTokens = wbTokens + storyTokens + memTokens + charTokens + fwTokens;
  const usagePct = Math.min(100, Math.round((usedTokens / budgetTokens) * 100));
  const worldbookOverflowTokens = charsToTokens(worldbookOverflowChars);
  const storyDemotedTokens = charsToTokens(storyDemotedChars);

  const keptActiveEntries = Math.max(0, sample.worldbookActiveEntries - worldbookOverflowEntries);
  const rawSegments: TokenSegmentResult[] = [
    {
      key: "worldbook",
      label: "世界书",
      tokens: wbTokens,
      shareOfBudgetPct: (wbTokens / budgetTokens) * 100,
      detail:
        worldbookOverflowEntries > 0
          ? `展开 ${keptActiveEntries} 条，${worldbookOverflowEntries} 条因预算退回目录`
          : `展开 ${keptActiveEntries} 条全文，目录 ${sample.worldbookCatalogEntries} 条`,
    },
    {
      key: "story",
      label: "正文与编年史",
      tokens: storyTokens,
      shareOfBudgetPct: (storyTokens / budgetTokens) * 100,
      detail:
        storyDemotedTokens > 0
          ? `保留近期原文，约 ${formatTokenCount(storyDemotedTokens)} 更早楼层已自动折叠为摘要`
          : `完整保留近 ${sample.recentTurnsCount} 轮原文与早年编年史`,
    },
    {
      key: "memory",
      label: "外部记忆与变量",
      tokens: memTokens,
      shareOfBudgetPct: (memTokens / budgetTokens) * 100,
      detail:
        sample.externalSources.length > 0
          ? `已接入 ${sample.externalSources.join(" · ")}`
          : "未检测到外部记忆扩展",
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

  let status: TokenBudgetAnalysis["status"] = "comfortable";
  let advisoryText: string | null = null;
  if (worldbookOverflowEntries > 0 || storyDemotedTokens > 1_200) {
    status = "overflow";
    const parts: string[] = [];
    if (worldbookOverflowEntries > 0) {
      parts.push(`世界书有 ${worldbookOverflowEntries} 条因上限退回目录`);
    }
    if (storyDemotedTokens > 1_200) {
      parts.push(`部分早年正文已退回摘要`);
    }
    const suggested = budgetTokens < 100_000 ? "100K" : budgetTokens < 200_000 ? "200K" : "更高预算";
    advisoryText = `${parts.join("，")}；若希望总编剧看全，建议调高至 ${suggested}。`;
  } else if (usagePct >= 82) {
    status = "tight";
    advisoryText = `当前预算已占用 ${usagePct}%，继续长篇推进时更早楼层会自动退回摘要防爆窗。`;
  }

  return {
    budgetTokens,
    usedTokens,
    usagePct,
    worldbookCapTokens: charsToTokens(effectiveWorldbookCapChars),
    worldbookOverflowTokens,
    worldbookOverflowEntries,
    storyDemotedTokens,
    status,
    advisoryText,
    segments,
  };
}
