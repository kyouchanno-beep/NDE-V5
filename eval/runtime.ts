import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  buildBrainInitPrompt,
  buildBrainTickPrompt,
  buildSyncPrompt,
} from "../nde-v5/prompts";
import {
  callLlmApi,
  estimateTokens,
  parseBrainProseOutput,
  validateAndSanitizeSyncResult,
  validateBrainCommitPayload,
} from "../nde-v5/llm";
import { compileAdvisoryCompass } from "../nde-v5/firewall";
import { harvestContext } from "../nde-v5/harvester";
import { clonePlain, createDefaultApiSettings } from "../nde-v5/state";
import type {
  ApiProfile,
  BrainUpdatePayload,
  HarvestedContext,
  NdeV5State,
  SyncCheckResult,
  SyncStageMode,
} from "../nde-v5/types";
import type {
  BrainCotVariantId,
  EvalLiveConfig,
  EvalSnapshot,
  EvalUsageMetrics,
  SyncSemanticExpectation,
} from "./types";

const CACHE_DIR = join(process.cwd(), "eval", ".cache");

export function resolveSnapshotContext(snapshot: EvalSnapshot): HarvestedContext {
  if (snapshot.ctx) {
    return clonePlain(snapshot.ctx);
  }
  const msgs = snapshot.rawMessages || [];
  return harvestContext({
    chat: msgs,
    charName: "主角",
    userName: "玩家",
    chatId: snapshot.id,
    charDescription: "",
    worldbookEntries: [],
    contextTokenBudget: 100_000,
    customStripTags: snapshot.options?.customStripTags
      ? snapshot.options.customStripTags
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean)
      : [],
  });
}

/**
 * Isolated Brain CoT experiment variants (STRICTLY inside `eval/`, NEVER mutating `nde-v5/prompts.ts`).
 * - A_full_notes: Exact production prompt (byte-for-byte identical).
 * - B_compact_decisions: Keeps structured judgment & key creative choices, trims Step-3 duplicate card drafting.
 * - C_direct_contract: Preserves creative principles & exact 3-section delivery contract, removes mandatory long notes.
 */
export function buildBrainPromptForVariant(
  snapshot: EvalSnapshot,
  mode: "init" | "tick",
  variant: BrainCotVariantId
): { systemPrompt: string; userPrompt: string } {
  const ctx = resolveSnapshotContext(snapshot);
  const state = clonePlain(snapshot.state);
  const opts = {
    narrativeProfile: snapshot.options?.narrativeProfile,
    rhythmProfile: snapshot.options?.rhythmProfile,
  };
  const wakeReason = snapshot.options?.wakeReason || "离线评测快照回放";

  const base =
    mode === "init"
      ? buildBrainInitPrompt(ctx, state, wakeReason, opts)
      : buildBrainTickPrompt(ctx, state, wakeReason, opts);

  if (variant === "A_full_notes") {
    return base;
  }

  if (variant === "B_compact_decisions") {
    const sys = base.systemPrompt
      .replace(
        "【幕后编剧手记（按以下 3 步顺序推演，字数不限）】",
        "【精简决策手记（仅用 5~8 行列出关键判断与创作取舍，禁止重复展开完整切口文案，总字数控制在 280 字内）】"
      )
      .replace(
        /- 节拍呼吸与 4~6 枚引子提纲（每条 15~25 字关键词[\s\S]*?(?=- `\[微痕\]` 取舍)/,
        "- 台前选材拍板（1~2 句定选材方向与氛围呼吸即可，勿提前起草完整引子列表，直接留到落盘区一次写出）。\n"
      );
    const usr = base.userPrompt.replace(
      "请先写《幕后编剧手记》推演，再按三段自然分隔符精炼落盘：",
      "请先写 5~8 行精简决策手记（勿重复起草完整引子），再按三段自然分隔符精炼落盘："
    );
    return { systemPrompt: sys, userPrompt: usr };
  }

  // Variant C_direct_contract: keep all creative guidelines + output schema intact, drop explicit long prose notes.
  const sys = base.systemPrompt
    .replace(
      /【幕后编剧手记（按以下 3 步顺序推演，字数不限）】[\s\S]*?(?=【落盘格式】)/,
      "【创作核心核对（内化执行，无需输出长篇显式手记）】\n请直接基于近轮正文、角色独立动机与局限、内外轨因果与现场氛围（温存/日常沉浸、高聚焦冲突、常规开放）完成判断与推演；台前切口必须落到具体物件、动作、对话落差或处境抓手，不写空气句、不剧透后台底牌。\n\n"
    )
    .replace(
      "手记推演完后，严格用以下三段自然分隔符精炼输出（勿用代码块包裹，第三段结束后勿附额外文字）：",
      "无需输出长篇显式手记，请直接从 `===【导演便签】===` 开始，严格用以下三段自然分隔符精炼输出（勿用代码块包裹，第三段结束后勿附额外文字）："
    );
  const usr = base.userPrompt.replace(
    "请先写《幕后编剧手记》推演，再按三段自然分隔符精炼落盘：",
    "无需输出长篇手记，请直接按三段自然分隔符精炼落盘："
  );
  return { systemPrompt: sys, userPrompt: usr };
}

