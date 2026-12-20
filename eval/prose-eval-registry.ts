import { createHash } from "node:crypto";
import { getR06Scenarios } from "./r06-prose-eval-datasets.ts";
import {
  buildPilotCellForScenarioArm,
  getPilotScenarios,
  getScenarioSupportedArms,
  PILOT_ARM_ORDER,
  PILOT_PROSE_SYSTEM_PROMPT,
  type PilotArmId,
  type PilotCellSpec,
  type PilotPackId,
  type PilotScenarioId,
  type PilotScenarioSpec,
  type PilotSuiteId,
} from "./v534-prose-pilot-datasets.ts";

export const PROSE_EVAL_MIN_SAMPLES_PER_CELL = 1;
export const PROSE_EVAL_MAX_SAMPLES_PER_CELL = 3;

export interface ProseEvalPlanEntry {
  scenarioId: PilotScenarioId;
  arms: PilotArmId[];
  samplesPerCell: number;
}

export interface ProseEvalPackMeta {
  pack: Exclude<PilotPackId, "custom">;
  suite: PilotSuiteId;
  label: string;
  description: string;
  unitCount: number;
  entries: ProseEvalPlanEntry[];
}

export interface ProseEvalSelectionInput {
  pack?: PilotPackId | string;
  scenarioIds?: string[];
  arms?: string[];
  samplesPerCell?: unknown;
  entries?: Array<{
    scenarioId?: unknown;
    arms?: unknown;
    samplesPerCell?: unknown;
  }>;
}

export interface ResolvedProseEvalPlan {
  valid: boolean;
  errors: string[];
  pack: PilotPackId;
  packLabel: string;
  suite: PilotSuiteId | "MIXED";
  samplesPerCell: number;
  entries: ProseEvalPlanEntry[];
  selectedScenarioIds: PilotScenarioId[];
  selectedArms: PilotArmId[];
  cells: PilotCellSpec[];
}

function sha12(text: string): string {
  return createHash("sha256").update(text, "utf-8").digest("hex").slice(0, 12);
}

export const PROSE_EVAL_PRESET_PACKS: ProseEvalPackMeta[] = [
  // ---- R05 Frozen Legacy Packs (strictly preserved; NEVER silently expanded) ----
  {
    pack: "pilot_all_14",
    suite: "R05",
    label: "R05 全量先导 14 次（S1 × 7 臂 + S2 × 7 臂）",
    description: "冻结的 R05 原始 14 单元全量包，与既有缓存和历史复核完全一致。",
    unitCount: 14,
    entries: [
      { scenarioId: "PILOT_S1_DAILY", arms: [...PILOT_ARM_ORDER], samplesPerCell: 1 },
      { scenarioId: "PILOT_S2_PIVOT", arms: [...PILOT_ARM_ORDER], samplesPerCell: 1 },
    ],
  },
  {
    pack: "pilot_s1_7",
    suite: "R05",
    label: "R05 单场景 S1 · 7 次（长期关系日常 × 7 臂）",
    description: "冻结的 R05 场景 S1 全 7 臂对照。",
    unitCount: 7,
    entries: [{ scenarioId: "PILOT_S1_DAILY", arms: [...PILOT_ARM_ORDER], samplesPerCell: 1 }],
  },
  {
    pack: "pilot_s2_7",
    suite: "R05",
    label: "R05 单场景 S2 · 7 次（多人局面转向 × 7 臂）",
    description: "冻结的 R05 场景 S2 全 7 臂对照。",
    unitCount: 7,
    entries: [{ scenarioId: "PILOT_S2_PIVOT", arms: [...PILOT_ARM_ORDER], samplesPerCell: 1 }],
  },

  // ---- R06 Research Execution Slices (strictly heterogeneous per-scenario arms & repeats) ----
  {
    pack: "r06_slice_a_18",
    suite: "R06",
    label: "R06 切片 A · 18 次（S4 长上下文 A/C/D/E_q/F×2 + S2 亲密倾向 C/D/E_q/F×2）",
    description: "优先验证真实长上下文接收端收益（R06-S4，10 次）与成人亲密倾向分寸（R06-S2，8 次），均双次独立采样。",
    unitCount: 18,
    entries: [
      { scenarioId: "R06_S4_LONG_CONTEXT", arms: ["A", "C", "D", "E_q", "F"], samplesPerCell: 2 },
      { scenarioId: "R06_S2_INTIMACY", arms: ["C", "D", "E_q", "F"], samplesPerCell: 2 },
    ],
  },
  {
    pack: "r06_slice_b_16",
    suite: "R06",
    label: "R06 切片 B · 16 次（S1a/S1b 关系前后 C/D/E_q/F×1 + S3 因果群像 C/D/E_q/F×2）",
    description: "验证配对关系阶段对照（R06-S1a/S1b，各 4 次）与三人因果群像互相改写条件（R06-S3，8 次）。",
    unitCount: 16,
    entries: [
      { scenarioId: "R06_S1A_BEFORE", arms: ["C", "D", "E_q", "F"], samplesPerCell: 1 },
      { scenarioId: "R06_S1B_AFTER", arms: ["C", "D", "E_q", "F"], samplesPerCell: 1 },
      { scenarioId: "R06_S3_CAUSAL_GROUP", arms: ["C", "D", "E_q", "F"], samplesPerCell: 2 },
    ],
  },
  {
    pack: "r06_slice_c_12",
    suite: "R06",
    label: "R06 切片 C · 12 单元（S2/S3 补齐 E_q/E_s × 3 次配对；复用 A/B 缓存仅新增 8 次）",
    description: "将 S2 与 S3 的 E_q / E_s 提升至 3 次完整配对盲评；若切片 A/B 已缓存，4 个既有 E_q 命中缓存不计新增调用，仅需 8 次新调用。",
    unitCount: 12,
    entries: [
      { scenarioId: "R06_S2_INTIMACY", arms: ["E_q", "E_s"], samplesPerCell: 3 },
      { scenarioId: "R06_S3_CAUSAL_GROUP", arms: ["E_q", "E_s"], samplesPerCell: 3 },
    ],
  },
];

