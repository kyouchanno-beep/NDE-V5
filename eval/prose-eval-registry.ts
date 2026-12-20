import { createHash } from "node:crypto";
import { getR06Scenarios } from "./r06-prose-eval-datasets.ts";
import {
  getR07DatasetFingerprint,
  getR07Scenarios,
  R07_MAIN_ARMS,
  R07_T_ARMS,
} from "./r07-d0-projection-datasets.ts";
import {
  getR08DatasetFingerprint,
  getR08Scenarios,
  R08_ARMS,
} from "./r08-d0-contract-datasets.ts";
import {
  ALL_PROSE_EVAL_ARM_ORDER,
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

export { getR07DatasetFingerprint, getR08DatasetFingerprint };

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
  pack?: unknown;
  scenarioIds?: unknown;
  arms?: unknown;
  samplesPerCell?: unknown;
  entries?: unknown;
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
  // ---- R05 Frozen Legacy Packs (strictly preserved; fixed unit count; NEVER silently expanded) ----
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

  // ---- R06 Research Execution Slices (fixed unit count & heterogeneous per-scenario arms/repeats) ----
  {
    pack: "r06_slice_a_18",
    suite: "R06",
    label: "R06 切片 A · 18 次（S4 多轮注意力竞争 A/C/D/E_q/F×2 + S2 亲密倾向 C/D/E_q/F×2）",
    description:
      "优先验证多轮原始历史与注意力竞争接收端收益（R06-S4，10 次）与成人亲密偏好演化分寸（R06-S2，8 次），均双次独立采样。",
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
    description: "验证配对关系阶段对照（R06-S1a/S1b，各 4 次）与三人因果群像实务博弈（R06-S3，8 次）。",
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
    description:
      "将 S2 与 S3 的 E_q / E_s 提升至 3 次完整配对盲评；若切片 A/B 已缓存，4 个既有 E_q 命中缓存不计新增调用，仅需 8 次新调用。",
    unitCount: 12,
    entries: [
      { scenarioId: "R06_S2_INTIMACY", arms: ["E_q", "E_s"], samplesPerCell: 3 },
      { scenarioId: "R06_S3_CAUSAL_GROUP", arms: ["E_q", "E_s"], samplesPerCell: 3 },
    ],
  },

  // ---- R07 @D0 Projection Style Controlled Experiment Packs (21 total cells, per-scenario staged runs) ----
  {
    pack: "r07_all_21",
    suite: "R07",
    label: "R07 全量 @D0 投影风格 21 次（Q1/Q2/M/G × 4 臂 + T × 5 臂）",
    description:
      "完整覆盖安静日常配对（Q1/Q2）、科考站多人博弈（M）、矿道僵持转向与 characterStance 单变量消融（T，含 P0_no_stance）及修钟铺人物成长日常（G）；全部 P1/P2/P3 明确标记为人工构造受控条件。",
    unitCount: 21,
    entries: [
      { scenarioId: "R07_Q1_QUIET_REST", arms: [...R07_MAIN_ARMS], samplesPerCell: 1 },
      { scenarioId: "R07_Q2_ACTIVE_ALBUM", arms: [...R07_MAIN_ARMS], samplesPerCell: 1 },
      { scenarioId: "R07_M_MULTI_GAME", arms: [...R07_MAIN_ARMS], samplesPerCell: 1 },
      { scenarioId: "R07_T_STANCE_PIVOT", arms: [...R07_T_ARMS], samplesPerCell: 1 },
      { scenarioId: "R07_G_GROWTH_DAILY", arms: [...R07_MAIN_ARMS], samplesPerCell: 1 },
    ],
  },
  {
    pack: "r07_q_pair_8",
    suite: "R07",
    label: "R07 安静配对 Q1+Q2 · 8 次（同理解逐字节一致 × 休息/点亮双输入）",
    description:
      "单独运行 Q1（安静休息）与 Q2（玩家主动点亮画册）配对组，检验相同人工人物理解在休息与点亮两种玩家输入下的分寸感。",
    unitCount: 8,
    entries: [
      { scenarioId: "R07_Q1_QUIET_REST", arms: [...R07_MAIN_ARMS], samplesPerCell: 1 },
      { scenarioId: "R07_Q2_ACTIVE_ALBUM", arms: [...R07_MAIN_ARMS], samplesPerCell: 1 },
    ],
  },
  {
    pack: "r07_m_4",
    suite: "R07",
    label: "R07 多人博弈 M · 4 次（潮汐七号 P0/P1/P2/P3）",
    description: "单独运行多人利益依赖与独立判断场景（潮汐七号封港前夜），检验 P2 与 P3 相对 P0/P1 的局势传导差异。",
    unitCount: 4,
    entries: [{ scenarioId: "R07_M_MULTI_GAME", arms: [...R07_MAIN_ARMS], samplesPerCell: 1 }],
  },
  {
    pack: "r07_t_5",
    suite: "R07",
    label: "R07 转向消融 T · 5 次（北山矿道 P0/P0_no_stance/P1/P2/P3）",
    description:
      "单独运行矿道僵持转向与点名次位角色场景，含生产主切口+characterStance 基线 P0 与仅移除 characterStance 的单变量消融 P0_no_stance。",
    unitCount: 5,
    entries: [{ scenarioId: "R07_T_STANCE_PIVOT", arms: [...R07_T_ARMS], samplesPerCell: 1 }],
  },
  {
    pack: "r07_g_4",
    suite: "R07",
    label: "R07 人物成长 G · 4 次（松针修钟铺 P0/P1/P2/P3）",
    description:
      "单独运行关系积累与人物主动性变化日常场景（静态人设无错但可能漏掉成长），检验 P2 与 P3 的叙事可能性增益与防刻意展演平衡。",
    unitCount: 4,
    entries: [{ scenarioId: "R07_G_GROWTH_DAILY", arms: [...R07_MAIN_ARMS], samplesPerCell: 1 }],
  },

  // ---- R08 Option 3 Direct Validation Pack (4 cells: 2 frozen R07_T inputs × V0/V3) ----
  {
    pack: "r08_option3_4",
    suite: "R08",
    label: "R08 方案 3 单句对照 · 4 次（矿道继续议价 A + 主动改道 B × V0/V3）",
    description:
      "沿用冻结 R07_T 完整前情、推箱具体动作与 characterStance，仅替换 guided 🧭【使用原则】单句（V0 vs V3），双输入各 2 单元共 4 次调用。",
    unitCount: 4,
    entries: [
      { scenarioId: "R08_T_CONTINUE", arms: [...R08_ARMS], samplesPerCell: 1 },
      { scenarioId: "R08_T_PIVOT", arms: [...R08_ARMS], samplesPerCell: 1 },
    ],
  },
];

