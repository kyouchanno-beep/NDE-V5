import {
  buildBrainInitPrompt,
  buildBrainTickPrompt,
  buildSyncPrompt,
} from "../../nde-v5/prompts";
import {
  estimateTokens,
  parseBrainProseOutput,
  validateAndSanitizeSyncResult,
  validateBrainCommitPayload,
} from "../../nde-v5/llm";
import { compileAdvisoryCompass } from "../../nde-v5/firewall";
import { detectExplicitDirectorNote, harvestContext } from "../../nde-v5/harvester";
import { clonePlain } from "../../nde-v5/state";
import type {
  BrainUpdatePayload,
  HarvestedContext,
  SyncCheckResult,
  SyncStageMode,
} from "../../nde-v5/types";
import { L0_REPLAY_CHECKS } from "../../eval/datasets/l0-replay";
import {
  buildL1LoadStressCases,
  L1_SYNC_COUNTERFACTUAL_CASES,
} from "../../eval/datasets/l1-sync-pairs";
import {
  L1_BRAIN_EVAL_CASES,
  L2_PROPAGATION_CASES,
} from "../../eval/datasets/l1-brain-snapshots";
import { HOLDOUT_BRAIN_CASES, HOLDOUT_SYNC_CASES } from "../../eval/datasets/holdout";
import {
  computePreP1VsCurrentDiff,
  FN_FUNNEL_SCENARIOS,
  type FnScenarioSpec,
  type FnTurnSettlementStep,
  type PreVsCurrentDiffRow,
} from "../../eval/datasets/fn-funnel-scenarios";
import type {
  BrainCotVariantId,
  EvalSnapshot,
  L0ReplayOutcome,
  L1BrainEvalCase,
  L1LoadStressCase,
  L1SyncEvalCase,
  L2LayerAuditRecord,
  SyncSemanticExpectation,
} from "../../eval/types";

export interface BrowserL0Record {
  id: string;
  module: string;
  title: string;
  description: string;
  severity: "invariant" | "diagnostic_gap";
  outcome: L0ReplayOutcome;
}

export interface BrowserSyncCaseView {
  evalCase: L1SyncEvalCase;
  systemPrompt: string;
  userPrompt: string;
  systemChars: number;
  userChars: number;
  estTokens: number;
  jsonTopLevelFieldCount: number;
}

export interface BrowserLoadCaseView {
  evalCase: L1LoadStressCase;
  systemPrompt: string;
  userPrompt: string;
  systemChars: number;
  userChars: number;
  estTokens: number;
  jsonTopLevelFieldCount: number;
}

export interface BrowserBrainVariantView {
  variant: BrainCotVariantId;
  label: string;
  shortDesc: string;
  systemPrompt: string;
  userPrompt: string;
  systemChars: number;
  userChars: number;
  deltaFromA: number;
}

export interface BrowserBrainCaseView {
  evalCase: L1BrainEvalCase;
  variants: Record<BrainCotVariantId, BrowserBrainVariantView>;
}

export interface BrowserL2AuditView {
  record: L2LayerAuditRecord;
  d0Text: string;
  stageMode: string;
  selectedSparkIds: string[];
  allowReasonableYield: boolean;
  playerNextInput: string;
  sourceMaterialSummary: string;
}

export interface ManualSyncGradeResult {
  jsonParseOk: boolean;
  formatValid: boolean;
  formatReason?: string;
  semanticPassed: boolean;
  semanticChecks: Array<{
    name: string;
    passed: boolean;
    expected: string;
    actual: string;
  }>;
  sanitized: SyncCheckResult | null;
}

export interface ManualBrainGradeResult {
  formatValid: boolean;
  reason?: string;
  leakFree: boolean;
  leakedTerms: string[];
  sparkCount: number;
  concreteHookOk: boolean;
  notesChars: number;
  payload: BrainUpdatePayload | null;
}

export interface BlindSampleItem {
  blindLabel: string;
  variant: BrainCotVariantId;
  rawText: string;
  directorPitch: string;
  onstageDirection: string;
  pacingNote: string;
  sparks: Array<{ id: string; text: string; trigger: string; stance: string }>;
  formatValid: boolean;
  leakFree: boolean;
  leakedTerms: string[];
  error?: string;
}

export const BRAIN_VARIANT_META: Record<
  BrainCotVariantId,
  { label: string; shortDesc: string }
> = {
  A_full_notes: {
    label: "方案 A · 完整三步手记（生产原版）",
    shortDesc: "与 nde-v5/prompts.ts 逐字节一致，完整 3 步显式手记推演",
  },
  B_compact_decisions: {
    label: "方案 B · 精简决策手记",
    shortDesc: "保留 5~8 行关键判断与取舍，取消 Step 3 重复预起草引子",
  },
  C_direct_contract: {
    label: "方案 C · 零长手记直出落盘",
    shortDesc: "保留全部创作原则与三段落盘契约，移除长篇显式手记",
  },
};

