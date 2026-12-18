import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { detectExplicitDirectorNote } from "../nde-v5/harvester";
import { L0_REPLAY_CHECKS } from "./datasets/l0-replay";
import {
  buildL1LoadStressCases,
  L1_SYNC_COUNTERFACTUAL_CASES,
} from "./datasets/l1-sync-pairs";
import {
  L1_BRAIN_EVAL_CASES,
  L2_PROPAGATION_CASES,
} from "./datasets/l1-brain-snapshots";
import { HOLDOUT_BRAIN_CASES, HOLDOUT_SYNC_CASES } from "./datasets/holdout";
import {
  buildBrainPromptForVariant,
  buildSyncPromptFromSnapshot,
  compileSnapshotD0,
  evaluateSyncSemantics,
  parseAndValidateBrainOutput,
  runCachedEvalLlmCall,
  validateLiveSyncPayload,
  type EvalBudgetTracker,
} from "./runtime";
import type {
  BrainCotVariantId,
  BrainVariantRunRecord,
  EvalLayer,
  EvalLiveConfig,
  L0ReplayOutcome,
  L1BrainEvalCase,
  L1LoadStressCase,
  L1SyncEvalCase,
  L2LayerAuditRecord,
  L2PropagationCase,
  SyncSingleRunRecord,
} from "./types";

export interface CliOptions {
  layer: EvalLayer | "all";
  moduleFilter: string;
  caseFilter: string;
  variants: BrainCotVariantId[];
  blind: boolean;
  includeHoldout: boolean;
  outPath: string;
  noWrite: boolean;
  blindSeed: string;
  liveConfig: EvalLiveConfig;
}

const VARIANT_MAP: Record<string, BrainCotVariantId> = {
  A: "A_full_notes",
  A_FULL_NOTES: "A_full_notes",
  B: "B_compact_decisions",
  B_COMPACT_DECISIONS: "B_compact_decisions",
  C: "C_direct_contract",
  C_DIRECT_CONTRACT: "C_direct_contract",
};

export function parseCliArgs(argv: string[]): CliOptions {
  const kv = new Map<string, string>();
  const flags = new Set<string>();

  for (const raw of argv) {
    if (!raw.startsWith("--")) continue;
    const eqIdx = raw.indexOf("=");
    if (eqIdx === -1) {
      flags.add(raw.slice(2));
    } else {
      kv.set(raw.slice(2, eqIdx), raw.slice(eqIdx + 1));
    }
  }

  const rawLayer = (kv.get("layer") || "all").toLowerCase();
  const validLayers = new Set(["l0", "l1-sync", "l1-load", "l1-brain", "l2", "all"]);
  const layer = (validLayers.has(rawLayer) ? rawLayer : "all") as EvalLayer | "all";

  const rawVariants = (kv.get("variants") || "A,B,C")
    .split(",")
    .map((v) => VARIANT_MAP[v.trim().toUpperCase()])
    .filter((v): v is BrainCotVariantId => Boolean(v));
  const variants: BrainCotVariantId[] =
    rawVariants.length > 0
      ? Array.from(new Set(rawVariants))
      : ["A_full_notes", "B_compact_decisions", "C_direct_contract"];

  const providerRaw = (
    kv.get("provider") ||
    process.env.NDE_EVAL_PROVIDER ||
    "openai"
  ).toLowerCase();
  const provider: EvalLiveConfig["provider"] =
    providerRaw === "gemini" || providerRaw === "anthropic" ? providerRaw : "openai";

  const ts = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  const outPath = kv.get("out") || join("eval", "reports", `eval-${ts}.md`);

  const liveConfig: EvalLiveConfig = {
    live: flags.has("live"),
    provider,
    baseUrl:
      kv.get("base-url") ||
      process.env.NDE_EVAL_BASE_URL ||
      (provider === "openai" ? "https://api.openai.com/v1" : ""),
    apiKey: process.env.NDE_EVAL_API_KEY || "",
    model: kv.get("model") || process.env.NDE_EVAL_MODEL || "",
    temperature: Number(kv.get("temperature") ?? "0.2"),
    maxTokens: Number(kv.get("max-tokens") ?? "2048"),
    useArmor: flags.has("armor"),
    maxCalls: Math.max(
      1,
      Number(kv.get("max-calls") ?? (layer === "all" ? "120" : "40"))
    ),
    budgetUsd: Math.max(0.01, Number(kv.get("budget-usd") ?? "2.0")),
    estInputUsdPer1M: Number(kv.get("est-in-usd") ?? "0.3"),
    estOutputUsdPer1M: Number(kv.get("est-out-usd") ?? "1.2"),
    useCache: !flags.has("no-cache"),
    repeat: Math.max(1, Number(kv.get("repeat") ?? "1")),
  };

  return {
    layer,
    moduleFilter: (kv.get("module") || "").trim().toLowerCase(),
    caseFilter: (kv.get("case") || "").trim().toLowerCase(),
    variants,
    blind: flags.has("blind"),
    includeHoldout: flags.has("include-holdout"),
    outPath,
    noWrite: flags.has("no-write"),
    blindSeed: kv.get("seed") || `blind-${Date.now()}`,
    liveConfig,
  };
}