export const PROSE_EVAL_PACK_LABELS: Record<PilotPackId, string> = {
  pilot_all_14: "R05 全量先导 14 次（S1 × 7 臂 + S2 × 7 臂）",
  pilot_s1_7: "R05 单场景 S1 · 7 次（长期关系日常 × 7 臂）",
  pilot_s2_7: "R05 单场景 S2 · 7 次（多人局面转向 × 7 臂）",
  r06_slice_a_18: "R06 切片 A · 18 次（S4 长上下文 A/C/D/E_q/F×2 + S2 亲密倾向 C/D/E_q/F×2）",
  r06_slice_b_16: "R06 切片 B · 16 次（S1a/S1b 关系前后 C/D/E_q/F×1 + S3 因果群像 C/D/E_q/F×2）",
  r06_slice_c_12: "R06 切片 C · 12 单元（S2/S3 补齐 E_q/E_s × 3 次配对；复用 A/B 缓存仅新增 8 次）",
  custom: "自定义选择（按场景 / 按臂 / 重复采样）",
};

const VALID_ARM_SET = new Set<string>(PILOT_ARM_ORDER);

export function getAllProseEvalScenarios(): PilotScenarioSpec[] {
  const r05 = getPilotScenarios().map((sc) => ({
    ...sc,
    suite: "R05" as const,
    supportedArms: [...PILOT_ARM_ORDER],
    recommendedArms: [...PILOT_ARM_ORDER],
  }));
  const r06 = getR06Scenarios();
  return [...r05, ...r06];
}

export function getProseEvalScenarioMap(): Map<PilotScenarioId, PilotScenarioSpec> {
  return new Map(getAllProseEvalScenarios().map((s) => [s.scenarioId, s]));
}

export function getProseEvalScenarioById(id: string): PilotScenarioSpec | undefined {
  return getProseEvalScenarioMap().get(id as PilotScenarioId);
}