export function buildSyncPromptFromSnapshot(snapshot: EvalSnapshot): {
  systemPrompt: string;
  userPrompt: string;
  jsonTopLevelFieldCount: number;
} {
  const ctx = resolveSnapshotContext(snapshot);
  const state = clonePlain(snapshot.state);
  const { systemPrompt, userPrompt } = buildSyncPrompt(ctx, state, {
    d0PressureMode: snapshot.options?.d0PressureMode ?? "auto",
    d0RespectClimaxBlank: snapshot.options?.d0RespectClimaxBlank ?? true,
    d0MaxPlotSparks: snapshot.options?.d0MaxPlotSparks ?? 1,
    rhythmProfile: snapshot.options?.rhythmProfile,
    narrativeProfile: snapshot.options?.narrativeProfile,
    missedAssistantFloors: snapshot.options?.missedAssistantFloors,
  });

  // Count top-level JSON schema keys advertised to Sync
  const schemaMatch = systemPrompt.match(/\{\n([\s\S]*?)\n\}$/);
  const fieldCount = schemaMatch
    ? (schemaMatch[1].match(/^\s{2}"[a-z0-9_]+":/gm) || []).length
    : 0;

  return { systemPrompt, userPrompt, jsonTopLevelFieldCount: fieldCount };
}