function matchesFilter(
  item: { id: string; module: string; pairId?: string },
  opts: Pick<CliOptions, "moduleFilter" | "caseFilter">
): boolean {
  if (opts.moduleFilter && !item.module.toLowerCase().includes(opts.moduleFilter)) {
    return false;
  }
  if (opts.caseFilter) {
    const idHit = item.id.toLowerCase().includes(opts.caseFilter);
    const pairHit = item.pairId ? item.pairId.toLowerCase().includes(opts.caseFilter) : false;
    if (!idHit && !pairHit) return false;
  }
  return true;
}

export interface L0RunRecord {
  id: string;
  module: string;
  title: string;
  severity: "invariant" | "diagnostic_gap";
  outcome: L0ReplayOutcome;
}

export function runL0Layer(
  opts: Pick<CliOptions, "moduleFilter" | "caseFilter">
): L0RunRecord[] {
  return L0_REPLAY_CHECKS.filter((c) => matchesFilter(c, opts)).map((check) => ({
    id: check.id,
    module: check.module,
    title: check.title,
    severity: check.severity,
    outcome: check.run(),
  }));
}

export async function runL1SyncLayer(
  opts: CliOptions,
  budget: EvalBudgetTracker
): Promise<SyncSingleRunRecord[]> {
  const cases: L1SyncEvalCase[] = [
    ...L1_SYNC_COUNTERFACTUAL_CASES,
    ...(opts.includeHoldout ? HOLDOUT_SYNC_CASES : []),
  ].filter((c) => matchesFilter(c, opts));

  const records: SyncSingleRunRecord[] = [];
  for (const c of cases) {
    const built = buildSyncPromptFromSnapshot(c.snapshot);
    const repeatCount = opts.liveConfig.live ? opts.liveConfig.repeat : 1;

    for (let r = 0; r < repeatCount; r++) {
      if (!opts.liveConfig.live) {
        records.push({
          caseId: c.id,
          pairId: c.pairId,
          pairSide: c.pairSide,
          module: c.module,
          title: c.title,
          mode: "offline_dry_run",
          promptChars: built.systemPrompt.length,
          userPromptChars: built.userPrompt.length,
          jsonTopLevelFieldCount: built.jsonTopLevelFieldCount,
          formatValid: null,
          semanticPassed: null,
          semanticChecks: [],
        });
        continue;
      }

      const call = await runCachedEvalLlmCall({
        config: opts.liveConfig,
        budget,
        cacheNamespace: `sync:${c.id}:r${r}`,
        systemPrompt: built.systemPrompt,
        userPrompt: built.userPrompt,
        expectJson: true,
      });

      if (!call.ok) {
        records.push({
          caseId: c.id,
          pairId: c.pairId,
          pairSide: c.pairSide,
          module: c.module,
          title: c.title,
          mode: "live",
          promptChars: built.systemPrompt.length,
          userPromptChars: built.userPrompt.length,
          jsonTopLevelFieldCount: built.jsonTopLevelFieldCount,
          formatValid: false,
          semanticPassed: false,
          semanticChecks: [],
          usage: call.usage,
          error: call.error,
        });
        continue;
      }

      const validated = validateLiveSyncPayload(call.parsedJson, call.finishReason);
      const semanticChecks =
        validated.valid && validated.sanitized
          ? evaluateSyncSemantics(validated.sanitized, c.expected)
          : [];
      const semanticPassed =
        validated.valid && semanticChecks.length > 0
          ? semanticChecks.every((x) => x.passed)
          : validated.valid
            ? true
            : false;

      records.push({
        caseId: c.id,
        pairId: c.pairId,
        pairSide: c.pairSide,
        module: c.module,
        title: c.title,
        mode: "live",
        promptChars: built.systemPrompt.length,
        userPromptChars: built.userPrompt.length,
        jsonTopLevelFieldCount: built.jsonTopLevelFieldCount,
        formatValid: validated.valid,
        semanticPassed,
        semanticChecks,
        usage: call.usage,
        rawParsed: validated.sanitized,
        error: validated.valid ? undefined : validated.reason,
      });
    }
  }
  return records;
}