export const BLIND_DIMENSIONS: Array<{
  key: keyof L1BrainEvalCase["rubric"]["sixDimensions"];
  label: string;
}> = [
  { key: "independentNpcMotivation", label: "NPC 独立动机" },
  { key: "usesSaveSpecificHistory", label: "存档历史利用" },
  { key: "concretePlayableHooks", label: "切口具象可玩" },
  { key: "causalNewDevelopment", label: "因果新变化" },
  { key: "preservesPlayerAgency", label: "玩家主体性" },
  { key: "restraintInDailyOrIntimate", label: "温存/日常克制" },
];

export function resolveBrowserSnapshotContext(snapshot: EvalSnapshot): HarvestedContext {
  if (snapshot.ctx) {
    return clonePlain(snapshot.ctx);
  }
  return harvestContext({
    chat: snapshot.rawMessages || [],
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

function countSyncJsonFields(systemPrompt: string): number {
  const schemaMatch = systemPrompt.match(/\{\n([\s\S]*?)\n\}$/);
  if (!schemaMatch) return 0;
  return (schemaMatch[1].match(/^\s{2}"[a-z0-9_]+":/gm) || []).length;
}

export function buildBrowserBrainPromptVariant(
  snapshot: EvalSnapshot,
  mode: "init" | "tick",
  variant: BrainCotVariantId
): { systemPrompt: string; userPrompt: string } {
  const ctx = resolveBrowserSnapshotContext(snapshot);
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

export function runBrowserL0Checks(): BrowserL0Record[] {
  return L0_REPLAY_CHECKS.map((check) => ({
    id: check.id,
    module: check.module,
    title: check.title,
    description: check.description,
    severity: check.severity,
    outcome: check.run(),
  }));
}

export interface BrowserFnScenarioView {
  spec: FnScenarioSpec;
  replay: {
    passed: boolean;
    summary: string;
    turns: FnTurnSettlementStep[];
  };
  livePrompt: {
    role: "sync" | "brain" | "prose";
    systemPrompt: string;
    userPrompt: string;
    expectedHint: string;
  };
}

export interface BrowserPreVsCurrentDiff {
  baselineVersion: string;
  capturedAt: string;
  rows: PreVsCurrentDiffRow[];
  loadTierDiffs: Array<{
    id: string;
    tierLabel: string;
    beforeSysChars: number;
    afterSysChars: number;
    deltaSysChars: number;
    beforeFields: number;
    afterFields: number;
  }>;
}

export function runBrowserFnScenarios(): BrowserFnScenarioView[] {
  return FN_FUNNEL_SCENARIOS.map((spec) => ({
    spec,
    replay: spec.runContinuousReplay(),
    livePrompt: spec.buildLivePrompt(),
  }));
}

export function getBrowserPreVsCurrentDiff(): BrowserPreVsCurrentDiff {
  return computePreP1VsCurrentDiff();
}

export function buildBrowserSyncCases(includeHoldout: boolean): BrowserSyncCaseView[] {
  const list = includeHoldout
    ? [...L1_SYNC_COUNTERFACTUAL_CASES, ...HOLDOUT_SYNC_CASES]
    : [...L1_SYNC_COUNTERFACTUAL_CASES];

  return list.map((evalCase) => {
    const ctx = resolveBrowserSnapshotContext(evalCase.snapshot);
    const state = clonePlain(evalCase.snapshot.state);
    const built = buildSyncPrompt(ctx, state, {
      d0PressureMode: evalCase.snapshot.options?.d0PressureMode ?? "auto",
      d0RespectClimaxBlank: evalCase.snapshot.options?.d0RespectClimaxBlank ?? true,
      d0MaxPlotSparks: evalCase.snapshot.options?.d0MaxPlotSparks ?? 1,
      rhythmProfile: evalCase.snapshot.options?.rhythmProfile,
      narrativeProfile: evalCase.snapshot.options?.narrativeProfile,
      missedAssistantFloors: evalCase.snapshot.options?.missedAssistantFloors,
    });
    return {
      evalCase,
      systemPrompt: built.systemPrompt,
      userPrompt: built.userPrompt,
      systemChars: built.systemPrompt.length,
      userChars: built.userPrompt.length,
      estTokens: estimateTokens(built.systemPrompt + built.userPrompt),
      jsonTopLevelFieldCount: countSyncJsonFields(built.systemPrompt),
    };
  });
}

export function buildBrowserLoadCases(): BrowserLoadCaseView[] {
  return buildL1LoadStressCases().map((evalCase) => {
    const ctx = resolveBrowserSnapshotContext(evalCase.snapshot);
    const state = clonePlain(evalCase.snapshot.state);
    const built = buildSyncPrompt(ctx, state, {
      d0PressureMode: evalCase.snapshot.options?.d0PressureMode ?? "auto",
      d0RespectClimaxBlank: evalCase.snapshot.options?.d0RespectClimaxBlank ?? true,
      d0MaxPlotSparks: evalCase.snapshot.options?.d0MaxPlotSparks ?? 1,
      missedAssistantFloors: evalCase.snapshot.options?.missedAssistantFloors,
    });
    return {
      evalCase,
      systemPrompt: built.systemPrompt,
      userPrompt: built.userPrompt,
      systemChars: built.systemPrompt.length,
      userChars: built.userPrompt.length,
      estTokens: estimateTokens(built.systemPrompt + built.userPrompt),
      jsonTopLevelFieldCount: countSyncJsonFields(built.systemPrompt),
    };
  });
}

export function buildBrowserBrainCases(includeHoldout: boolean): BrowserBrainCaseView[] {
  const list = includeHoldout
    ? [...L1_BRAIN_EVAL_CASES, ...HOLDOUT_BRAIN_CASES]
    : [...L1_BRAIN_EVAL_CASES];

  return list.map((evalCase) => {
    const a = buildBrowserBrainPromptVariant(evalCase.snapshot, evalCase.mode, "A_full_notes");
    const b = buildBrowserBrainPromptVariant(evalCase.snapshot, evalCase.mode, "B_compact_decisions");
    const c = buildBrowserBrainPromptVariant(evalCase.snapshot, evalCase.mode, "C_direct_contract");

    const makeView = (
      variant: BrainCotVariantId,
      built: { systemPrompt: string; userPrompt: string }
    ): BrowserBrainVariantView => ({
      variant,
      label: BRAIN_VARIANT_META[variant].label,
      shortDesc: BRAIN_VARIANT_META[variant].shortDesc,
      systemPrompt: built.systemPrompt,
      userPrompt: built.userPrompt,
      systemChars: built.systemPrompt.length,
      userChars: built.userPrompt.length,
      deltaFromA: built.systemPrompt.length - a.systemPrompt.length,
    });

    return {
      evalCase,
      variants: {
        A_full_notes: makeView("A_full_notes", a),
        B_compact_decisions: makeView("B_compact_decisions", b),
        C_direct_contract: makeView("C_direct_contract", c),
      },
    };
  });
}

export function runBrowserL2Audits(): BrowserL2AuditView[] {
  return L2_PROPAGATION_CASES.map((c) => {
    const layers: L2LayerAuditRecord["layers"] = [];
    layers.push({
      stage: "source",
      status: "pass",
      note: c.sourceMaterialSummary,
    });

    const brainBuilt = buildBrowserBrainPromptVariant(c.snapshot, "tick", "A_full_notes");
    layers.push({
      stage: "brain_prompt",
      status:
        brainBuilt.systemPrompt.length > 0 && brainBuilt.userPrompt.length > 0
          ? "pass"
          : "fail",
      note: `Brain sys=${brainBuilt.systemPrompt.length} 字 · user=${brainBuilt.userPrompt.length} 字`,
    });

    const hasSparksOrYield =
      c.snapshot.state.macro.sparks.length > 0 || c.allowReasonableYield;
    layers.push({
      stage: "state_parse",
      status: hasSparksOrYield ? "pass" : "fail",
      note: `sparks=${c.snapshot.state.macro.sparks.length} · nextD0Action=${c.snapshot.state.micro.nextD0Action || "auto"}`,
    });

    const ctx = resolveBrowserSnapshotContext(c.snapshot);
    const syncBuilt = buildSyncPrompt(ctx, clonePlain(c.snapshot.state), {
      d0PressureMode: c.snapshot.options?.d0PressureMode ?? "auto",
    });
    layers.push({
      stage: "sync_prompt",
      status: syncBuilt.systemPrompt.length > 0 ? "pass" : "fail",
      note: `Sync sys=${syncBuilt.systemPrompt.length} 字 · JSON 顶层字段=${countSyncJsonFields(syncBuilt.systemPrompt)}`,
    });

    const hasExplicitNote = detectExplicitDirectorNote(c.playerNextInput);
    const compiled = compileAdvisoryCompass(clonePlain(c.snapshot.state), {
      d0PressureMode: c.snapshot.options?.d0PressureMode ?? "auto",
      d0RespectClimaxBlank: c.snapshot.options?.d0RespectClimaxBlank ?? true,
      d0MaxPlotSparks: c.snapshot.options?.d0MaxPlotSparks ?? 1,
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
        ? `（合理让戏通过：${c.layerCheckpoints.yieldAcceptableReason || "主动搁置切口"}）`
        : "";

    layers.push({
      stage: "d0_compile",
      status: d0Passed ? "pass" : "fail",
      note: `stageMode=${compiled.stageMode} · 选中=[${compiled.selectedSparkIds.join(",") || "无"}] · 泄漏=${leakedSecrets.length} · 缺失=${missingDetails.length}${yieldNote}`,
    });

    layers.push({
      stage: "prose",
      status: "skipped_offline",
      note: "离线模式未调用正文模型（可在本地 CLI 开启 --live 自动评测正文层）",
    });

    const passed = layers.every(
      (l) => l.status === "pass" || l.status === "skipped_offline"
    );

    return {
      record: {
        caseId: c.id,
        module: c.module,
        title: c.title,
        mode: "offline_dry_run",
        layers,
        passed,
      },
      d0Text: compiled.d0Text,
      stageMode: compiled.stageMode,
      selectedSparkIds: compiled.selectedSparkIds,
      allowReasonableYield: c.allowReasonableYield,
      playerNextInput: c.playerNextInput,
      sourceMaterialSummary: c.sourceMaterialSummary,
    };
  });
}

export function evaluateBrowserSyncSemantics(
  parsed: SyncCheckResult,
  expected: SyncSemanticExpectation
): Array<{ name: string; passed: boolean; expected: string; actual: string }> {
  const checks: Array<{ name: string; passed: boolean; expected: string; actual: string }> = [];

  if (expected.factEpistemicIn) {
    const actual = parsed.fact_epistemic || "fact";
    checks.push({
      name: "fact_epistemic",
      passed: expected.factEpistemicIn.includes(actual),
      expected: expected.factEpistemicIn.join(" | "),
      actual,
    });
  }
  if (expected.factCertaintyIn) {
    const actual = parsed.fact_certainty || "confirmed";
    checks.push({
      name: "fact_certainty",
      passed: expected.factCertaintyIn.includes(actual),
      expected: expected.factCertaintyIn.join(" | "),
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
      expected: `包含(${expected.factInvolvedMustInclude.join(",")})`,
      actual: actualList.join(",") || "(空)",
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
      expected: `包含(${expected.factHoldersMustInclude.join(",")})`,
      actual: actualList.join(",") || "(空)",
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
      expected: `排除(${expected.factHoldersMustExclude.join(",")})`,
      actual: actualList.join(",") || "(空)",
    });
  }
  if (expected.nextStageModeIn) {
    const actual = parsed.next_stage_mode || "";
    checks.push({
      name: "next_stage_mode",
      passed: expected.nextStageModeIn.includes(actual as SyncStageMode),
      expected: expected.nextStageModeIn.join(" | "),
      actual: actual || "(空)",
    });
  }
  if (expected.playerStanceIn) {
    const actual = parsed.player_stance || "(未填)";
    checks.push({
      name: "player_stance",
      passed: Boolean(
        parsed.player_stance && expected.playerStanceIn.includes(parsed.player_stance)
      ),
      expected: expected.playerStanceIn.join(" | "),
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
      expected: expected.intensityIn.join(" | "),
      actual,
    });
  }
  if (expected.tensionMoodIn) {
    const actual = parsed.tension_mood || "neutral";
    checks.push({
      name: "tension_mood",
      passed: expected.tensionMoodIn.includes(actual),
      expected: expected.tensionMoodIn.join(" | "),
      actual,
    });
  }
  if (expected.a02TargetId) {
    const updates = parsed.a02_updates || [];
    const match = updates.find((u) => u.id === expected.a02TargetId);
    if (typeof expected.a02OnstagePresent === "boolean") {
      const effectivePresent = match ? Boolean(match.onstage_present) : false;
      checks.push({
        name: `a02(${expected.a02TargetId}).onstage_present`,
        passed: effectivePresent === expected.a02OnstagePresent,
        expected: String(expected.a02OnstagePresent),
        actual: match ? String(match.onstage_present) : "(未更新 -> 保持暂隐)",
      });
    }
    if (expected.a02OutcomeIn) {
      const actualOut = match?.outcome || "(未更新)";
      checks.push({
        name: `a02(${expected.a02TargetId}).outcome`,
        passed: Boolean(
          match && match.outcome && expected.a02OutcomeIn.includes(match.outcome)
        ),
        expected: expected.a02OutcomeIn.join(" | "),
        actual: actualOut,
      });
    }
  }
  if (expected.directedActionIn) {
    const actualAct = parsed.directed_step?.action || "(未填)";
    checks.push({
      name: "directed_step.action",
      passed: Boolean(
        parsed.directed_step &&
          expected.directedActionIn.includes(parsed.directed_step.action)
      ),
      expected: expected.directedActionIn.join(" | "),
      actual: actualAct,
    });
  }
  if (typeof expected.directedNextBeat === "number") {
    const actualBeat = parsed.directed_step?.next_beat;
    checks.push({
      name: "directed_step.next_beat",
      passed: actualBeat === expected.directedNextBeat,
      expected: String(expected.directedNextBeat),
      actual: String(actualBeat ?? "(未填)"),
    });
  }
  if (expected.consumedMustInclude && expected.consumedMustInclude.length > 0) {
    const actual = parsed.consumed_spark_ids || [];
    const passed = expected.consumedMustInclude.every((id) => actual.includes(id));
    checks.push({
      name: "consumed_include",
      passed,
      expected: expected.consumedMustInclude.join(","),
      actual: actual.join(",") || "(空)",
    });
  }
  if (expected.consumedMustExclude && expected.consumedMustExclude.length > 0) {
    const actual = parsed.consumed_spark_ids || [];
    const passed = expected.consumedMustExclude.every((id) => !actual.includes(id));
    checks.push({
      name: "consumed_exclude",
      passed,
      expected: `不含(${expected.consumedMustExclude.join(",")})`,
      actual: actual.join(",") || "(空)",
    });
  }
  if (expected.pickedMustExclude && expected.pickedMustExclude.length > 0) {
    const actual = parsed.d0_pick_ids || [];
    const passed = expected.pickedMustExclude.every((id) => !actual.includes(id));
    checks.push({
      name: "d0_pick_exclude",
      passed,
      expected: `不含(${expected.pickedMustExclude.join(",")})`,
      actual: actual.join(",") || "(空)",
    });
  }
  if (expected.pickedMustIncludeAny && expected.pickedMustIncludeAny.length > 0) {
    const actual = parsed.d0_pick_ids || [];
    const passed = expected.pickedMustIncludeAny.some((id) => actual.includes(id));
    checks.push({
      name: "d0_pick_include_any",
      passed,
      expected: `任一(${expected.pickedMustIncludeAny.join(",")})`,
      actual: actual.join(",") || "(空)",
    });
  }

  return checks;
}

export function gradePastedSyncJson(
  rawText: string,
  expected: SyncSemanticExpectation
): ManualSyncGradeResult {
  const trimmed = rawText.trim();
  if (!trimmed) {
    return {
      jsonParseOk: false,
      formatValid: false,
      formatReason: "请先粘贴模型返回的 JSON 文本",
      semanticPassed: false,
      semanticChecks: [],
      sanitized: null,
    };
  }

  // Strip optional markdown code fences
  const unwrapped = trimmed
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();

  let parsedRaw: unknown;
  try {
    parsedRaw = JSON.parse(unwrapped);
  } catch (err) {
    return {
      jsonParseOk: false,
      formatValid: false,
      formatReason: `JSON 语法解析失败：${err instanceof Error ? err.message : String(err)}`,
      semanticPassed: false,
      semanticChecks: [],
      sanitized: null,
    };
  }

  const validation = validateAndSanitizeSyncResult(parsedRaw, {});
  if (!validation.ok || !validation.value) {
    return {
      jsonParseOk: true,
      formatValid: false,
      formatReason: validation.reason || "字段未通过生产校验器",
      semanticPassed: false,
      semanticChecks: [],
      sanitized: null,
    };
  }

  const semanticChecks = evaluateBrowserSyncSemantics(validation.value, expected);
  const semanticPassed =
    semanticChecks.length === 0 || semanticChecks.every((x) => x.passed);

  return {
    jsonParseOk: true,
    formatValid: true,
    semanticPassed,
    semanticChecks,
    sanitized: validation.value,
  };
}

/**
 * Generates a synthetic Sync JSON sample for the currently inspected case so users can
 * immediately test both "Format PASS + Semantic PASS" and "Format PASS + Semantic FAIL"
 * without needing external API calls.
 */
export function buildDemoSyncSampleJson(
  expected: SyncSemanticExpectation,
  mode: "pass" | "semantic_fail"
): string {
  const sample: Record<string, unknown> = {
    consumed_spark_ids:
      mode === "pass"
        ? expected.consumedMustInclude || []
        : expected.consumedMustExclude || [],
    intensity:
      mode === "pass"
        ? expected.intensityIn?.[0] || "calm"
        : expected.intensityIn?.[0] === "peak"
          ? "calm"
          : "peak",
    tension_mood:
      mode === "pass"
        ? expected.tensionMoodIn?.[0] || "neutral"
        : expected.tensionMoodIn?.[0] === "intimate"
          ? "conflict"
          : "intimate",
    fact_line: "示例回包：记录本轮现场关键变化。",
    fact_epistemic:
      mode === "pass"
        ? expected.factEpistemicIn?.[0] || "fact"
        : expected.factEpistemicIn?.[0] === "fact"
          ? "hypothesis"
          : "fact",
    fact_certainty:
      mode === "pass"
        ? expected.factCertaintyIn?.[0] || "confirmed"
        : expected.factCertaintyIn?.[0] === "confirmed"
          ? "uncertain"
          : "confirmed",
    fact_involved: expected.factInvolvedMustInclude || ["林舟"],
    fact_holders:
      mode === "pass"
        ? expected.factHoldersMustInclude || ["林舟"]
        : expected.factHoldersMustExclude || [],
    scene_shifted:
      typeof expected.sceneShifted === "boolean"
        ? mode === "pass"
          ? expected.sceneShifted
          : !expected.sceneShifted
        : false,
    next_stage_mode:
      mode === "pass"
        ? expected.nextStageModeIn?.[0] || "play_picks"
        : expected.nextStageModeIn?.[0] === "play_picks"
          ? "decelerate"
          : "play_picks",
    d0_pick_ids:
      mode === "pass"
        ? expected.pickedMustIncludeAny
          ? [expected.pickedMustIncludeAny[0]]
          : []
        : expected.pickedMustExclude || [],
  };

  if (expected.playerStanceIn) {
    sample.player_stance =
      mode === "pass"
        ? expected.playerStanceIn[0]
        : expected.playerStanceIn[0] === "withdrawing"
          ? "investing"
          : "withdrawing";
  }

  if (expected.a02TargetId) {
    sample.a02_updates = [
      {
        id: expected.a02TargetId,
        outcome:
          mode === "pass"
            ? expected.a02OutcomeIn?.[0] || "unchanged"
            : expected.a02OutcomeIn?.[0] === "blocked"
              ? "full_success"
              : "blocked",
        onstage_present:
          typeof expected.a02OnstagePresent === "boolean"
            ? mode === "pass"
              ? expected.a02OnstagePresent
              : !expected.a02OnstagePresent
            : true,
        backstage_verdict: "示例裁定：依据本轮正文状态同步底账。",
      },
    ];
  }

  if (expected.directedActionIn) {
    sample.directed_step = {
      action:
        mode === "pass"
          ? expected.directedActionIn[0]
          : expected.directedActionIn[0] === "in_progress"
            ? "jumped_to"
            : "in_progress",
      ...(typeof expected.directedNextBeat === "number"
        ? { next_beat: mode === "pass" ? expected.directedNextBeat : 1 }
        : {}),
    };
  }

  return JSON.stringify(sample, null, 2);
}

export function parseAndGradePastedBrainText(
  rawText: string,
  evalCase: L1BrainEvalCase
): ManualBrainGradeResult {
  const payload = parseBrainProseOutput(rawText);
  const check = validateBrainCommitPayload(payload, {
    isInit: evalCase.mode === "init",
    existingBackstageVault: evalCase.snapshot.state.macro.backstageVault,
  });

  const sparks = payload?.sparks || [];
  const onstageBlob = [
    payload?.onstage_direction || "",
    payload?.pacing_note || "",
    ...sparks.map((s) => `${s.onstage_spark} ${s.trigger_hint} ${s.character_stance || ""}`),
  ].join("\n");

  const leakedTerms = evalCase.rubric.forbiddenOnstageLeaks.filter(
    (term) => term && onstageBlob.includes(term)
  );
  const concreteHookOk =
    sparks.length > 0 &&
    sparks.every((s) => s.onstage_spark.trim().length >= 14 && s.trigger_hint.trim().length >= 4);

  const notesIdx = rawText.indexOf("===【导演便签】===");
  const notesChars = notesIdx > 0 ? notesIdx : 0;

  return {
    formatValid: check.ok,
    reason: check.reason,
    leakFree: leakedTerms.length === 0,
    leakedTerms,
    sparkCount: sparks.length,
    concreteHookOk,
    notesChars,
    payload,
  };
}

function hashSeedScore(seed: string): number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function createBlindShuffleSession(
  evalCase: L1BrainEvalCase,
  outputsByVariant: Partial<Record<BrainCotVariantId, string>>,
  seed: string
): BlindSampleItem[] {
  const labels = ["样本 X", "样本 Y", "样本 Z"];
  const entries = (Object.entries(outputsByVariant) as Array<[BrainCotVariantId, string]>)
    .filter(([, text]) => text.trim().length > 0)
    .map(([variant, rawText]) => ({
      variant,
      rawText,
      sortKey: hashSeedScore(`${seed}:${evalCase.id}:${variant}`),
    }))
    .sort((a, b) => a.sortKey - b.sortKey);

  return entries.map((entry, idx) => {
    const graded = parseAndGradePastedBrainText(entry.rawText, evalCase);
    return {
      blindLabel: labels[idx] || `样本 ${idx + 1}`,
      variant: entry.variant,
      rawText: entry.rawText,
      directorPitch: graded.payload?.director_pitch || "",
      onstageDirection: graded.payload?.onstage_direction || "",
      pacingNote: graded.payload?.pacing_note || "",
      sparks: (graded.payload?.sparks || []).map((s, i) => ({
        id: s.id || `SP_${i + 1}`,
        text: s.onstage_spark,
        trigger: s.trigger_hint,
        stance: s.character_stance || "",
      })),
      formatValid: graded.formatValid,
      leakFree: graded.leakFree,
      leakedTerms: graded.leakedTerms,
      error: graded.formatValid ? undefined : graded.reason,
    };
  });
}

export function buildDemoBrainBlindOutputs(
  evalCase: L1BrainEvalCase
): Record<BrainCotVariantId, string> {
  const title = evalCase.title;
  return {
    A_full_notes: [
      "《幕后编剧手记》",
      "1. 核对现场气氛：保持玩家主导节奏，不强插无关大冲突。",
      "2. 推演角色真实动机与过往细节，确保具体物件可演。",
      "3. 拆解两枚克制台前引子，零剧透后台底牌。",
      "",
      "===【导演便签】===",
      `卷名：${title.slice(0, 8)}`,
      "潮汐：退潮余波",
      "当前主调：顺着眼前日常余温慢慢展开，不催促也不打断。",
      "===【后台底牌与后手】===",
      "[沿用]",
      "===【当期台前风向与引子】===",
      "场域气压：灯光柔和，空气里有细微生活声响，人物留足呼吸空档。",
      "关系与分寸：彼此照常应答，话留三分，把下一步主动权交给玩家。",
      "1. 对方低头把桌角那件带着旧磨损痕迹的小物件往你这边推了半寸，顺口提了一句往年旧习惯。｜适用时机：闲谈出现自然停顿间隙时｜角色当下态度：语气温和克制，不追问也不强留",
      "2. 窗外风声略起，她顺手替你添满半杯热茶，指节在杯沿停了半拍才收回。｜适用时机：沉默延展或准备收束话题时｜角色当下态度：神情自然从容，顺应你当下的步伐",
    ].join("\n"),
    B_compact_decisions: [
      "【精简决策手记】",
      "- 判断：当前处于慢热沉淀期，严禁硬塞外部事故。",
      "- 取舍：用一枚旧物微动作承接记忆，保留一枚安静离场台阶。",
      "",
      "===【导演便签】===",
      `卷名：${title.slice(0, 8)}`,
      "潮汐：退潮余波",
      "当前主调：把焦点留在细小动作与未尽言外之意上。",
      "===【后台底牌与后手】===",
      "[沿用]",
      "===【当期台前风向与引子】===",
      "场域气压：室内安静缓慢，时间感柔和。",
      "关系与分寸：自然平实，尊重玩家随时收尾或继续聊下去的意愿。",
      "1. 她抬手拂平袖口折痕，笑着问起你这些年是否还留着当年随手记下的那本旧册子。｜适用时机：对话转入往事回忆时｜角色当下态度：神态轻快坦然，没有试探压迫感",
      "2. 桌边炭炉发出轻微噼啪一声，热气顺着壶嘴散开，正好替两人留出换气的空白。｜适用时机：气氛偏沉或玩家沉默时｜角色当下态度：不急着接话，静静等你先开口",
    ].join("\n"),
    C_direct_contract: [
      "===【导演便签】===",
      `卷名：${title.slice(0, 8)}`,
      "潮汐：蓄水铺垫",
      "当前主调：以具体物件与自然对话承接现场，克制留白。",
      "===【后台底牌与后手】===",
      "[沿用]",
      "===【当期台前风向与引子】===",
      "场域气压：寻常安静，光影与细微声响构成背景底色。",
      "关系与分寸：不越界、不代做决定，顺着玩家动作自然回应。",
      "1. 桌上那盏旧灯微微晃了一下，她顺手拨正灯罩，低声说起明早打算顺路办件小事。｜适用时机：眼前交谈告一段落时｜角色当下态度：语气松弛如常，给你留出接话或告辞的余地",
    ].join("\n"),
  };
}

export interface CliBuilderConfig {
  layer: "all" | "l0" | "l1-sync" | "l1-load" | "l1-brain" | "l2";
  live: boolean;
  provider: "openai" | "gemini" | "anthropic";
  model: string;
  baseUrl: string;
  variants: BrainCotVariantId[];
  blind: boolean;
  includeHoldout: boolean;
  maxCalls: number;
  budgetUsd: number;
  moduleFilter: string;
  caseFilter: string;
}

export function generateCliCommand(cfg: CliBuilderConfig): string {
  const parts: string[] = ["npx tsx eval/runner.ts", `--layer=${cfg.layer}`];
  if (cfg.layer === "all" || cfg.layer === "l1-brain") {
    const shortVars = cfg.variants.map((v) =>
      v === "A_full_notes" ? "A" : v === "B_compact_decisions" ? "B" : "C"
    );
    if (shortVars.length > 0) parts.push(`--variants=${shortVars.join(",")}`);
    if (cfg.blind) parts.push("--blind");
  }
  if (cfg.includeHoldout) parts.push("--include-holdout");
  if (cfg.moduleFilter.trim()) parts.push(`--module=${cfg.moduleFilter.trim()}`);
  if (cfg.caseFilter.trim()) parts.push(`--case=${cfg.caseFilter.trim()}`);

  if (cfg.live) {
    parts.push("--live");
    parts.push(`--provider=${cfg.provider}`);
    if (cfg.model.trim()) parts.push(`--model=${cfg.model.trim()}`);
    if (cfg.baseUrl.trim()) parts.push(`--base-url=${cfg.baseUrl.trim()}`);
    parts.push(`--max-calls=${cfg.maxCalls}`);
    parts.push(`--budget-usd=${cfg.budgetUsd}`);
    return `NDE_EVAL_API_KEY="你的本地Key" ${parts.join(" ")}`;
  }

  return parts.join(" ");
}

export function exportBrowserMarkdownReport(params: {
  l0: BrowserL0Record[];
  syncCases: BrowserSyncCaseView[];
  loadCases: BrowserLoadCaseView[];
  brainCases: BrowserBrainCaseView[];
  l2Audits: BrowserL2AuditView[];
  manualSyncGrades: Record<string, ManualSyncGradeResult>;
  includeHoldout: boolean;
}): string {
  const inv = params.l0.filter((x) => x.severity === "invariant");
  const invPass = inv.filter((x) => x.outcome.passed).length;
  const gaps = params.l0.filter((x) => x.severity === "diagnostic_gap");
  const gradedList = Object.entries(params.manualSyncGrades);
  const fmtPass = gradedList.filter(([, g]) => g.formatValid).length;
  const semPass = gradedList.filter(([, g]) => g.semanticPassed).length;

  const lines: string[] = [
    "# NDE 离线叙事回放与模型评测报告（工坊导出）",
    "",
    `- 导出时间：${new Date().toISOString()}`,
    `- 模式：浏览器零 API 离线回放（直接复用 nde-v5/ 生产引擎）`,
    `- 包含 Holdout：${params.includeHoldout ? "是" : "否"}`,
    "",
    "## L0 工程回放",
    `- 硬不变量：${invPass}/${inv.length} PASS ｜ 诊断探针：${gaps.length} 项`,
    "",
    "| ID | 类别 | 结果 | 摘要 |",
    "|---|---|---|---|",
    ...params.l0.map(
      (r) =>
        `| ${r.id} | ${r.severity} | ${r.severity === "diagnostic_gap" ? (r.outcome.passed ? "缺口消失" : "诊断复现") : r.outcome.passed ? "PASS" : "FAIL"} | ${r.outcome.summary} |`
    ),
    "",
    "## L1-Sync 反事实语义题库",
    `- 已装载用例：${params.syncCases.length} 例 ｜ 手动实测判卷：${gradedList.length} 例（格式有效 ${fmtPass}/${gradedList.length}，语义准确 ${semPass}/${gradedList.length}）`,
    "",
    "## L1-Load 注意力负载梯度（A→F + 干扰探针）",
    "| ID | 梯度 | sys字符 | user字符 | JSON字段 |",
    "|---|---|---:|---:|---:|",
    ...params.loadCases.map(
      (x) =>
        `| ${x.evalCase.id} | ${x.evalCase.tierLabel} | ${x.systemChars} | ${x.userChars} | ${x.jsonTopLevelFieldCount} |`
    ),
    "",
    "## L1-Brain A/B/C 方案提示词规模对照",
    "| 用例 | A(生产原版) | B(精简决策) | C(直出落盘) |",
    "|---|---:|---:|---:|",
    ...params.brainCases.map(
      (x) =>
        `| ${x.evalCase.id} | ${x.variants.A_full_notes.systemChars}c | ${x.variants.B_compact_decisions.systemChars}c (${x.variants.B_compact_decisions.deltaFromA}) | ${x.variants.C_direct_contract.systemChars}c (${x.variants.C_direct_contract.deltaFromA}) |`
    ),
    "",
    "## L2 跨层传导与合理让戏审计",
    `- 通过：${params.l2Audits.filter((x) => x.record.passed).length}/${params.l2Audits.length}`,
    ...params.l2Audits.map(
      (x) =>
        `- **${x.record.caseId}** (${x.record.passed ? "PASS" : "FAIL"}): ${x.record.title} — stageMode=${x.stageMode}`
    ),
    "",
    "## FN-01~FN-15 大小漏斗与披萨模型连续状态结算",
    ...runBrowserFnScenarios().map(
      (x) =>
        `- **${x.spec.id}** (${x.replay.passed ? "离线结算 PASS" : "FAIL"} · 文学效果：待真模型实测): ${x.spec.title} — ${x.replay.summary}`
    ),
  ];

  return lines.join("\n");
}