export const PROSE_EVAL_PACK_LABELS: Record<PilotPackId, string> = {
  pilot_all_14: "R05 全量先导 14 次（S1 × 7 臂 + S2 × 7 臂）",
  pilot_s1_7: "R05 单场景 S1 · 7 次（长期关系日常 × 7 臂）",
  pilot_s2_7: "R05 单场景 S2 · 7 次（多人局面转向 × 7 臂）",
  r06_slice_a_18: "R06 切片 A · 18 次（S4 多轮注意力竞争 A/C/D/E_q/F×2 + S2 亲密倾向 C/D/E_q/F×2）",
  r06_slice_b_16: "R06 切片 B · 16 次（S1a/S1b 关系前后 C/D/E_q/F×1 + S3 因果群像 C/D/E_q/F×2）",
  r06_slice_c_12: "R06 切片 C · 12 单元（S2/S3 补齐 E_q/E_s × 3 次配对；复用 A/B 缓存仅新增 8 次）",
  r07_all_21: "R07 全量 @D0 投影风格 21 次（Q1/Q2/M/G × 4 臂 + T × 5 臂）",
  r07_q_pair_8: "R07 安静配对 Q1+Q2 · 8 次（同理解逐字节一致 × 休息/点亮双输入）",
  r07_m_4: "R07 多人博弈 M · 4 次（潮汐七号 P0/P1/P2/P3）",
  r07_t_5: "R07 转向消融 T · 5 次（北山矿道 P0/P0_no_stance/P1/P2/P3）",
  r07_g_4: "R07 人物成长 G · 4 次（松针修钟铺 P0/P1/P2/P3）",
  r08_option3_4: "R08 方案 3 单句对照 · 4 次（矿道继续议价 A + 主动改道 B × V0/V3）",
  custom: "自定义选择（按场景 / 按臂 / 重复采样）",
};