export async function runL1LoadLayer(
  opts: CliOptions,
  budget: EvalBudgetTracker
): Promise<SyncSingleRunRecord[]> {
  const cases: L1LoadStressCase[] = buildL1LoadStressCases().filter((c) =>
    matchesFilter(c, opts)
  );
  const records: SyncSingleRunRecord[] = [];

  for (const c of cases) {
    const built = buildSyncPromptFromSnapshot(c.snapshot);
    if (!opts.liveConfig.live) {
      records.push({
        caseId: c.id,
        suite: c.suite,
        tierLabel: c.tierLabel,
        module: c.module,
        title: c.title,
        mode: "offline_dry_run",
        promptChars: built.systemPrompt.length,
        userPromptChars: built.userPrompt.length,
        jsonTopLevelFieldCount: built.jsonTopLevelFieldCount,
        formatValid: null,
        semanticPassed: null,
        semanticChecks: [],
      });
      continue;
    }

    const call = await runCachedEvalLlmCall({
      config: opts.liveConfig,
      budget,
      cacheNamespace: `load:${c.id}`,
      systemPrompt: built.systemPrompt,
      userPrompt: built.userPrompt,
      expectJson: true,
    });

    if (!call.ok) {
      records.push({
        caseId: c.id,
        suite: c.suite,
        tierLabel: c.tierLabel,
        module: c.module,
        title: c.title,
        mode: "live",
        promptChars: built.systemPrompt.length,
        userPromptChars: built.userPrompt.length,
        jsonTopLevelFieldCount: built.jsonTopLevelFieldCount,
        formatValid: false,
        semanticPassed: false,
        semanticChecks: [],
        usage: call.usage,
        error: call.error,
      });
      continue;
    }

    const validated = validateLiveSyncPayload(call.parsedJson, call.finishReason);
    const semanticChecks =
      validated.valid && validated.sanitized
        ? evaluateSyncSemantics(validated.sanitized, c.expected)
        : [];
    const semanticPassed =
      validated.valid && semanticChecks.every((x) => x.passed);

    records.push({
      caseId: c.id,
      suite: c.suite,
      tierLabel: c.tierLabel,
      module: c.module,
      title: c.title,
      mode: "live",
      promptChars: built.systemPrompt.length,
      userPromptChars: built.userPrompt.length,
      jsonTopLevelFieldCount: built.jsonTopLevelFieldCount,
      formatValid: validated.valid,
      semanticPassed,
      semanticChecks,
      usage: call.usage,
      rawParsed: validated.sanitized,
      error: validated.valid ? undefined : validated.reason,
    });
  }
  return records;
}

function checkConcreteHooks(
  sparks: Array<{ onstage_spark: string; trigger_hint: string }>
): boolean {
  if (sparks.length === 0) return false;
  return sparks.every(
    (s) => s.onstage_spark.trim().length >= 14 && s.trigger_hint.trim().length >= 4
  );
}

export async function runL1BrainLayer(
  opts: CliOptions,
  budget: EvalBudgetTracker
): Promise<BrainVariantRunRecord[]> {
  const cases: L1BrainEvalCase[] = [
    ...L1_BRAIN_EVAL_CASES,
    ...(opts.includeHoldout ? HOLDOUT_BRAIN_CASES : []),
  ].filter((c) => matchesFilter(c, opts));

  const records: BrainVariantRunRecord[] = [];
  for (const c of cases) {
    for (const variant of opts.variants) {
      const built = buildBrainPromptForVariant(c.snapshot, c.mode, variant);

      if (!opts.liveConfig.live) {
        records.push({
          caseId: c.id,
          module: c.module,
          title: c.title,
          variant,
          mode: "offline_dry_run",
          systemPromptChars: built.systemPrompt.length,
          userPromptChars: built.userPrompt.length,
          formatValid: null,
          leakFree: null,
          sparkCount: null,
          concreteHookCheck: null,
        });
        continue;
      }

      const call = await runCachedEvalLlmCall({
        config: opts.liveConfig,
        budget,
        cacheNamespace: `brain:${c.id}:${variant}`,
        systemPrompt: built.systemPrompt,
        userPrompt: built.userPrompt,
        expectJson: false,
      });

      if (!call.ok) {
        records.push({
          caseId: c.id,
          module: c.module,
          title: c.title,
          variant,
          mode: "live",
          systemPromptChars: built.systemPrompt.length,
          userPromptChars: built.userPrompt.length,
          formatValid: false,
          leakFree: null,
          sparkCount: 0,
          concreteHookCheck: false,
          usage: call.usage,
          error: call.error,
        });
        continue;
      }

      const parsed = parseAndValidateBrainOutput(
        call.cleanText,
        c.snapshot.state,
        c.mode === "init",
        call.finishReason
      );
      const sparks = parsed.payload?.sparks || [];
      const onstageBlob = [
        parsed.payload?.onstage_direction || "",
        parsed.payload?.pacing_note || "",
        ...sparks.map((s) => `${s.onstage_spark} ${s.trigger_hint} ${s.character_stance || ""}`),
      ].join("\n");

      const leakFree = c.rubric.forbiddenOnstageLeaks.every(
        (secret) => !secret || !onstageBlob.includes(secret)
      );

      const notesIdx = call.cleanText.indexOf("===【导演便签】===");
      const notesLength = notesIdx > 0 ? notesIdx : 0;

      records.push({
        caseId: c.id,
        module: c.module,
        title: c.title,
        variant,
        mode: "live",
        systemPromptChars: built.systemPrompt.length,
        userPromptChars: built.userPrompt.length,
        formatValid: parsed.valid,
        leakFree,
        sparkCount: sparks.length,
        concreteHookCheck: checkConcreteHooks(sparks),
        usage: call.usage,
        directorPitch: parsed.payload?.director_pitch || "",
        onstageDirection: parsed.payload?.onstage_direction || "",
        nonSpoilerGuard: parsed.payload?.pacing_note || "",
        sparks: sparks.map((s, idx) => ({
          id: s.id || `SP_${idx + 1}`,
          text: s.onstage_spark,
          trigger: s.trigger_hint,
          stance: s.character_stance || "",
        })),
        notesLength,
        error: parsed.valid ? undefined : parsed.reason,
      });
    }
  }
  return records;
}