export function getR06DatasetFingerprint(): string {
  const r06 = getR06Scenarios();
  const cells: PilotCellSpec[] = [];
  for (const sc of r06) {
    for (const arm of getScenarioSupportedArms(sc)) {
      cells.push(buildPilotCellForScenarioArm(sc, arm, 1));
    }
  }
  return sha12(
    JSON.stringify({
      suite: "R06",
      systemPromptHash: sha12(PILOT_PROSE_SYSTEM_PROMPT),
      cells: cells.map((c) => ({
        cellId: c.cellId,
        fullPromptHash: c.fullPromptHash,
      })),
    })
  );
}

function parseSamplesPerCell(raw: unknown, fieldLabel: string, errors: string[]): number {
  if (raw === undefined || raw === null || raw === "") return 1;
  const num = typeof raw === "number" ? raw : Number(String(raw).trim());
  if (
    !Number.isFinite(num) ||
    !Number.isInteger(num) ||
    num < PROSE_EVAL_MIN_SAMPLES_PER_CELL ||
    num > PROSE_EVAL_MAX_SAMPLES_PER_CELL
  ) {
    errors.push(
      `${fieldLabel}无效（${String(raw)}）：仅允许 ${PROSE_EVAL_MIN_SAMPLES_PER_CELL}～${PROSE_EVAL_MAX_SAMPLES_PER_CELL} 的整数（不会静默改写）。`
    );
    return 0;
  }
  return num;
}

function inferSuite(scenarioIds: PilotScenarioId[], map: Map<PilotScenarioId, PilotScenarioSpec>): PilotSuiteId | "MIXED" {
  const suites = new Set<PilotSuiteId>();
  for (const id of scenarioIds) {
    const sc = map.get(id);
    if (sc) suites.add(sc.suite || "R05");
  }
  if (suites.size === 1) {
    return Array.from(suites)[0];
  }
  return "MIXED";
}

function dedupeOrdered<T>(items: T[]): T[] {
  const seen = new Set<T>();
  const out: T[] = [];
  for (const item of items) {
    if (!seen.has(item)) {
      seen.add(item);
      out.push(item);
    }
  }
  return out;
}

/**
 * Single authoritative planner shared by preflight preview, runtime execution, server validation, and UI.
 * Supports:
 * 1. Preset packs (`pilot_all_14`, `pilot_s1_7`, `pilot_s2_7`, `r06_slice_a_18`, `r06_slice_b_16`, `r06_slice_c_12`)
 * 2. Custom uniform selection (`pack: "custom"` or explicit `scenarioIds` + `arms` + `samplesPerCell`)
 * 3. Custom heterogeneous per-scenario selection (`entries: [{ scenarioId, arms, samplesPerCell }]`)
 * Strictly rejects unknown scenarios/arms, unsupported Arm B on R06, invalid repeat counts, or empty plans.
 */