const VALID_ARM_SET = new Set<string>(ALL_PROSE_EVAL_ARM_ORDER);

export function getAllProseEvalScenarios(): PilotScenarioSpec[] {
  const r05 = getPilotScenarios().map((sc) => ({
    ...sc,
    suite: "R05" as const,
    supportedArms: [...PILOT_ARM_ORDER],
    recommendedArms: [...PILOT_ARM_ORDER],
  }));
  const r06 = getR06Scenarios();
  const r07 = getR07Scenarios();
  const r08 = getR08Scenarios();
  return [...r05, ...r06, ...r07, ...r08];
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

function parseStrictSamplesPerCell(raw: unknown, fieldLabel: string, errors: string[]): number {
  if (raw === null || raw === "" || typeof raw === "boolean" || typeof raw === "object") {
    errors.push(
      `${fieldLabel}无效（${String(raw)}）：仅允许 ${PROSE_EVAL_MIN_SAMPLES_PER_CELL}～${PROSE_EVAL_MAX_SAMPLES_PER_CELL} 的整数（不会静默改写或忽略）。`
    );
    return 0;
  }
  const num =
    typeof raw === "number"
      ? raw
      : typeof raw === "string" && raw.trim().length > 0
        ? Number(raw.trim())
        : Number.NaN;
  if (
    !Number.isFinite(num) ||
    !Number.isInteger(num) ||
    num < PROSE_EVAL_MIN_SAMPLES_PER_CELL ||
    num > PROSE_EVAL_MAX_SAMPLES_PER_CELL
  ) {
    errors.push(
      `${fieldLabel}无效（${String(raw)}）：仅允许 ${PROSE_EVAL_MIN_SAMPLES_PER_CELL}～${PROSE_EVAL_MAX_SAMPLES_PER_CELL} 的整数（不会静默改写或忽略）。`
    );
    return 0;
  }
  return num;
}

function inferSuite(
  scenarioIds: PilotScenarioId[],
  map: Map<PilotScenarioId, PilotScenarioSpec>
): PilotSuiteId | "MIXED" {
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
 * Safety invariants:
 * 1. Fixed preset packs (`pilot_all_14`, `pilot_s1_7`, `pilot_s2_7`, `r06_slice_a_18`, `r06_slice_b_16`,
 *    `r06_slice_c_12`) strictly preserve their declared unit counts. Conflicting `samplesPerCell` or custom
 *    fields on a fixed preset pack are explicitly rejected (never silently expanded or silently ignored).
 * 2. Explicitly supplied invalid types (`entries`, `scenarioIds`, `arms`, `pack`, `samplesPerCell`) are
 *    strictly rejected with 0 executable cells and NEVER silently fall back to the default 14-unit pack.
 * 3. All `scenarioId` and `arm` values are normalized (trimmed) and validated BEFORE deduplication,
 *    guaranteeing every generated `cellId` is strictly unique.
 */
export function resolveProseEvalPlan(input: ProseEvalSelectionInput = {}): ResolvedProseEvalPlan {
  const scenarioMap = getProseEvalScenarioMap();
  const errors: string[] = [];

  const packProvided = input.pack !== undefined;
  const entriesProvided = input.entries !== undefined;
  const scenarioIdsProvided = input.scenarioIds !== undefined;
  const armsProvided = input.arms !== undefined;
  const samplesProvided = input.samplesPerCell !== undefined;
  const hasAnyCustomField = entriesProvided || scenarioIdsProvided || armsProvided;

  let normalizedPack: string | undefined;
  if (packProvided) {
    if (typeof input.pack !== "string" || input.pack.trim().length === 0) {
      errors.push(
        `pack 参数无效（${String(input.pack)}）：必须为有效的非空执行包标识字符串（绝不回退默认付费包）。`
      );
    } else {
      normalizedPack = input.pack.trim();
    }
  }

  if (entriesProvided && !Array.isArray(input.entries)) {
    errors.push(
      `entries 参数类型无效（实际类型：${input.entries === null ? "null" : typeof input.entries}）：必须为数组（绝不回退默认付费包）。`
    );
  }
  if (scenarioIdsProvided && !Array.isArray(input.scenarioIds)) {
    errors.push(
      `scenarioIds 参数类型无效（实际类型：${input.scenarioIds === null ? "null" : typeof input.scenarioIds}）：必须为字符串数组（绝不回退默认付费包）。`
    );
  }
  if (armsProvided && !Array.isArray(input.arms)) {
    errors.push(
      `arms 参数类型无效（实际类型：${input.arms === null ? "null" : typeof input.arms}）：必须为字符串数组（绝不回退默认付费包）。`
    );
  }

  const effectivePack: PilotPackId = normalizedPack
    ? (normalizedPack as PilotPackId)
    : hasAnyCustomField
      ? "custom"
      : "pilot_all_14";

  const preset = PROSE_EVAL_PRESET_PACKS.find((p) => p.pack === effectivePack);

  let entries: ProseEvalPlanEntry[] = [];
  let topSamplesPerCell = 1;

  if (errors.length === 0) {
    if (effectivePack !== "custom" && !preset) {
      errors.push(`未知的执行包标识：${String(effectivePack)}。`);
    } else if (preset) {
      if (hasAnyCustomField) {
        errors.push(
          `固定预设包 ${preset.pack} 不可同时传入自定义 entries / scenarioIds / arms；如需自定义场景、实验臂或重复次数，请明确切换为 pack="custom"。`
        );
      } else if (samplesProvided) {
        const parsed = parseStrictSamplesPerCell(input.samplesPerCell, "重复采样次数", errors);
        if (parsed >= 1) {
          const presetRepeats = Array.from(new Set(preset.entries.map((e) => e.samplesPerCell)));
          if (presetRepeats.length !== 1 || presetRepeats[0] !== parsed) {
            errors.push(
              `固定预设包 ${preset.pack} 固定为 ${preset.unitCount} 单元（预设重复次数：${presetRepeats.join("/")}），与传入的 samplesPerCell=${parsed} 冲突（禁止静默扩容或静默忽略）；如需修改重复次数，请明确切换为 pack="custom"。`
            );
          } else {
            entries = preset.entries.map((e) => ({ ...e, arms: [...e.arms] }));
            topSamplesPerCell = parsed;
          }
        }
      } else {
        entries = preset.entries.map((e) => ({ ...e, arms: [...e.arms] }));
        topSamplesPerCell = Math.max(...entries.map((e) => e.samplesPerCell));
      }
    } else {
      // Custom mode (`effectivePack === "custom"`)
      if (entriesProvided && (scenarioIdsProvided || armsProvided)) {
        errors.push("自定义模式不可同时传入 entries 与 scenarioIds / arms，请只选择一种自定义结构。");
      } else if (entriesProvided) {
        const rawEntries = input.entries as unknown[];
        const defaultSamples = samplesProvided
          ? parseStrictSamplesPerCell(input.samplesPerCell, "默认重复采样次数", errors)
          : 1;
        const seenScenario = new Set<string>();
        if (rawEntries.length === 0) {
          errors.push("自定义计划 entries 不能为空，至少需要选择一个场景与一个实验臂。");
        }
        for (let idx = 0; idx < rawEntries.length; idx++) {
          const rawEntry = rawEntries[idx] as Record<string, unknown> | null | undefined;
          if (!rawEntry || typeof rawEntry !== "object" || Array.isArray(rawEntry)) {
            errors.push(`第 ${idx + 1} 项 entry 格式无效：必须为包含 scenarioId 与 arms 的对象。`);
            continue;
          }
          if (typeof rawEntry.scenarioId !== "string" || rawEntry.scenarioId.trim().length === 0) {
            errors.push(`第 ${idx + 1} 项缺少有效的字符串 scenarioId。`);
            continue;
          }
          const scId = rawEntry.scenarioId.trim();
          const sc = scenarioMap.get(scId as PilotScenarioId);
          if (!sc) {
            errors.push(`第 ${idx + 1} 项包含未知场景 ID：${scId}。`);
            continue;
          }
          if (seenScenario.has(sc.scenarioId)) {
            errors.push(`场景 ${sc.shortCode} 在计划中重复出现，请合并为同一项。`);
            continue;
          }
          seenScenario.add(sc.scenarioId);

          if (!Array.isArray(rawEntry.arms) || rawEntry.arms.length === 0) {
            errors.push(`场景 ${sc.shortCode} 至少需要提供包含一个实验臂的非空 arms 数组。`);
            continue;
          }
          const supported = getScenarioSupportedArms(sc);
          const normalizedArmsSet = new Set<PilotArmId>();
          for (const a of rawEntry.arms) {
            if (typeof a !== "string" || a.trim().length === 0) {
              errors.push(`场景 ${sc.shortCode} 包含无效实验臂类型：${String(a)}。`);
              continue;
            }
            const armStr = a.trim();
            if (!VALID_ARM_SET.has(armStr)) {
              errors.push(`场景 ${sc.shortCode} 包含未知实验臂：${armStr}。`);
              continue;
            }
            if (!supported.includes(armStr as PilotArmId)) {
              errors.push(
                `场景 ${sc.shortCode} 不支持实验臂 ${armStr}（本场景仅支持：${supported.join("/")}，禁止伪造或跨套组混配）。`
              );
              continue;
            }
            normalizedArmsSet.add(armStr as PilotArmId);
          }
          const orderedArms = ALL_PROSE_EVAL_ARM_ORDER.filter((a) => normalizedArmsSet.has(a));
          const entrySamples =
            rawEntry.samplesPerCell !== undefined
              ? parseStrictSamplesPerCell(
                  rawEntry.samplesPerCell,
                  `场景 ${sc.shortCode} 重复采样次数`,
                  errors
                )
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
      } else if (scenarioIdsProvided || armsProvided) {
        const parsedSamples = samplesProvided
          ? parseStrictSamplesPerCell(input.samplesPerCell, "重复采样次数", errors)
          : 1;
        topSamplesPerCell = parsedSamples || 1;
        const rawScenarioIds = Array.isArray(input.scenarioIds) ? input.scenarioIds : [];
        const rawArms = Array.isArray(input.arms) ? input.arms : [];

        if (rawScenarioIds.length === 0) {
          errors.push("自定义模式至少需要勾选一个场景。");
        }
        if (rawArms.length === 0) {
          errors.push("自定义模式至少需要勾选一个实验臂。");
        }

        // Normalize and validate FIRST, then deduplicate on canonical scenarioId!
        const validatedScenarios: PilotScenarioSpec[] = [];
        const seenScenarioIds = new Set<PilotScenarioId>();
        for (const rawId of rawScenarioIds) {
          if (typeof rawId !== "string" || rawId.trim().length === 0) {
            errors.push(`包含无效场景 ID：${String(rawId)}。`);
            continue;
          }
          const scId = rawId.trim();
          const sc = scenarioMap.get(scId as PilotScenarioId);
          if (!sc) {
            errors.push(`包含未知场景 ID：${scId}。`);
            continue;
          }
          if (!seenScenarioIds.has(sc.scenarioId)) {
            seenScenarioIds.add(sc.scenarioId);
            validatedScenarios.push(sc);
          }
        }

        // Normalize and validate FIRST, then deduplicate on canonical arm ID!
        const validatedArmsSet = new Set<PilotArmId>();
        for (const rawArm of rawArms) {
          if (typeof rawArm !== "string" || rawArm.trim().length === 0) {
            errors.push(`包含无效实验臂：${String(rawArm)}。`);
            continue;
          }
          const armStr = rawArm.trim();
          if (!VALID_ARM_SET.has(armStr)) {
            errors.push(`包含未知实验臂：${armStr}。`);
            continue;
          }
          validatedArmsSet.add(armStr as PilotArmId);
        }
        const orderedArms = ALL_PROSE_EVAL_ARM_ORDER.filter((a) => validatedArmsSet.has(a));

        for (const sc of validatedScenarios) {
          const supported = getScenarioSupportedArms(sc);
          const unsupported = orderedArms.filter((a) => !supported.includes(a));
          if (unsupported.length > 0) {
            errors.push(
              `场景 ${sc.shortCode} 不支持实验臂 ${unsupported.join("、")}（本场景仅支持：${supported.join("/")}，请取消不支持的实验臂或使用按场景单独选臂）。`
            );
          } else if (orderedArms.length > 0 && parsedSamples >= 1) {
            entries.push({
              scenarioId: sc.scenarioId,
              arms: [...orderedArms],
              samplesPerCell: parsedSamples,
            });
          }
        }
      } else {
        errors.push("自定义模式必须提供 entries 或 scenarioIds + arms，不能为空。");
      }
    }
  }

  let cells: PilotCellSpec[] = [];
  if (errors.length === 0) {
    const seenCellIds = new Set<string>();
    for (const entry of entries) {
      const sc = scenarioMap.get(entry.scenarioId)!;
      for (const arm of entry.arms) {
        for (let sampleIdx = 1; sampleIdx <= entry.samplesPerCell; sampleIdx++) {
          const cell = buildPilotCellForScenarioArm(sc, arm, sampleIdx);
          if (seenCellIds.has(cell.cellId)) {
            errors.push(`计划解析产生了重复的单元标识 ${cell.cellId}，已拦截。`);
          } else {
            seenCellIds.add(cell.cellId);
            cells.push(cell);
          }
        }
      }
    }
    if (errors.length > 0) {
      cells = [];
    } else if (cells.length === 0) {
      errors.push("当前未解析出任何可执行单元，请检查场景与实验臂选择。");
    }
  }

  if (errors.length > 0) {
    entries = [];
    cells = [];
  }

  const selectedScenarioIds = dedupeOrdered(entries.map((e) => e.scenarioId));
  const selectedArms = ALL_PROSE_EVAL_ARM_ORDER.filter((arm) =>
    entries.some((e) => e.arms.includes(arm))
  );
  const suite = inferSuite(selectedScenarioIds, scenarioMap);

  const packForLabel: PilotPackId = preset && !hasAnyCustomField ? preset.pack : "custom";
  let packLabel = PROSE_EVAL_PACK_LABELS[packForLabel];
  if (packForLabel === "custom" && cells.length > 0) {
    const scShorts = selectedScenarioIds.map((id) => scenarioMap.get(id)?.shortCode || id).join("+");
    const uniqueRepeats = new Set(entries.map((e) => e.samplesPerCell));
    const repeatLabel =
      uniqueRepeats.size === 1
        ? `×${Array.from(uniqueRepeats)[0]}次`
        : `×${Math.min(...uniqueRepeats)}~${Math.max(...uniqueRepeats)}次`;
    packLabel = `自定义 ${cells.length} 单元（${scShorts}｜${selectedArms.join("/")} ${repeatLabel}）`;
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