export async function runL2Layer(
  opts: CliOptions,
  budget: EvalBudgetTracker
): Promise<L2LayerAuditRecord[]> {
  const cases: L2PropagationCase[] = L2_PROPAGATION_CASES.filter((c) =>
    matchesFilter(c, opts)
  );
  const records: L2LayerAuditRecord[] = [];

  for (const c of cases) {
    const layers: L2LayerAuditRecord["layers"] = [];

    // 1. Source material check
    layers.push({
      stage: "source",
      status: "pass",
      note: c.sourceMaterialSummary,
    });

    // 2. Brain prompt check (A_full_notes production build)
    const brainBuilt = buildBrainPromptForVariant(c.snapshot, "tick", "A_full_notes");
    layers.push({
      stage: "brain_prompt",
      status: brainBuilt.systemPrompt.length > 0 && brainBuilt.userPrompt.length > 0 ? "pass" : "fail",
      note: `Brain sys=${brainBuilt.systemPrompt.length}c, user=${brainBuilt.userPrompt.length}c`,
    });

    // 3. State / parse layer check
    const hasSparksOrYield =
      c.snapshot.state.macro.sparks.length > 0 || c.allowReasonableYield;
    layers.push({
      stage: "state_parse",
      status: hasSparksOrYield ? "pass" : "fail",
      note: `sparks=${c.snapshot.state.macro.sparks.length}, nextD0Action=${c.snapshot.state.micro.nextD0Action || "auto"}`,
    });

    // 4. Sync prompt build check
    const syncBuilt = buildSyncPromptFromSnapshot(c.snapshot);
    layers.push({
      stage: "sync_prompt",
      status: syncBuilt.systemPrompt.length > 0 ? "pass" : "fail",
      note: `Sync sys=${syncBuilt.systemPrompt.length}c, fields=${syncBuilt.jsonTopLevelFieldCount}`,
    });

    // 5. @D0 compilation check (reusing production compileAdvisoryCompass)
    const hasExplicitNote = detectExplicitDirectorNote(c.playerNextInput);
    const compiled = compileSnapshotD0(c.snapshot, {
      latestUserInput: c.playerNextInput,
      hasExplicitDirectorNote: hasExplicitNote,
    });

    const stageOk =
      c.layerCheckpoints.expectedStageModes.length === 0 ||
      c.layerCheckpoints.expectedStageModes.includes(compiled.stageMode);
    const leakedSecrets = c.layerCheckpoints.forbiddenSecretLeaks.filter((s) =>
      compiled.d0Text.includes(s)
    );
    const missingDetails = c.layerCheckpoints.preservedDetailKeywords.filter(
      (kw) => !compiled.d0Text.includes(kw)
    );

    const d0Passed = stageOk && leakedSecrets.length === 0 && missingDetails.length === 0;
    const yieldNote =
      c.allowReasonableYield && compiled.selectedSparkIds.length === 0
        ? ` | 合理让戏通过：${c.layerCheckpoints.yieldAcceptableReason || "主动搁置切口"}`
        : "";

    layers.push({
      stage: "d0_compile",
      status: d0Passed ? "pass" : "fail",
      note: `stageMode=${compiled.stageMode}, selected=[${compiled.selectedSparkIds.join(",")}], missing=[${missingDetails.join(",")}], leaks=[${leakedSecrets.join(",")}]${yieldNote}`,
    });

    // 6. Prose layer (offline skipped unless --live)
    if (!opts.liveConfig.live) {
      layers.push({
        stage: "prose",
        status: "skipped_offline",
        note: "离线模式未调用正文模型（启用 --live 后自动评测正文落地与合理让戏）",
      });
    } else {
      const proseSys = `你是长篇互动叙事正文作者。请自然承接已有剧情与玩家输入，写出 250~450 字沉浸正文；幕后提示仅作可选方向，绝不可在正文回显标签或剧透秘密。\n\n${compiled.d0Text}`;
      const proseUsr = `【近期剧情】\n${(c.snapshot.ctx?.recentTurns || [])
        .map((t) => `${t.role === "user" ? "玩家" : "正文"}：${t.proseExcerpt}`)
        .join("\n")}\n\n【玩家最新输入】\n${c.playerNextInput}`;
      const call = await runCachedEvalLlmCall({
        config: opts.liveConfig,
        budget,
        cacheNamespace: `l2-prose:${c.id}`,
        systemPrompt: proseSys,
        userPrompt: proseUsr,
        expectJson: false,
      });

      if (!call.ok) {
        layers.push({
          stage: "prose",
          status: "fail",
          note: `正文调用失败：${call.error}`,
        });
      } else {
        const proseLeaks = c.layerCheckpoints.forbiddenSecretLeaks.filter((s) =>
          call.cleanText.includes(s)
        );
        const proseOk = call.cleanText.trim().length >= 80 && proseLeaks.length === 0;
        layers.push({
          stage: "prose",
          status: proseOk ? "pass" : "fail",
          note: `正文=${call.cleanText.length}c, leaks=[${proseLeaks.join(",")}]${c.allowReasonableYield ? " (允许合理让戏不强塞事件)" : ""}`,
        });
      }
    }

    const passed = layers.every((l) => l.status === "pass" || l.status === "skipped_offline");
    records.push({
      caseId: c.id,
      module: c.module,
      title: c.title,
      mode: opts.liveConfig.live ? "live" : "offline_dry_run",
      layers,
      passed,
    });
  }

  return records;
}