export function evaluateSyncSemantics(
  parsed: SyncCheckResult,
  expected: SyncSemanticExpectation
): Array<{ name: string; passed: boolean; expected: string; actual: string }> {
  const checks: Array<{ name: string; passed: boolean; expected: string; actual: string }> = [];

  if (expected.factEpistemicIn) {
    const actual = parsed.fact_epistemic || "fact";
    checks.push({
      name: "fact_epistemic",
      passed: expected.factEpistemicIn.includes(actual),
      expected: expected.factEpistemicIn.join("|"),
      actual,
    });
  }
  if (expected.factCertaintyIn) {
    const actual = parsed.fact_certainty || "confirmed";
    checks.push({
      name: "fact_certainty",
      passed: expected.factCertaintyIn.includes(actual),
      expected: expected.factCertaintyIn.join("|"),
      actual,
    });
  }
  if (expected.factInvolvedMustInclude && expected.factInvolvedMustInclude.length > 0) {
    const actualList = parsed.fact_involved || [];
    const passed = expected.factInvolvedMustInclude.every((name) =>
      actualList.some((x) => x.includes(name) || name.includes(x))
    );
    checks.push({
      name: "fact_involved",
      passed,
      expected: `include(${expected.factInvolvedMustInclude.join(",")})`,
      actual: actualList.join(",") || "(empty)",
    });
  }
  if (expected.factHoldersMustInclude && expected.factHoldersMustInclude.length > 0) {
    const actualList = parsed.fact_holders || [];
    const passed = expected.factHoldersMustInclude.every((name) =>
      actualList.some((x) => x.includes(name) || name.includes(x))
    );
    checks.push({
      name: "fact_holders_include",
      passed,
      expected: `include(${expected.factHoldersMustInclude.join(",")})`,
      actual: actualList.join(",") || "(empty)",
    });
  }
  if (expected.factHoldersMustExclude && expected.factHoldersMustExclude.length > 0) {
    const actualList = parsed.fact_holders || [];
    const passed = expected.factHoldersMustExclude.every(
      (name) => !actualList.some((x) => x.includes(name) || name.includes(x))
    );
    checks.push({
      name: "fact_holders_exclude",
      passed,
      expected: `exclude(${expected.factHoldersMustExclude.join(",")})`,
      actual: actualList.join(",") || "(empty)",
    });
  }
  if (expected.nextStageModeIn) {
    const actual = parsed.next_stage_mode || "";
    checks.push({
      name: "next_stage_mode",
      passed: expected.nextStageModeIn.includes(actual as SyncStageMode),
      expected: expected.nextStageModeIn.join("|"),
      actual: actual || "(empty)",
    });
  }
  if (expected.playerStanceIn) {
    const actual = parsed.player_stance || "(omitted)";
    checks.push({
      name: "player_stance",
      passed: Boolean(parsed.player_stance && expected.playerStanceIn.includes(parsed.player_stance)),
      expected: expected.playerStanceIn.join("|"),
      actual,
    });
  }
  if (typeof expected.sceneShifted === "boolean") {
    const actual = Boolean(parsed.scene_shifted);
    checks.push({
      name: "scene_shifted",
      passed: actual === expected.sceneShifted,
      expected: String(expected.sceneShifted),
      actual: String(actual),
    });
  }
  if (expected.intensityIn) {
    const actual = parsed.intensity;
    checks.push({
      name: "intensity",
      passed: expected.intensityIn.includes(actual),
      expected: expected.intensityIn.join("|"),
      actual,
    });
  }
  if (expected.tensionMoodIn) {
    const actual = parsed.tension_mood || "neutral";
    checks.push({
      name: "tension_mood",
      passed: expected.tensionMoodIn.includes(actual),
      expected: expected.tensionMoodIn.join("|"),
      actual,
    });
  }
  if (expected.a02TargetId) {
    const updates = parsed.a02_updates || [];
    const match = updates.find((u) => u.id === expected.a02TargetId);
    if (typeof expected.a02OnstagePresent === "boolean") {
      // If expected is false (stay muted) and Sync returned [] (unchanged & muted), that also passes!
      const effectivePresent = match ? Boolean(match.onstage_present) : false;
      checks.push({
        name: `a02(${expected.a02TargetId}).onstage_present`,
        passed: effectivePresent === expected.a02OnstagePresent,
        expected: String(expected.a02OnstagePresent),
        actual: match ? String(match.onstage_present) : "(no_update -> kept_muted)",
      });
    }
    if (expected.a02OutcomeIn) {
      const actualOut = match?.outcome || "(no_update)";
      checks.push({
        name: `a02(${expected.a02TargetId}).outcome`,
        passed: Boolean(match && match.outcome && expected.a02OutcomeIn.includes(match.outcome)),
        expected: expected.a02OutcomeIn.join("|"),
        actual: actualOut,
      });
    }
  }
  if (expected.directedActionIn) {
    const actualAct = parsed.directed_step?.action || "(omitted)";
    checks.push({
      name: "directed_step.action",
      passed: Boolean(parsed.directed_step && expected.directedActionIn.includes(parsed.directed_step.action)),
      expected: expected.directedActionIn.join("|"),
      actual: actualAct,
    });
  }
  if (typeof expected.directedNextBeat === "number") {
    const actualBeat = parsed.directed_step?.next_beat;
    checks.push({
      name: "directed_step.next_beat",
      passed: actualBeat === expected.directedNextBeat,
      expected: String(expected.directedNextBeat),
      actual: String(actualBeat ?? "(omitted)"),
    });
  }
  if (expected.consumedMustInclude && expected.consumedMustInclude.length > 0) {
    const actual = parsed.consumed_spark_ids || [];
    const passed = expected.consumedMustInclude.every((id) => actual.includes(id));
    checks.push({
      name: "consumed_include",
      passed,
      expected: expected.consumedMustInclude.join(","),
      actual: actual.join(",") || "(empty)",
    });
  }
  if (expected.consumedMustExclude && expected.consumedMustExclude.length > 0) {
    const actual = parsed.consumed_spark_ids || [];
    const passed = expected.consumedMustExclude.every((id) => !actual.includes(id));
    checks.push({
      name: "consumed_exclude",
      passed,
      expected: `not(${expected.consumedMustExclude.join(",")})`,
      actual: actual.join(",") || "(empty)",
    });
  }
  if (expected.pickedMustExclude && expected.pickedMustExclude.length > 0) {
    const actual = parsed.d0_pick_ids || [];
    const passed = expected.pickedMustExclude.every((id) => !actual.includes(id));
    checks.push({
      name: "d0_pick_exclude",
      passed,
      expected: `not(${expected.pickedMustExclude.join(",")})`,
      actual: actual.join(",") || "(empty)",
    });
  }
  if (expected.pickedMustIncludeAny && expected.pickedMustIncludeAny.length > 0) {
    const actual = parsed.d0_pick_ids || [];
    const passed = expected.pickedMustIncludeAny.some((id) => actual.includes(id));
    checks.push({
      name: "d0_pick_include_any",
      passed,
      expected: `any(${expected.pickedMustIncludeAny.join(",")})`,
      actual: actual.join(",") || "(empty)",
    });
  }

  return checks;
}