export function resolveProseEvalPlan(input: ProseEvalSelectionInput = {}): ResolvedProseEvalPlan {
  const scenarioMap = getProseEvalScenarioMap();
  const errors: string[] = [];

  const hasExplicitEntries = Array.isArray(input.entries);
  const hasExplicitScenarioIds = Array.isArray(input.scenarioIds);
  const hasExplicitArms = Array.isArray(input.arms);
  const hasCustomFields = hasExplicitEntries || hasExplicitScenarioIds || hasExplicitArms;

  const rawPack = typeof input.pack === "string" && input.pack.trim() ? input.pack.trim() : undefined;
  const effectivePack: PilotPackId = rawPack
    ? (rawPack as PilotPackId)
    : hasCustomFields
      ? "custom"
      : "pilot_all_14";

  const preset = PROSE_EVAL_PRESET_PACKS.find((p) => p.pack === effectivePack);

  let entries: ProseEvalPlanEntry[] = [];
  let topSamplesPerCell = 1;

  if (effectivePack !== "custom" && !preset) {
    errors.push(`未知的执行包标识：${String(effectivePack)}。`);
  } else if (preset && !hasCustomFields) {
    // Allow optional samplesPerCell override ONLY when explicitly provided AND valid on preset?
    // Keep preset unit counts exact unless custom override requested.
    if (input.samplesPerCell !== undefined && input.samplesPerCell !== null && input.samplesPerCell !== "") {
      const parsed = parseSamplesPerCell(input.samplesPerCell, "重复采样次数", errors);
      if (parsed >= 1) {
        // Preset slices already encode their exact repeat counts; if caller explicitly passes a matching or custom repeat, only allow override on non-mixed uniform presets or reject mismatch?
        // Actually for R05 packs (`pilot_all_14`/`pilot_s1_7`/`pilot_s2_7`), allowing samplesPerCell 1..3 is super convenient, while for R06 slices if caller doesn't pass samplesPerCell we keep exact slice repeats.
        if (preset.suite === "R05") {
          topSamplesPerCell = parsed;
          entries = preset.entries.map((e) => ({ ...e, arms: [...e.arms], samplesPerCell: parsed }));
        } else {
          // R06 preset slices have exact planned repeats per entry
          entries = preset.entries.map((e) => ({ ...e, arms: [...e.arms] }));
          topSamplesPerCell = Math.max(...entries.map((e) => e.samplesPerCell));
        }
      }
    } else {
      entries = preset.entries.map((e) => ({ ...e, arms: [...e.arms] }));
      topSamplesPerCell = Math.max(...entries.map((e) => e.samplesPerCell));
    }
  } else if (hasExplicitEntries) {
    const defaultSamples = parseSamplesPerCell(input.samplesPerCell, "默认重复采样次数", errors);
    const seenScenario = new Set<string>();
    if ((input.entries || []).length === 0) {
      errors.push("自定义计划 entries 不能为空，至少需要选择一个场景与一个实验臂。");
    }
    for (let idx = 0; idx < (input.entries || []).length; idx++) {
      const rawEntry = input.entries![idx];
      const scId = typeof rawEntry?.scenarioId === "string" ? rawEntry.scenarioId.trim() : "";
      const sc = scenarioMap.get(scId as PilotScenarioId);
      if (!sc) {
        errors.push(`第 ${idx + 1} 项包含未知场景 ID：${String(rawEntry?.scenarioId ?? "")}。`);
        continue;
      }
      if (seenScenario.has(sc.scenarioId)) {
        errors.push(`场景 ${sc.shortCode} 在计划中重复出现，请合并为同一项。`);
        continue;
      }
      seenScenario.add(sc.scenarioId);

      const rawArms = Array.isArray(rawEntry?.arms) ? rawEntry.arms : [];
      if (rawArms.length === 0) {
        errors.push(`场景 ${sc.shortCode} 至少需要勾选一个实验臂。`);
        continue;
      }
      const supported = getScenarioSupportedArms(sc);
      const validArms: PilotArmId[] = [];
      for (const a of rawArms) {
        const armStr = typeof a === "string" ? a.trim() : String(a);
        if (!VALID_ARM_SET.has(armStr)) {
          errors.push(`场景 ${sc.shortCode} 包含未知实验臂：${armStr}。`);
          continue;
        }
        if (!supported.includes(armStr as PilotArmId)) {
          errors.push(
            `场景 ${sc.shortCode} 不支持实验臂 ${armStr}（R06 场景无冻结 V5.3.3 Arm B 对照，禁止伪造）。`
          );
          continue;
        }
        validArms.push(armStr as PilotArmId);
      }
      const orderedArms = PILOT_ARM_ORDER.filter((a) => validArms.includes(a));
      const entrySamples =
        rawEntry?.samplesPerCell !== undefined
          ? parseSamplesPerCell(rawEntry.samplesPerCell, `场景 ${sc.shortCode} 重复采样次数`, errors)
          : defaultSamples;
      if (orderedArms.length > 0 && entrySamples >= 1) {
        entries.push({
          scenarioId: sc.scenarioId,
          arms: orderedArms,
          samplesPerCell: entrySamples,
        });
      }
    }
    if (entries.length > 0) {
      topSamplesPerCell = Math.max(...entries.map((e) => e.samplesPerCell));
    }
  } else {
    // Custom uniform selection via scenarioIds + arms + samplesPerCell
    const parsedSamples = parseSamplesPerCell(input.samplesPerCell, "重复采样次数", errors);
    topSamplesPerCell = parsedSamples || 1;
    const rawScenarioIds = Array.isArray(input.scenarioIds) ? input.scenarioIds : [];
    const rawArms = Array.isArray(input.arms) ? input.arms : [];

    if (rawScenarioIds.length === 0) {
      errors.push("自定义模式至少需要勾选一个场景。");
    }
    if (rawArms.length === 0) {
      errors.push("自定义模式至少需要勾选一个实验臂。");
    }

    const validatedScenarios: PilotScenarioSpec[] = [];
    for (const rawId of dedupeOrdered(rawScenarioIds)) {
      const scId = typeof rawId === "string" ? rawId.trim() : String(rawId);
      const sc = scenarioMap.get(scId as PilotScenarioId);
      if (!sc) {
        errors.push(`包含未知场景 ID：${scId}。`);
      } else {
        validatedScenarios.push(sc);
      }
    }

    const validatedArms: PilotArmId[] = [];
    for (const rawArm of dedupeOrdered(rawArms)) {
      const armStr = typeof rawArm === "string" ? rawArm.trim() : String(rawArm);
      if (!VALID_ARM_SET.has(armStr)) {
        errors.push(`包含未知实验臂：${armStr}。`);
      } else {
        validatedArms.push(armStr as PilotArmId);
      }
    }
    const orderedArms = PILOT_ARM_ORDER.filter((a) => validatedArms.includes(a));

    for (const sc of validatedScenarios) {
      const supported = getScenarioSupportedArms(sc);
      const unsupported = orderedArms.filter((a) => !supported.includes(a));
      if (unsupported.length > 0) {
        errors.push(
          `场景 ${sc.shortCode} 不支持实验臂 ${unsupported.join("、")}（R06 场景无冻结 V5.3.3 Arm B 对照，请取消 Arm B 或使用按场景单独选臂）。`
        );
      } else if (orderedArms.length > 0 && parsedSamples >= 1) {
        entries.push({
          scenarioId: sc.scenarioId,
          arms: [...orderedArms],
          samplesPerCell: parsedSamples,
        });
      }
    }
  }

  const cells: PilotCellSpec[] = [];
  if (errors.length === 0) {
    for (const entry of entries) {
      const sc = scenarioMap.get(entry.scenarioId)!;
      for (const arm of entry.arms) {
        for (let sampleIdx = 1; sampleIdx <= entry.samplesPerCell; sampleIdx++) {
          cells.push(buildPilotCellForScenarioArm(sc, arm, sampleIdx));
        }
      }
    }
    if (cells.length === 0) {
      errors.push("当前未解析出任何可执行单元，请检查场景与实验臂选择。");
    }
  }

  const selectedScenarioIds = dedupeOrdered(entries.map((e) => e.scenarioId));
  const selectedArms = PILOT_ARM_ORDER.filter((arm) => entries.some((e) => e.arms.includes(arm)));
  const suite = inferSuite(selectedScenarioIds, scenarioMap);

  const packForLabel: PilotPackId = preset && !hasCustomFields ? preset.pack : "custom";
  let packLabel = PROSE_EVAL_PACK_LABELS[packForLabel];
  if (packForLabel === "custom" && cells.length > 0) {
    const scShorts = selectedScenarioIds.map((id) => scenarioMap.get(id)?.shortCode || id).join("+");
    const uniqueRepeats = new Set(entries.map((e) => e.samplesPerCell));
    const repeatLabel =
      uniqueRepeats.size === 1
        ? `×${Array.from(uniqueRepeats)[0]}次`
        : `×${Math.min(...uniqueRepeats)}~${Math.max(...uniqueRepeats)}次`;
    packLabel = `自定义 ${cells.length} 单元（${scShorts}｜${selectedArms.join("/")} ${repeatLabel}）`;
  } else if (preset && !hasCustomFields && preset.suite === "R05" && topSamplesPerCell > 1) {
    packLabel = `${preset.label} × ${topSamplesPerCell} 次重复（共 ${cells.length} 单元）`;
  }

  return {
    valid: errors.length === 0,
    errors,
    pack: packForLabel,
    packLabel,
    suite,
    samplesPerCell: topSamplesPerCell,
    entries,
    selectedScenarioIds,
    selectedArms,
    cells,
  };
}