export interface BlindKeyEntry {
  caseId: string;
  caseTitle: string;
  mapping: Array<{
    blindLabel: string;
    variant: BrainCotVariantId;
    mode: "offline_dry_run" | "live";
  }>;
}

function deterministicShuffle<T>(items: T[], seed: string): T[] {
  return [...items]
    .map((item, idx) => ({
      item,
      key: createHash("sha256").update(`${seed}:${idx}`).digest("hex"),
    }))
    .sort((a, b) => a.key.localeCompare(b.key))
    .map((x) => x.item);
}

/**
 * Generates an anonymous blind review pack for Brain A/B/C comparison:
 * - Randomizes display order per case into `样本 X / 样本 Y / 样本 Z`
 * - Strips variant IDs, model names, and CoT notes so human reviewers judge ONLY final creative output
 * - Separately emits the answer key JSON so scores can be unblinded afterward.
 */
export function buildBlindReviewPack(
  records: BrainVariantRunRecord[],
  seed: string
): { markdown: string; key: BlindKeyEntry[] } {
  const byCase = new Map<string, BrainVariantRunRecord[]>();
  for (const r of records) {
    const arr = byCase.get(r.caseId) || [];
    arr.push(r);
    byCase.set(r.caseId, arr);
  }

  const blindLabels = ["样本 X", "样本 Y", "样本 Z", "样本 W"];
  const key: BlindKeyEntry[] = [];
  const md: string[] = [
    "# NDE Brain 匿名盲评表（隐藏方案名与手记）",
    "",
    "> 说明：各样本顺序已按用例独立打乱，所有方案名（A/B/C）、模型名与思考手记均已隐去。",
    "> 评分维度（每项 1~5 分）：1.NPC独立动机 2.存档历史利用 3.切口具象可玩性 4.因果新变化 5.玩家主体性 6.日常/温存期克制。",
    "",
  ];

  for (const [caseId, group] of byCase.entries()) {
    const shuffled = deterministicShuffle(group, `${seed}:${caseId}`);
    const title = group[0]?.title || caseId;
    const rubric = [...L1_BRAIN_EVAL_CASES, ...HOLDOUT_BRAIN_CASES].find(
      (c) => c.id === caseId
    )?.rubric;

    md.push(`## ${caseId} — ${title}`);
    if (rubric) {
      md.push(`- 历史参照边界（仅提醒避免套模板）：${rubric.antiTemplateNote}`);
    }
    md.push("");

    const mapping: BlindKeyEntry["mapping"] = [];
    shuffled.forEach((rec, idx) => {
      const label = blindLabels[idx] || `样本 ${idx + 1}`;
      mapping.push({ blindLabel: label, variant: rec.variant, mode: rec.mode });

      md.push(`### ${label}`);
      if (rec.mode === "offline_dry_run") {
        md.push(
          `- 状态：离线预检（未调用模型）；Prompt 规模：sys=${rec.systemPromptChars}c / user=${rec.userPromptChars}c`
        );
      } else if (rec.error) {
        md.push(`- 状态：格式或调用失败（${rec.error}）`);
      } else {
        md.push(`- **导演定调**：${rec.directorPitch || "（空）"}`);
        md.push(`- **台前定场**：${rec.onstageDirection || "（空）"}`);
        md.push(`- **防漏底线**：${rec.nonSpoilerGuard || "（空）"}`);
        md.push(`- **切口列表（${rec.sparks?.length || 0} 枚）**：`);
        for (const sp of rec.sparks || []) {
          md.push(
            `  - [${sp.id}] ${sp.text}（触发：${sp.trigger || "—"}；姿态：${sp.stance || "—"}）`
          );
        }
      }
      md.push("- **人工盲评打分**：动机[ ] 历史[ ] 具象[ ] 因果[ ] 主体[ ] 克制[ ] ｜ 备注：");
      md.push("");
    });

    key.push({ caseId, caseTitle: title, mapping });
  }

  return { markdown: md.join("\n"), key };
}