export interface EvalBudgetTracker {
  callsMade: number;
  estUsdSpent: number;
}

function extractRawUsageFromBody(bodyText: string): {
  promptTokens?: number;
  completionTokens?: number;
  reasoningTokens?: number;
  totalTokens?: number;
  actualModel?: string;
} {
  try {
    const obj = JSON.parse(bodyText) as Record<string, unknown>;
    const rawModel =
      typeof obj.model === "string" && obj.model.trim()
        ? obj.model.trim()
        : typeof obj.modelVersion === "string" && obj.modelVersion.trim()
          ? obj.modelVersion.trim()
          : undefined;
    const usage = (obj.usage || obj.usageMetadata) as Record<string, unknown> | undefined;
    if (!usage || typeof usage !== "object") {
      return rawModel ? { actualModel: rawModel } : {};
    }
    const promptTokens = Number(
      usage.prompt_tokens ?? usage.input_tokens ?? usage.promptTokenCount ?? NaN
    );
    const completionTokens = Number(
      usage.completion_tokens ?? usage.output_tokens ?? usage.candidatesTokenCount ?? NaN
    );
    const totalTokens = Number(usage.total_tokens ?? usage.totalTokenCount ?? NaN);
    const details = usage.completion_tokens_details as Record<string, unknown> | undefined;
    const reasoningTokens = Number(
      details?.reasoning_tokens ??
        usage.reasoning_tokens ??
        usage.thoughtsTokenCount ??
        NaN
    );
    return {
      ...(Number.isFinite(promptTokens) ? { promptTokens } : {}),
      ...(Number.isFinite(completionTokens) ? { completionTokens } : {}),
      ...(Number.isFinite(reasoningTokens) ? { reasoningTokens } : {}),
      ...(Number.isFinite(totalTokens) ? { totalTokens } : {}),
      ...(rawModel ? { actualModel: rawModel } : {}),
    };
  } catch {
    return {};
  }
}

function computeCacheKey(parts: Record<string, unknown>): string {
  return createHash("sha256").update(JSON.stringify(parts)).digest("hex").slice(0, 24);
}