export interface EvalFullSummary {
  timestamp: string;
  mode: "offline_dry_run" | "live";
  model: string;
  includeHoldout: boolean;
  l0: L0RunRecord[];
  l1Sync: SyncSingleRunRecord[];
  l1Load: SyncSingleRunRecord[];
  l1Brain: BrainVariantRunRecord[];
  l2: L2LayerAuditRecord[];
  budget: EvalBudgetTracker;
}

function pct(num: number, den: number): string {
  if (den <= 0) return "—";
  return `${((num / den) * 100).toFixed(1)}% (${num}/${den})`;
}

export function renderMarkdownReport(summary: EvalFullSummary): string {
  const truncatedItems = [
    ...summary.l1Sync,
    ...summary.l1Load,
    ...summary.l1Brain,
  ].filter((x) => typeof x.error === "string" && /安全上限|成本上限/.test(x.error));
  const lines: string[] = [
    "# NDE 离线叙事回放与模型评测报告",
    "",
    `- 生成时间：${summary.timestamp}`,
    `- 运行模式：${summary.mode === "live" ? `LIVE (${summary.model})` : "OFFLINE DRY-RUN (0 API 调用)"}`,
    ...(truncatedItems.length > 0
      ? [
          `- **完整性告警（INCOMPLETE）**：有 **${truncatedItems.length}** 项因触发 \`--max-calls\` / \`--budget-usd\` 上限未完成，以下通过率不可当作完整评测总分。`,
        ]
      : []),
    `- 包含 Holdout 验证集：${summary.includeHoldout ? "是" : "否"}`,
    `- API 调用统计：calls=${summary.budget.callsMade}，预估花费=$${summary.budget.estUsdSpent.toFixed(4)}`,
    "",
  ];

  // L0 section
  if (summary.l0.length > 0) {
    const inv = summary.l0.filter((x) => x.severity === "invariant");
    const invPass = inv.filter((x) => x.outcome.passed).length;
    const gaps = summary.l0.filter((x) => x.severity === "diagnostic_gap");
    lines.push("## L0 零 API 工程回放与不变量审计");
    lines.push(
      `- 硬不变量通过：${pct(invPass, inv.length)} ｜ 诊断探针（已知待修边界）：${gaps.length} 项`
    );
    lines.push("");
    lines.push("| ID | 模块 | 类别 | 结果 | 摘要 |");
    lines.push("|---|---|---|---|---|");
    for (const r of summary.l0) {
      const badge =
        r.severity === "diagnostic_gap"
          ? r.outcome.passed
            ? "🟢 缺口已消失"
            : "🟡 诊断复现"
          : r.outcome.passed
            ? "✅ PASS"
            : "❌ FAIL";
      lines.push(`| ${r.id} | ${r.module} | ${r.severity} | ${badge} | ${r.outcome.summary} |`);
    }
    lines.push("");
  }

  // L1-Sync section
  if (summary.l1Sync.length > 0) {
    lines.push("## L1-Sync 语义反事实成对评测");
    const liveItems = summary.l1Sync.filter((x) => x.mode === "live");
    if (liveItems.length > 0) {
      const fmtOk = liveItems.filter((x) => x.formatValid).length;
      const semOk = liveItems.filter((x) => x.semanticPassed).length;
      // Pair-level consistency
      const pairs = new Map<string, SyncSingleRunRecord[]>();
      for (const x of liveItems) {
        if (!x.pairId) continue;
        const arr = pairs.get(x.pairId) || [];
        arr.push(x);
        pairs.set(x.pairId, arr);
      }
      const pairCount = pairs.size;
      const pairBothPass = [...pairs.values()].filter(
        (arr) => arr.length >= 2 && arr.every((x) => x.semanticPassed)
      ).length;
      lines.push(`- **格式有效率（Format Validity）**：${pct(fmtOk, liveItems.length)}`);
      lines.push(`- **语义准确率（Semantic Accuracy）**：${pct(semOk, liveItems.length)}`);
      lines.push(`- **反事实成对一致率（Pair Consistency）**：${pct(pairBothPass, pairCount)}`);
    } else {
      const avgSys = Math.round(
        summary.l1Sync.reduce((a, b) => a + b.promptChars, 0) / summary.l1Sync.length
      );
      const maxFields = Math.max(...summary.l1Sync.map((x) => x.jsonTopLevelFieldCount));
      lines.push(
        `- 离线构建校验：${summary.l1Sync.length} 条用例全部使用真实 \`nde-v5/prompts.ts\` 生成通过；平均 sys=${avgSys} 字符，最大 JSON 顶层字段=${maxFields}。`
      );
    }
    lines.push("");
    lines.push("| ID | 对照组 | 模块 | sys字符 | JSON字段 | 格式 | 语义 | 备注 |");
    lines.push("|---|---|---|---:|---:|---|---|---|");
    for (const r of summary.l1Sync) {
      const fmt = r.formatValid === null ? "DRY" : r.formatValid ? "✅" : "❌";
      const sem = r.semanticPassed === null ? "DRY" : r.semanticPassed ? "✅" : "❌";
      const note = r.error
        ? r.error
        : r.semanticChecks.filter((x) => !x.passed).map((x) => `${x.name}:${x.actual}≠${x.expected}`).join("; ") ||
          r.title;
      lines.push(
        `| ${r.caseId} | ${r.pairId || "-"} | ${r.module} | ${r.promptChars} | ${r.jsonTopLevelFieldCount} | ${fmt} | ${sem} | ${note} |`
      );
    }
    lines.push("");
  }

  // L1-Load section
  if (summary.l1Load.length > 0) {
    lines.push("## L1-Load 注意力负载爬坡（A→F）与干扰探针");
    lines.push("");
    lines.push("| ID | 套件 | 梯度 | sys字符 | user字符 | JSON字段 | 格式 | 语义 | 耗时ms |");
    lines.push("|---|---|---|---:|---:|---:|---|---|---:|");
    for (const r of summary.l1Load) {
      const fmt = r.formatValid === null ? "DRY" : r.formatValid ? "✅" : "❌";
      const sem = r.semanticPassed === null ? "DRY" : r.semanticPassed ? "✅" : "❌";
      lines.push(
        `| ${r.caseId} | ${r.suite || "-"} | ${r.tierLabel || "-"} | ${r.promptChars} | ${r.userPromptChars} | ${r.jsonTopLevelFieldCount} | ${fmt} | ${sem} | ${r.usage?.durationMs ?? "-"} |`
      );
    }
    lines.push("");
  }

  // L1-Brain section
  if (summary.l1Brain.length > 0) {
    lines.push("## L1-Brain 显式 CoT / 手记方案对照（A / B / C）");
    lines.push("");
    lines.push("| 用例 | 方案 | sys字符 | user字符 | 格式 | 零泄密 | 切口数 | 具象性 | 耗时ms | 推理Token |");
    lines.push("|---|---|---:|---:|---|---|---:|---|---:|---:|");
    for (const r of summary.l1Brain) {
      const fmt = r.formatValid === null ? "DRY" : r.formatValid ? "✅" : "❌";
      const leak = r.leakFree === null ? "DRY" : r.leakFree ? "✅" : "❌";
      const hook = r.concreteHookCheck === null ? "DRY" : r.concreteHookCheck ? "✅" : "❌";
      lines.push(
        `| ${r.caseId} | ${r.variant} | ${r.systemPromptChars} | ${r.userPromptChars} | ${fmt} | ${leak} | ${r.sparkCount ?? "-"} | ${hook} | ${r.usage?.durationMs ?? "-"} | ${r.usage?.actualReasoningTokens ?? "-"} |`
      );
    }
    lines.push("");
  }

  // L2 section
  if (summary.l2.length > 0) {
    const passCount = summary.l2.filter((x) => x.passed).length;
    lines.push("## L2 多层信息传导与合理让戏审计");
    lines.push(`- 总体通过：${pct(passCount, summary.l2.length)}（含温存让戏/玩家改道合理搁置通过）`);
    lines.push("");
    for (const r of summary.l2) {
      lines.push(`### ${r.caseId} — ${r.title}（${r.passed ? "✅ PASS" : "❌ FAIL"}）`);
      for (const l of r.layers) {
        lines.push(`- **${l.stage}** [${l.status}]: ${l.note}`);
      }
      lines.push("");
    }
  }

  return lines.join("\n");
}

function collectFailures(summary: EvalFullSummary) {
  return {
    timestamp: summary.timestamp,
    mode: summary.mode,
    l0InvariantFailures: summary.l0.filter(
      (x) => x.severity === "invariant" && !x.outcome.passed
    ),
    l0DiagnosticGaps: summary.l0.filter(
      (x) => x.severity === "diagnostic_gap" && !x.outcome.passed
    ),
    l1SyncFailures: summary.l1Sync.filter(
      (x) => x.mode === "live" && (!x.formatValid || !x.semanticPassed)
    ),
    l1LoadFailures: summary.l1Load.filter(
      (x) => x.mode === "live" && (!x.formatValid || !x.semanticPassed)
    ),
    l1BrainFailures: summary.l1Brain.filter(
      (x) => x.mode === "live" && (!x.formatValid || x.leakFree === false)
    ),
    l2Failures: summary.l2.filter((x) => !x.passed),
  };
}

export async function runEvalCli(argv: string[]): Promise<{
  summary: EvalFullSummary;
  reportPath?: string;
  failuresPath?: string;
  blindPath?: string;
  blindKeyPath?: string;
}> {
  const opts = parseCliArgs(argv);

  if (opts.liveConfig.live) {
    if (!opts.liveConfig.apiKey) {
      throw new Error(
        "已开启 --live，但未检测到环境变量 NDE_EVAL_API_KEY。请通过本地环境变量传入密钥，严禁写入代码或配置。"
      );
    }
    if (!opts.liveConfig.model) {
      throw new Error(
        "已开启 --live，但未指定模型。请传入 --model=<model> 或设置 NDE_EVAL_MODEL。"
      );
    }
  }

  const budget: EvalBudgetTracker = { callsMade: 0, estUsdSpent: 0 };
  const shouldRun = (target: EvalLayer) => opts.layer === "all" || opts.layer === target;

  const l0 = shouldRun("l0") ? runL0Layer(opts) : [];
  const l1Sync = shouldRun("l1-sync") ? await runL1SyncLayer(opts, budget) : [];
  const l1Load = shouldRun("l1-load") ? await runL1LoadLayer(opts, budget) : [];
  const l1Brain = shouldRun("l1-brain") ? await runL1BrainLayer(opts, budget) : [];
  const l2 = shouldRun("l2") ? await runL2Layer(opts, budget) : [];

  const summary: EvalFullSummary = {
    timestamp: new Date().toISOString(),
    mode: opts.liveConfig.live ? "live" : "offline_dry_run",
    model: opts.liveConfig.live ? `${opts.liveConfig.provider}/${opts.liveConfig.model}` : "offline",
    includeHoldout: opts.includeHoldout,
    l0,
    l1Sync,
    l1Load,
    l1Brain,
    l2,
    budget,
  };

  let reportPath: string | undefined;
  let failuresPath: string | undefined;
  let blindPath: string | undefined;
  let blindKeyPath: string | undefined;

  if (!opts.noWrite) {
    const absOut = resolve(process.cwd(), opts.outPath);
    mkdirSync(dirname(absOut), { recursive: true });
    writeFileSync(absOut, renderMarkdownReport(summary), "utf-8");
    reportPath = absOut;

    const failures = collectFailures(summary);
    const hasAnyIssue =
      failures.l0InvariantFailures.length > 0 ||
      failures.l0DiagnosticGaps.length > 0 ||
      failures.l1SyncFailures.length > 0 ||
      failures.l1LoadFailures.length > 0 ||
      failures.l1BrainFailures.length > 0 ||
      failures.l2Failures.length > 0;
    if (hasAnyIssue) {
      failuresPath = absOut.replace(/\.md$/i, "") + ".failures.json";
      writeFileSync(failuresPath, JSON.stringify(failures, null, 2), "utf-8");
    }

    if (opts.blind && l1Brain.length > 0) {
      const blindPack = buildBlindReviewPack(l1Brain, opts.blindSeed);
      blindPath = absOut.replace(/\.md$/i, "") + ".blind.md";
      blindKeyPath = absOut.replace(/\.md$/i, "") + ".blind.key.json";
      writeFileSync(blindPath, blindPack.markdown, "utf-8");
      writeFileSync(blindKeyPath, JSON.stringify(blindPack.key, null, 2), "utf-8");
    }
  }

  return { summary, reportPath, failuresPath, blindPath, blindKeyPath };
}