export async function runCachedEvalLlmCall(params: {
  config: EvalLiveConfig;
  budget: EvalBudgetTracker;
  cacheNamespace: string;
  systemPrompt: string;
  userPrompt: string;
  expectJson: boolean;
}): Promise<{
  ok: boolean;
  cleanText: string;
  thinking: string;
  parsedJson: unknown | null;
  finishReason?: string;
  usage: EvalUsageMetrics;
  error?: string;
}> {
  const { config, budget, cacheNamespace, systemPrompt, userPrompt, expectJson } = params;
  const cacheKey = computeCacheKey({
    cacheNamespace,
    provider: config.provider,
    baseUrl: String(config.baseUrl || "").trim().replace(/\/+$/, "").toLowerCase(),
    model: config.model,
    temperature: config.temperature,
    maxTokens: config.maxTokens,
    useArmor: config.useArmor,
    expectJson,
    systemPrompt,
    userPrompt,
  });
  const cacheFile = join(CACHE_DIR, `${cacheKey}.json`);

  if (config.useCache && existsSync(cacheFile)) {
    try {
      const hit = JSON.parse(readFileSync(cacheFile, "utf-8")) as {
        ok: boolean;
        cleanText: string;
        thinking: string;
        parsedJson: unknown | null;
        finishReason?: string;
        usage: EvalUsageMetrics;
        error?: string;
      };
      return { ...hit, usage: { ...hit.usage, cached: true } };
    } catch {
      // ignore corrupt cache file
    }
  }

  if (budget.callsMade >= config.maxCalls) {
    return {
      ok: false,
      cleanText: "",
      thinking: "",
      parsedJson: null,
      usage: { estPromptTokens: estimateTokens(systemPrompt + userPrompt), estCompletionTokens: 0, durationMs: 0 },
      error: `已达 --max-calls=${config.maxCalls} 安全上限，中止调用`,
    };
  }
  if (budget.estUsdSpent >= config.budgetUsd) {
    return {
      ok: false,
      cleanText: "",
      thinking: "",
      parsedJson: null,
      usage: { estPromptTokens: estimateTokens(systemPrompt + userPrompt), estCompletionTokens: 0, durationMs: 0 },
      error: `已达 --budget-usd=$${config.budgetUsd.toFixed(4)} 成本上限，中止调用`,
    };
  }

  const baseDefaults = createDefaultApiSettings().brain;
  const profile: ApiProfile = {
    ...baseDefaults,
    provider: config.provider,
    baseUrl: config.baseUrl,
    apiKey: config.apiKey,
    model: config.model,
    temperature: config.temperature,
    maxTokens: config.maxTokens,
    proxyMode: "direct",
    antiRefusalMode: config.useArmor ? "tool_armor" : "off",
  };

  let capturedRawUsage: ReturnType<typeof extractRawUsageFromBody> = {};
  const spyFetch: typeof fetch = async (input, init) => {
    const res = await fetch(input, init);
    const cloned = res.clone();
    try {
      const text = await cloned.text();
      capturedRawUsage = extractRawUsageFromBody(text);
    } catch {
      // ignore stream/body peek failure
    }
    return res;
  };

  budget.callsMade += 1;
  const callRes = await callLlmApi({
    profile,
    systemPrompt,
    userPrompt,
    expectJson,
    fetchImpl: spyFetch,
  });

  const promptTok = capturedRawUsage.promptTokens ?? callRes.estPromptTokens;
  const compTok = capturedRawUsage.completionTokens ?? callRes.estCompletionTokens;
  budget.estUsdSpent +=
    (promptTok / 1_000_000) * config.estInputUsdPer1M +
    (compTok / 1_000_000) * config.estOutputUsdPer1M;

  const out = {
    ok: callRes.ok,
    cleanText: callRes.cleanText,
    thinking: callRes.thinking,
    parsedJson: callRes.parsedJson,
    finishReason: callRes.finishReason,
    usage: {
      estPromptTokens: callRes.estPromptTokens,
      estCompletionTokens: callRes.estCompletionTokens,
      actualPromptTokens: capturedRawUsage.promptTokens,
      actualCompletionTokens: capturedRawUsage.completionTokens,
      actualReasoningTokens: capturedRawUsage.reasoningTokens,
      totalTokens: capturedRawUsage.totalTokens,
      durationMs: callRes.durationMs,
      cached: false,
      actualModel: capturedRawUsage.actualModel || "unknown",
    },
    error: callRes.error,
  };

  if (config.useCache && callRes.ok) {
    mkdirSync(CACHE_DIR, { recursive: true });
    writeFileSync(cacheFile, JSON.stringify(out, null, 2), "utf-8");
  }

  return out;
}

export function validateLiveSyncPayload(
  rawParsed: unknown,
  finishReason?: string
): { valid: boolean; sanitized: SyncCheckResult | null; reason?: string } {
  const res = validateAndSanitizeSyncResult(rawParsed, { finishReason });
  return { valid: res.ok, sanitized: res.ok ? res.value || null : null, reason: res.reason };
}

export function parseAndValidateBrainOutput(
  cleanText: string,
  state: NdeV5State,
  isInit: boolean,
  finishReason?: string
): {
  valid: boolean;
  payload: BrainUpdatePayload | null;
  reason?: string;
} {
  const payload = parseBrainProseOutput(cleanText);
  const check = validateBrainCommitPayload(payload, {
    finishReason,
    isInit,
    existingBackstageVault: state.macro.backstageVault,
  });
  return { valid: check.ok, payload, reason: check.reason };
}

export function compileSnapshotD0(
  snapshot: EvalSnapshot,
  extra?: { latestUserInput?: string; hasExplicitDirectorNote?: boolean }
) {
  return compileAdvisoryCompass(snapshot.state, {
    d0PressureMode: snapshot.options?.d0PressureMode ?? "auto",
    d0RespectClimaxBlank: snapshot.options?.d0RespectClimaxBlank ?? true,
    d0MaxPlotSparks: snapshot.options?.d0MaxPlotSparks ?? 1,
    rhythmProfile: snapshot.options?.rhythmProfile,
    narrativeProfile: snapshot.options?.narrativeProfile,
    latestUserInput: extra?.latestUserInput ?? snapshot.ctx?.latestUserText,
    hasExplicitDirectorNote: extra?.hasExplicitDirectorNote,
  });
}