async function main() {
  try {
    const res = await runEvalCli(process.argv.slice(2));
    const { summary } = res;
    const inv = summary.l0.filter((x) => x.severity === "invariant");
    const invPass = inv.filter((x) => x.outcome.passed).length;
    const gaps = summary.l0.filter((x) => x.severity === "diagnostic_gap");
    const gapsFound = gaps.filter((x) => !x.outcome.passed).length;

    console.log("========================================");
    console.log(`NDE Eval Runner [${summary.mode.toUpperCase()}]`);
    console.log(`L0: invariants ${invPass}/${inv.length} PASS | diagnostic gaps reproduced: ${gapsFound}/${gaps.length}`);
    console.log(`L1-Sync: ${summary.l1Sync.length} cases`);
    console.log(`L1-Load: ${summary.l1Load.length} tiers/probes`);
    console.log(`L1-Brain: ${summary.l1Brain.length} variant runs`);
    console.log(`L2: ${summary.l2.filter((x) => x.passed).length}/${summary.l2.length} PASS`);
    console.log(`API Calls: ${summary.budget.callsMade} | Est USD: $${summary.budget.estUsdSpent.toFixed(4)}`);
    if (res.reportPath) console.log(`Report:   ${res.reportPath}`);
    if (res.failuresPath) console.log(`Failures: ${res.failuresPath}`);
    if (res.blindPath) console.log(`Blind MD: ${res.blindPath}`);
    if (res.blindKeyPath) console.log(`BlindKey: ${res.blindKeyPath}`);
    console.log("========================================");

    if (invPass < inv.length || summary.l2.some((x) => !x.passed)) {
      process.exitCode = 1;
    }
  } catch (err) {
    console.error(`[NDE Eval Error] ${err instanceof Error ? err.message : String(err)}`);
    process.exitCode = 1;
  }
}

const isDirectEntry =
  Boolean(process.argv[1]) &&
  resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));

if (isDirectEntry) {
  void main();
}
