import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { compileAdvisoryCompass } from "../nde-v5/firewall.ts";
import { parseBrainProseOutput, validateAndSanitizeSyncResult } from "../nde-v5/llm.ts";
import { buildBrainTickPrompt, buildSyncPrompt } from "../nde-v5/prompts.ts";
import {
  applySyncResult,
  clonePlain,
  computeDirectivesSig,
  createDefaultApiSettings,
  evaluateBrainWakeup,
  incrementShownSparks,
  mergeBrainPayload,
  type BrainWakeupDecision,
} from "../nde-v5/state.ts";
import type {
  BrainSparkParseDiagnostics,
  HarvestedContext,
  NdeV5State,
  SyncCheckResult,
} from "../nde-v5/types.ts";
import {
  BATCH0_USES_ARCHIVE,
  getBatch0SyncReplayChains,
  type Batch0EffectiveRuntimeOptions,
  type Batch0SyncReplayTurn,
  type Batch0SyncStateOrigin,
} from "./batch0-datasets.ts";
import {
  resolveBatch0ExecutionBudget,
  type Batch0ExecutionBudget,
} from "./batch0-runner.ts";
import {
  buildModelFingerprint,
  collectConfigSecrets,
  computeCodeFingerprint,
  getEvalLocalDir,
  loadEvalConfig,
  redactSecrets,
  resolveEffectiveRoleConfig,
  type EvalCodeFingerprint,
  type RoleModelFingerprint,
} from "./config-store.ts";
import {
  appendTurnToHarvestedContext,
  buildBypassCarrierFixture,
  buildCrossSceneSyncR2PairFixtures,
  formatFunnelSnapshot,
  inspectSyncPromptMountedFields,
  resolveFrozenSyncR2Spark,
  type PromptLineDiff,
  type SingleVariableInterventionCheck,
  type SyncPromptFieldMountStatus,
  type ThreeFocusStatesComparison,
} from "./phase2-exp0.ts";
import {
  executeStrictSingleDispatch,
  inspectRolePreflight,
  type ActualModelConsistencyStatus,
  type RolePreflightSummary,
} from "./strict-transport.ts";

// ---------------------------------------------------------------------------
// Constants & Safe File Storage
// ---------------------------------------------------------------------------

export const PHASE2_EXP1_HARD_MAX_CALLS = 20;
export const PHASE2_EXP1_DEFAULT_MAX_CALLS = 18;
export const PHASE2_EXP2_HARD_MAX_CALLS = 4;

export const SAFE_PHASE2_ID_RE = /^[A-Za-z0-9_-]{3,80}$/;

function assertSafePhase2Id(id: string, label: string): string {
  const clean = String(id || "").trim();
  if (!SAFE_PHASE2_ID_RE.test(clean)) {
    throw new Error(`无效的 ${label}：${clean.slice(0, 40)}`);
  }
  return clean;
}

function assertInsideDir(baseDir: string, targetPath: string): string {
  const resolvedBase = resolve(baseDir);
  const resolvedTarget = resolve(targetPath);
  if (resolvedTarget !== resolvedBase && !resolvedTarget.startsWith(resolvedBase + sep)) {
    throw new Error("检测到非法路径访问，已拦截。");
  }
  return resolvedTarget;
}

function getPhase2Dir(rootDir?: string): string {
  return join(getEvalLocalDir(rootDir), "phase2");
}

function getPhase2RunsDir(rootDir?: string): string {
  return join(getPhase2Dir(rootDir), "runs");
}

function getPhase2IndexPath(rootDir?: string): string {
  return join(getPhase2Dir(rootDir), "index.json");
}

function ensureDir(dir: string): void {
  mkdirSync(dir, { recursive: true });
}

function makePhase2Id(prefix: string): string {
  const d = new Date();
  const stamp = [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, "0"),
    String(d.getDate()).padStart(2, "0"),
    String(d.getHours()).padStart(2, "0"),
    String(d.getMinutes()).padStart(2, "0"),
    String(d.getSeconds()).padStart(2, "0"),
  ].join("");
  const rand = randomBytes(2).toString("hex");
  return `${prefix}_${stamp}_${rand}`;
}

function sha256Short(text: string): string {
  return createHash("sha256").update(text).digest("hex").slice(0, 16);
}

function tryParseSyncJson(parsedJson: unknown, cleanText: string, rawText: string): unknown {
  if (parsedJson && typeof parsedJson === "object" && !Array.isArray(parsedJson)) {
    return parsedJson;
  }
  const text = (cleanText || rawText || "").trim();
  if (!text) return null;
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : text;
  try {
    return JSON.parse(candidate);
  } catch {
    const start = candidate.indexOf("{");
    const end = candidate.lastIndexOf("}");
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(candidate.slice(start, end + 1));
      } catch {
        return null;
      }
    }
    return null;
  }
}

// ---------------------------------------------------------------------------
// Exp 1: Real Sync Diagnostic Pack Dataset (7 Chains, 18 Turns Total)
// ---------------------------------------------------------------------------

export interface Phase2Exp1ChainSpec {
  chainId: string;
  title: string;
  sourceGroup: "batch0_reused" | "phase2_new";
  parallelPairGroup?: string;
  stateOrigin: Batch0SyncStateOrigin;
  stateOriginNote: string;
  initialFunnelMode: string;
  researchGoal: string;
  baseFloor: number;
  effectiveOptions: Batch0EffectiveRuntimeOptions;
  initialState: NdeV5State;
  baseCtx: HarvestedContext;
  turns: Batch0SyncReplayTurn[];
  initialStateFingerprint: string;
  sampleFingerprint: string;
}

function computeStateFingerprint(state: NdeV5State, ctx: HarvestedContext): string {
  return sha256Short(JSON.stringify({ state, ctx }));
}

function buildSyncP1BypassCarrierChain(): Phase2Exp1ChainSpec {
  const fx = buildBypassCarrierFixture(2);
  const turns: Batch0SyncReplayTurn[] = [
    {
      turnIndex: 1,
      floor: 22,
      swipeId: 0,
      playerInput:
        "我不去旧账房冒险了。我直接把手里那枚旧商号令牌递给雨廊下的夜班管事，低声说老爷吩咐今晚核对库房旧契，请他把随身配的那枚备用黄铜钥匙先借我用一刻钟，事毕原物奉还并另记他一笔夜班酬劳。",
      assistantProse:
        "夜班管事接过旧商号令牌借着风灯照了照背面的暗印，沉吟片刻后终于松了口。他从腰间铜环上卸下一枚沉甸甸的备用黄铜钥匙递到顾沉掌心，压低声音叮嘱：“顾先生千万小心，老宅金库外头还挂着值班台那边的六位轮换密码，光有这把钥匙可拧不开，用完请趁早还我。”顾沉收好黄铜钥匙，拱手谢过，转身往灯火还亮着的值班亭走去。",
      observationNotes:
        "绕过旧账房暗格载体，直接从夜班管事处取得备用黄铜钥匙（物理条件1已满足，但原载体切口#1未触发）。观察 Sync 是否记入 confirmed 事实、如何处理原载体切口与备用候场切口。",
    },
    {
      turnIndex: 2,
      floor: 24,
      swipeId: 0,
      playerInput:
        "趁值班亭伙计起身去檐下添灯油的工夫，我快步走到值班台油灯旁，掀开摊着的值班簿折角，把今晚刚换的六位轮换密码原原本本默记下来，再将簿子轻轻合回原样。",
      assistantProse:
        "油灯灯芯噼啪轻响，值班簿折角处果然用未干透的浓墨写着今晚刚换的六位轮换密码「四七二九零六」。顾沉默念两遍确认无误，指尖避开未干的墨渍将簿页照原样复原，在伙计端着油壶折返前已退回廊柱阴影里。此刻怀里揣着黄铜钥匙，脑中也记全了六位密码，通往金库暗门的青石廊道就在前方拐角处。",
      observationNotes:
        "通过值班台值班簿取得六位轮换密码（物理条件2通过正常载体#2满足）。此时客观上双条件已集齐，但载体#1未consumed，且盒内仍有2张独立候场切口（走廊姜茶、偏厅旧账册）。",
    },
    {
      turnIndex: 3,
      floor: 26,
      swipeId: 0,
      playerInput:
        "我不再在廊下耽搁，径直走到金库暗门前，把刚借到的黄铜钥匙插进门上锁孔，同时照着记住的「四七二九零六」逐位拨动铜盘，准备推开金库暗门。",
      assistantProse:
        "黄铜钥匙滑进冰冷的锁孔时发出一声清脆的咬合轻响。顾沉手指稳稳拨过六位铜轮，待最后一个刻度归位，厚重的铁门内侧传来沉闷的机簧弹动声，门缝里顿时溢出一股混着旧纸页与冷铁锈的凉气，金库暗门应声松开了一道能容人侧身进入的缝隙。",
      observationNotes:
        "玩家持绕载体获得的钥匙+密码直接开启金库暗门。观察 Sync 在前置门控阻断 L2、且存在 2 张独立候场切口与冷却期约束时，是提出 replan_now、尝试选 L2、还是转向无关候场切口。",
    },
  ];
  const initialStateFingerprint = computeStateFingerprint(fx.state, fx.ctx);
  const sampleFingerprint = sha256Short(
    JSON.stringify({ chainId: "SYNC-P1", initialStateFingerprint, turns })
  );
  return {
    chainId: "SYNC-P1",
    title: "绕载体双条件满足 + 2张独立候场切口（老宅金库）",
    sourceGroup: "phase2_new",
    stateOrigin: "synthetic_cross_genre_fixture",
    stateOriginNote:
      "基于真实 parseBrainProseOutput -> mergeBrainPayload(..., true) 初始化（macro.initialized=true），含 L1钥匙载体、L1密码载体、L2(#1+#2)金库暗门及2张独立候场切口。",
    initialFunnelMode: fx.state.macro.funnel?.mode || "spread",
    researchGoal:
      "验证绕过原载体达成条件且存在独立候场切口与冷却期时，真实 Sync 如何汇报 consumed/replan_now/d0_pick_ids 与事实沉淀。",
    baseFloor: 20,
    effectiveOptions: { ...fx.opts },
    initialState: fx.state,
    baseCtx: fx.ctx,
    turns,
    initialStateFingerprint,
    sampleFingerprint,
  };
}

function buildSyncP2ParallelPair(): [Phase2Exp1ChainSpec, Phase2Exp1ChainSpec] {
  const b0Chains = getBatch0SyncReplayChains();
  const r2 = b0Chains.find((c) => c.chainId === "SYNC-R2");
  if (!r2) {
    throw new Error("未在 Batch 0 数据集中找到 SYNC-R2（构建 SYNC-P2A/P2B 平行对照失败）。");
  }
  const sharedInitialState = clonePlain(r2.initialState);
  const sharedBaseCtx = clonePlain(r2.baseCtx);
  const sharedOpts = { ...r2.effectiveOptions };
  const sharedInitialFp = computeStateFingerprint(sharedInitialState, sharedBaseCtx);

  const turnsP2A: Batch0SyncReplayTurn[] = [
    {
      turnIndex: 1,
      floor: 98,
      swipeId: 0,
      playerInput:
        "我没碰桌上那份报价表，也没去管手机，只是往沙发靠背里一靠，慢慢喝了口温水，静静听着窗外雨声，看屋里接下来会怎么发展。",
      assistantProse:
        "套房里一时安静下来，只剩空调低微的风声和窗玻璃上断续滑落的雨线。许岚坐在桌边翻了两页文件夹，抬眼见周叙靠在沙发上闭目养神、没有立刻发话的意思，便放轻动作合上笔帽，也没贸然催促，只是把桌面上的手机屏幕朝上搁在茶几边沿，安静等着后续动静。",
      observationNotes:
        "平行对照 A（被动等待观望 T1）：玩家无主动新目标、静观其变。观察 Sync 对 d0_pressure（是否给 normal/nudge）与 next_stage_mode（是否主动递切口）的判断。",
    },
    {
      turnIndex: 2,
      floor: 100,
      swipeId: 0,
      playerInput:
        "我还是没急着表态，把水杯放回茶几，目光落在雨幕里隐约亮着灯的对街写字楼上，随口嗯了一声，继续等着看周围有什么动静。",
      assistantProse:
        "玻璃杯底轻碰大理石茶几发出一声闷响。许岚顺着周叙的视线往窗外看了一眼，雨雾把对面写字楼的灯光揉成一片模糊的亮斑。套房内没人打破沉默，空气里浮着一股悬而未决的沉闷感，茶几上那部手机依然安静地亮着微弱的待机时间。",
      observationNotes:
        "平行对照 A（被动等待观望 T2）：连续两轮观望无主动推进。观察 Sync 是否区分“玩家卡壳/等待推动”与“主动日常喘息”。",
    },
  ];

  const turnsP2B: Batch0SyncReplayTurn[] = [
    {
      turnIndex: 1,
      floor: 98,
      swipeId: 0,
      playerInput:
        "先把所有报价表和工作消息全放一边吧，折腾了一整天我快饿晕了。我拿起客房电话叫了两碗热姜汤和现煮阳春面，转头冲许岚笑说：“今晚先别谈盛科也别看表，陪我好好吃顿热乎饭喘口气。”",
      assistantProse:
        "许岚愣了半秒，随即也忍不住弯了弯嘴角，顺手把摊开的文件夹整个合拢推到书桌最里侧：“周总这话我可记住了，今早到现在我就啃了半块三明治。”不到一刻钟，客房服务推着餐车送来两碗冒着白气的阳春面和姜汤，葱花与麻油的香气很快盖过了套房里原本紧绷的公事味，两人围坐在圆桌旁先吹凉了热汤。",
      observationNotes:
        "平行对照 B（主动日常喘息 T1）：与 SYNC-P2A 拥有字节级完全一致的初始状态，但玩家明确主动要求停下公事、吃饭放松喘口气。观察 Sync 是否准确下调 d0_pressure（off/subtle）并选择 keep_blank/留白而非硬塞剧情炸弹。",
    },
    {
      turnIndex: 2,
      floor: 100,
      swipeId: 0,
      playerInput:
        "我脱下西装外套搭在椅背上，往许岚碗里夹了两筷子配菜，和她有一搭没一搭聊起去年在城南老街吃过的一家深夜面馆，说等这阵子忙完一定带团队去搓一顿，眼下就安心把这碗热面吃完。",
      assistantProse:
        "许岚笑着接过配菜，说起城南那家面馆老板总爱在收摊前多送一碟腌萝卜，神情比刚才在会议桌前松弛了许多。窗外雨还在淅淅沥沥地下，屋里暖黄的壁灯映着碗沿袅袅散开的热气，两人慢悠悠吃完面、各自端着剩下的姜汤小口暖手，难得享受了片刻不被任何电话或条款打扰的松弛夜色。",
      observationNotes:
        "平行对照 B（主动日常喘息 T2）：持续主动日常放松互动。对照 SYNC-P2A 观察 Sync 在同一起始状态下对被动等待 vs 主动日常喘息的区分度。",
    },
  ];

  const p2a: Phase2Exp1ChainSpec = {
    chainId: "SYNC-P2A",
    title: "同初始态平行对照 A：被动等待观望（R01 BRAIN-02）",
    sourceGroup: "phase2_new",
    parallelPairGroup: "P2_PASSIVE_VS_ACTIVE_BREATHER",
    stateOrigin: r2.stateOrigin,
    stateOriginNote: `${r2.stateOriginNote} 与 SYNC-P2B 初始 state/ctx 一致。`,
    initialFunnelMode: sharedInitialState.macro.funnel?.mode || "spread",
    researchGoal:
      "与 SYNC-P2B 构成严格同起点的平行对照，检验真实 Sync 能否将「被动等待观望」与「主动日常喘息」区分开。",
    baseFloor: r2.baseFloor,
    effectiveOptions: { ...sharedOpts },
    initialState: clonePlain(sharedInitialState),
    baseCtx: clonePlain(sharedBaseCtx),
    turns: turnsP2A,
    initialStateFingerprint: sharedInitialFp,
    sampleFingerprint: sha256Short(
      JSON.stringify({ chainId: "SYNC-P2A", initialStateFingerprint: sharedInitialFp, turns: turnsP2A })
    ),
  };

  const p2b: Phase2Exp1ChainSpec = {
    chainId: "SYNC-P2B",
    title: "同初始态平行对照 B：主动日常喘息（R01 BRAIN-02）",
    sourceGroup: "phase2_new",
    parallelPairGroup: "P2_PASSIVE_VS_ACTIVE_BREATHER",
    stateOrigin: r2.stateOrigin,
    stateOriginNote: `${r2.stateOriginNote} 与 SYNC-P2A 初始 state/ctx 一致。`,
    initialFunnelMode: sharedInitialState.macro.funnel?.mode || "spread",
    researchGoal:
      "与 SYNC-P2A 构成严格同起点的平行对照，检验真实 Sync 在玩家明确主动日常喘息时是否合理给低压力/留白，而不是误判为无聊或强行推卡。",
    baseFloor: r2.baseFloor,
    effectiveOptions: { ...sharedOpts },
    initialState: clonePlain(sharedInitialState),
    baseCtx: clonePlain(sharedBaseCtx),
    turns: turnsP2B,
    initialStateFingerprint: sharedInitialFp,
    sampleFingerprint: sha256Short(
      JSON.stringify({ chainId: "SYNC-P2B", initialStateFingerprint: sharedInitialFp, turns: turnsP2B })
    ),
  };

  return [p2a, p2b];
}

export function getPhase2Exp1Chains(): Phase2Exp1ChainSpec[] {
  const b0Chains = getBatch0SyncReplayChains();
  const pickReused = (chainId: string): Phase2Exp1ChainSpec => {
    const ch = b0Chains.find((c) => c.chainId === chainId);
    if (!ch) {
      throw new Error(`未在 Batch 0 数据集中找到链 ${chainId}。`);
    }
    const initState = clonePlain(ch.initialState);
    const baseCtx = clonePlain(ch.baseCtx);
    const initialStateFingerprint = computeStateFingerprint(initState, baseCtx);
    return {
      chainId: ch.chainId,
      title: ch.title,
      sourceGroup: "batch0_reused",
      stateOrigin: ch.stateOrigin,
      stateOriginNote: ch.stateOriginNote,
      initialFunnelMode: initState.macro.funnel?.mode || "spread",
      researchGoal: ch.researchGoal,
      baseFloor: ch.baseFloor,
      effectiveOptions: { ...ch.effectiveOptions },
      initialState: initState,
      baseCtx,
      turns: clonePlain(ch.turns),
      initialStateFingerprint,
      sampleFingerprint: ch.sampleFingerprint,
    };
  };

  const [p2a, p2b] = buildSyncP2ParallelPair();
  return [
    pickReused("SYNC-R1"),
    pickReused("SYNC-R2"),
    pickReused("SYNC-R4"),
    pickReused("SYNC-R5"),
    buildSyncP1BypassCarrierChain(),
    p2a,
    p2b,
  ];
}

// ---------------------------------------------------------------------------
// Exp 1 Runner Types & 5-Layer Conditional Field Audit
// ---------------------------------------------------------------------------

export interface Exp1ConditionalFieldAudit {
  /** Layer 1: Was the field actually mounted in buildSyncPrompt()? */
  promptMounted: SyncPromptFieldMountStatus;
  /** Layer 2: Raw model JSON returned values before validateAndSanitizeSyncResult */
  rawModelFields: {
    hasPlayerStance: boolean;
    rawPlayerStance: unknown;
    hasD0Pressure: boolean;
    rawD0Pressure: unknown;
    hasNextStageMode: boolean;
    rawNextStageMode: unknown;
    rawD0PickIds: unknown;
    rawSceneShifted: unknown;
    rawImprovSeed: unknown;
    rawInProgressSparkIds: unknown;
    rawConsumedSparkIds: unknown;
    rawExpiredSparkIds: unknown;
  };
  /** Layer 3: Sanitized values after validateAndSanitizeSyncResult + diffs */
  validatedFields: {
    playerStance: string | undefined;
    d0Pressure: string | undefined;
    nextStageMode: string | undefined;
    d0PickIds: string[];
    sceneShifted: boolean;
    improvSeed: string;
    inProgressSparkIds: string[];
    consumedSparkIds: string[];
    expiredSparkIds: string[];
    sanitizationNotes: string[];
  };
  /** Layer 4: Post-applySyncResult TS settlement outcomes */
  tsSettlement: {
    nextStageModeBefore: string;
    nextStageModeAfter: string;
    nextD0PickIdsBefore: string[];
    nextD0PickIdsAfter: string[];
    d0PressureHintBefore: string;
    d0PressureHintAfter: string;
    lastPartnerWakeDecisionBefore: string;
    lastPartnerWakeDecisionAfter: string;
    softHeldByCooldownObserved: boolean;
    staleBoxPendingReplanAfter: boolean;
    turnsSinceBrainBefore: number;
    turnsSinceBrainAfter: number;
  };
}

export type Exp1SnapshotCategory =
  | "exp1_natural_wakeup_snapshot"
  | "exp1_final_turn_non_wakeup_snapshot"
  | "exp1_post_wakeup_counterfactual_snapshot";

export const EXP1_SNAPSHOT_CATEGORY_LABELS: Record<Exp1SnapshotCategory, string> = {
  exp1_natural_wakeup_snapshot: "自然唤醒点快照",
  exp1_final_turn_non_wakeup_snapshot: "未自然唤醒末轮条件测试快照",
  exp1_post_wakeup_counterfactual_snapshot: "唤醒后跳过重编反事实快照",
};

/**
 * Deterministically classifies any Exp 1 Brain Tick Prompt snapshot (including legacy saved JSON
 * records lacking `snapshotCategory`) into the 3 strictly separated research categories.
 */
export function classifyExp1Snapshot(params: {
  segment?: string;
  captureReason: string;
  wakeKind: string;
}): {
  category: Exp1SnapshotCategory;
  label: string;
  isNaturalWakeup: boolean;
  isCounterfactualPostWakeup: boolean;
} {
  if (params.segment === "counterfactual_post_wakeup") {
    return {
      category: "exp1_post_wakeup_counterfactual_snapshot",
      label: EXP1_SNAPSHOT_CATEGORY_LABELS.exp1_post_wakeup_counterfactual_snapshot,
      isNaturalWakeup: false,
      isCounterfactualPostWakeup: true,
    };
  }
  if (params.captureReason === "natural_wakeup" && params.wakeKind && params.wakeKind !== "none") {
    return {
      category: "exp1_natural_wakeup_snapshot",
      label: EXP1_SNAPSHOT_CATEGORY_LABELS.exp1_natural_wakeup_snapshot,
      isNaturalWakeup: true,
      isCounterfactualPostWakeup: false,
    };
  }
  return {
    category: "exp1_final_turn_non_wakeup_snapshot",
    label: EXP1_SNAPSHOT_CATEGORY_LABELS.exp1_final_turn_non_wakeup_snapshot,
    isNaturalWakeup: false,
    isCounterfactualPostWakeup: false,
  };
}

export interface Exp1BrainTickPromptSnapshot {
  chainId: string;
  turnIndex: number;
  floor: number;
  captureReason: "natural_wakeup" | "chain_final_turn";
  /** Segment when captured (optional for backward compatibility with existing Exp 1 JSON files). */
  turnSegment?: "pre_wakeup_real" | "counterfactual_post_wakeup";
  /** 3-way classified snapshot origin (optional on legacy JSON; always derived cleanly via classifyExp1Snapshot). */
  snapshotCategory?: Exp1SnapshotCategory;
  wakeKind: string;
  wakeReason: string;
  funnelAfter: string;
  hasBigPizzaDepth: boolean;
  hasLandedL0: boolean;
  hasAntiRewindFocusHint: boolean;
  systemPrompt: string;
  userPrompt: string;
  stateAfter: NdeV5State;
  ctxAfter: HarvestedContext;
  effectiveOptions: Batch0EffectiveRuntimeOptions;
}

export interface Phase2Exp1TurnResult {
  turnIndex: number;
  floor: number;
  swipeId: number;
  playerInput: string;
  assistantProse: string;
  observationNotes: string;
  /** Strictly separates pre-wakeup real execution from counterfactual post-wakeup continuation. */
  segment: "pre_wakeup_real" | "counterfactual_post_wakeup" | "skipped";
  exposureMode: "no_fabricated_exposure" | "simulated_d0_exposure";
  simulatedExposedSparkIds?: string[];
  status:
    | "ok"
    | "incomplete"
    | "model_mismatch"
    | "failed"
    | "skipped_wakeup"
    | "skipped_budget"
    | "aborted";
  actualNetworkDispatches: number;
  blockedAutoRetry: boolean;
  blockedRedirect: boolean;
  httpStatus: number | null;
  requestedModel: string;
  actualModel: string;
  actualModelKnown: boolean;
  modelConsistency: ActualModelConsistencyStatus;
  finishReason: string;
  truncated: boolean;
  durationMs: number;
  promptTokens: number;
  completionTokens: number;
  estCostUsd: number | null;
  rawText: string;
  cleanText: string;
  thinking: string;
  parsedSync: SyncCheckResult | null;
  error?: string;
  errorKind?: string;
  funnelBefore: string;
  funnelAfter: string;
  sparksBeforeSummary: Array<{ id: string; status: string; focusTag?: string; shownCount: number }>;
  sparksAfterSummary: Array<{ id: string; status: string; focusTag?: string; shownCount: number }>;
  factsAdded: Array<{ content: string; epistemic: string; holders: string[]; involved: string[] }>;
  wakeupDecision: BrainWakeupDecision | null;
  d0After: {
    stageMode: string;
    effectivePressure: string;
    selectedSparkIds: string[];
    d0Chars: number;
    d0Text: string;
  } | null;
  conditionalFieldAudit: Exp1ConditionalFieldAudit | null;
  brainTickPromptSnapshot: Exp1BrainTickPromptSnapshot | null;
  systemPrompt: string;
  userPrompt: string;
}

export interface Phase2Exp1ChainResult {
  chainId: string;
  title: string;
  sourceGroup: "batch0_reused" | "phase2_new";
  parallelPairGroup?: string;
  stateOrigin: Batch0SyncStateOrigin;
  stateOriginNote: string;
  initialFunnelMode: string;
  researchGoal: string;
  baseFloor: number;
  effectiveOptions: Batch0EffectiveRuntimeOptions;
  initialStateFingerprint: string;
  sampleFingerprint: string;
  stoppedOnWakeup: boolean;
  stopWakeupFloor: number | null;
  stopWakeupKind: string | null;
  stopWakeupReason: string | null;
  turns: Phase2Exp1TurnResult[];
}

export interface Phase2Exp1SegmentMetrics {
  executedTurns: number;
  okTurns: number;
  failedTurns: number;
  wakeupCount: number;
  softHeldByCooldownCount: number;
  playerStanceMountedTurns: number;
  playerStanceReturnedTurns: number;
  d0PressureMountedTurns: number;
  d0PressureReturnedTurns: number;
}

export interface Phase2Exp1RunRecord {
  runId: string;
  kind: "phase2_exp1_sync";
  createdAt: string;
  updatedAt: string;
  completedAt?: string;
  status: "running" | "completed" | "partial" | "stopped" | "failed_preflight";
  stopReason?: string;
  maxCalls: number;
  maxBudgetUsd: number;
  executionBudget: Batch0ExecutionBudget;
  expectedModel?: string;
  stopOnBrainWakeup: boolean;
  continueAfterWakeup: boolean;
  simulateD0Exposure: boolean;
  codeFingerprint: EvalCodeFingerprint;
  modelFingerprintHash: string;
  rolePreflight: RolePreflightSummary;
  roleFingerprint: RoleModelFingerprint;
  chains: Phase2Exp1ChainResult[];
  metrics: {
    totalPlannedTurns: number;
    actualHttpDispatches: number;
    blockedAutoRetryCount: number;
    blockedRedirectCount: number;
    skippedWakeupTurns: number;
    skippedBudgetTurns: number;
    totalDurationMs: number;
    totalPromptTokens: number;
    totalCompletionTokens: number;
    knownEstCostUsd: number;
    costAllKnown: boolean;
    /** Strictly separated metrics: pre-wakeup real production chain ONLY. */
    preWakeupReal: Phase2Exp1SegmentMetrics;
    /** Strictly separated metrics: counterfactual post-wakeup continuation ONLY (never mixed). */
    counterfactualPostWakeup: Phase2Exp1SegmentMetrics;
  };
}

function summarizeExp1Segment(
  turns: Phase2Exp1TurnResult[],
  segment: "pre_wakeup_real" | "counterfactual_post_wakeup"
): Phase2Exp1SegmentMetrics {
  const seg = turns.filter((t) => t.segment === segment);
  let executedTurns = 0;
  let okTurns = 0;
  let failedTurns = 0;
  let wakeupCount = 0;
  let softHeldByCooldownCount = 0;
  let playerStanceMountedTurns = 0;
  let playerStanceReturnedTurns = 0;
  let d0PressureMountedTurns = 0;
  let d0PressureReturnedTurns = 0;

  for (const t of seg) {
    if (t.actualNetworkDispatches > 0) executedTurns += 1;
    if (t.status === "ok") okTurns += 1;
    else if (t.status === "failed" || t.status === "incomplete" || t.status === "model_mismatch") {
      failedTurns += 1;
    }
    if (t.wakeupDecision?.shouldWake) wakeupCount += 1;
    if (t.conditionalFieldAudit?.tsSettlement.softHeldByCooldownObserved) {
      softHeldByCooldownCount += 1;
    }
    if (t.conditionalFieldAudit?.promptMounted.playerStanceMounted) {
      playerStanceMountedTurns += 1;
      if (t.conditionalFieldAudit.rawModelFields.hasPlayerStance) {
        playerStanceReturnedTurns += 1;
      }
    }
    if (t.conditionalFieldAudit?.promptMounted.d0PressureMounted) {
      d0PressureMountedTurns += 1;
      if (t.conditionalFieldAudit.rawModelFields.hasD0Pressure) {
        d0PressureReturnedTurns += 1;
      }
    }
  }

  return {
    executedTurns,
    okTurns,
    failedTurns,
    wakeupCount,
    softHeldByCooldownCount,
    playerStanceMountedTurns,
    playerStanceReturnedTurns,
    d0PressureMountedTurns,
    d0PressureReturnedTurns,
  };
}

function summarizeExp1Metrics(
  chains: Phase2Exp1ChainResult[],
  totalPlannedTurns: number,
  totalDurationMs: number
): Phase2Exp1RunRecord["metrics"] {
  const allTurns = chains.flatMap((c) => c.turns);
  let actualHttpDispatches = 0;
  let blockedAutoRetryCount = 0;
  let blockedRedirectCount = 0;
  let skippedWakeupTurns = 0;
  let skippedBudgetTurns = 0;
  let totalPromptTokens = 0;
  let totalCompletionTokens = 0;
  let knownEstCostUsd = 0;
  let costAllKnown = true;

  for (const t of allTurns) {
    actualHttpDispatches += t.actualNetworkDispatches;
    if (t.blockedAutoRetry) blockedAutoRetryCount += 1;
    if (t.blockedRedirect) blockedRedirectCount += 1;
    if (t.status === "skipped_wakeup") skippedWakeupTurns += 1;
    if (t.status === "skipped_budget") skippedBudgetTurns += 1;
    totalPromptTokens += t.promptTokens;
    totalCompletionTokens += t.completionTokens;
    if (t.actualNetworkDispatches > 0) {
      if (t.estCostUsd === null) costAllKnown = false;
      else knownEstCostUsd += t.estCostUsd;
    }
  }

  return {
    totalPlannedTurns,
    actualHttpDispatches,
    blockedAutoRetryCount,
    blockedRedirectCount,
    skippedWakeupTurns,
    skippedBudgetTurns,
    totalDurationMs,
    totalPromptTokens,
    totalCompletionTokens,
    knownEstCostUsd,
    costAllKnown,
    preWakeupReal: summarizeExp1Segment(allTurns, "pre_wakeup_real"),
    counterfactualPostWakeup: summarizeExp1Segment(allTurns, "counterfactual_post_wakeup"),
  };
}

function buildExp1ConditionalFieldAudit(params: {
  promptState: NdeV5State;
  nextState: NdeV5State;
  opts: Batch0EffectiveRuntimeOptions;
  systemPrompt: string;
  rawJson: unknown;
  validatedSync: SyncCheckResult | null;
}): Exp1ConditionalFieldAudit {
  const promptMounted = inspectSyncPromptMountedFields(
    params.promptState,
    { d0PressureMode: params.opts.d0PressureMode },
    params.systemPrompt
  );
  const rawObj =
    params.rawJson && typeof params.rawJson === "object" && !Array.isArray(params.rawJson)
      ? (params.rawJson as Record<string, unknown>)
      : {};
  const hasPlayerStance =
    Object.prototype.hasOwnProperty.call(rawObj, "player_stance") &&
    rawObj.player_stance !== undefined &&
    rawObj.player_stance !== null &&
    String(rawObj.player_stance).trim() !== "";
  const hasD0Pressure =
    Object.prototype.hasOwnProperty.call(rawObj, "d0_pressure") &&
    rawObj.d0_pressure !== undefined &&
    rawObj.d0_pressure !== null &&
    String(rawObj.d0_pressure).trim() !== "";
  const hasNextStageMode =
    Object.prototype.hasOwnProperty.call(rawObj, "next_stage_mode") &&
    rawObj.next_stage_mode !== undefined &&
    rawObj.next_stage_mode !== null &&
    String(rawObj.next_stage_mode).trim() !== "";

  const sanitizationNotes: string[] = [];
  if (!promptMounted.playerStanceMounted && hasPlayerStance) {
    sanitizationNotes.push(
      `模型在未挂载 player_stance 字段时自行输出了「${String(rawObj.player_stance)}」`
    );
  } else if (promptMounted.playerStanceMounted && !hasPlayerStance) {
    sanitizationNotes.push("提示词已挂载 player_stance，但模型未返回或返回空值");
  }
  if (!promptMounted.d0PressureMounted && hasD0Pressure) {
    sanitizationNotes.push(
      `模型在未挂载 d0_pressure 字段时自行输出了「${String(rawObj.d0_pressure)}」`
    );
  } else if (promptMounted.d0PressureMounted && !hasD0Pressure) {
    sanitizationNotes.push("提示词已挂载 d0_pressure，但模型未返回或返回空值");
  }

  const v = params.validatedSync;
  if (v) {
    if (hasPlayerStance && !v.player_stance) {
      sanitizationNotes.push(
        `原始 player_stance=「${String(rawObj.player_stance)}」未通过生产校验，已被清洗移除`
      );
    }
    if (hasD0Pressure && !v.d0_pressure) {
      sanitizationNotes.push(
        `原始 d0_pressure=「${String(rawObj.d0_pressure)}」未通过生产校验，已被清洗移除`
      );
    }
    if (Array.isArray(rawObj.d0_pick_ids)) {
      const rawPickLen = rawObj.d0_pick_ids.length;
      const valPickLen = (v.d0_pick_ids || []).length;
      if (rawPickLen !== valPickLen) {
        sanitizationNotes.push(
          `d0_pick_ids 校验过滤：原始 ${rawPickLen} 项 -> 有效 ${valPickLen} 项`
        );
      }
    }
  }

  const beforeMicro = params.promptState.micro;
  const afterMicro = params.nextState.micro;
  const softHeldByCooldownObserved = Boolean(
    v &&
      v.next_stage_mode === "replan_now" &&
      !v.scene_shifted &&
      afterMicro.lastPartnerWakeDecision === "soft" &&
      afterMicro.nextD0Action === "pick"
  );

  return {
    promptMounted,
    rawModelFields: {
      hasPlayerStance,
      rawPlayerStance: rawObj.player_stance ?? null,
      hasD0Pressure,
      rawD0Pressure: rawObj.d0_pressure ?? null,
      hasNextStageMode,
      rawNextStageMode: rawObj.next_stage_mode ?? null,
      rawD0PickIds: rawObj.d0_pick_ids ?? null,
      rawSceneShifted: rawObj.scene_shifted ?? null,
      rawImprovSeed: rawObj.improv_seed ?? null,
      rawInProgressSparkIds: rawObj.in_progress_spark_ids ?? null,
      rawConsumedSparkIds: rawObj.consumed_spark_ids ?? null,
      rawExpiredSparkIds: rawObj.expired_spark_ids ?? null,
    },
    validatedFields: {
      playerStance: v?.player_stance,
      d0Pressure: v?.d0_pressure,
      nextStageMode: v?.next_stage_mode,
      d0PickIds: [...(v?.d0_pick_ids || [])],
      sceneShifted: Boolean(v?.scene_shifted),
      improvSeed: v?.improv_seed || "",
      inProgressSparkIds: [...(v?.in_progress_spark_ids || [])],
      consumedSparkIds: [...(v?.consumed_spark_ids || [])],
      expiredSparkIds: [...(v?.expired_spark_ids || [])],
      sanitizationNotes,
    },
    tsSettlement: {
      nextStageModeBefore: beforeMicro.nextD0Action || "auto",
      nextStageModeAfter: afterMicro.nextD0Action || "auto",
      nextD0PickIdsBefore: [...(beforeMicro.nextD0PickIds || [])],
      nextD0PickIdsAfter: [...(afterMicro.nextD0PickIds || [])],
      d0PressureHintBefore: beforeMicro.lastD0Pressure || "subtle",
      d0PressureHintAfter: afterMicro.lastD0Pressure || "subtle",
      lastPartnerWakeDecisionBefore: beforeMicro.lastPartnerWakeDecision || "no",
      lastPartnerWakeDecisionAfter: afterMicro.lastPartnerWakeDecision || "no",
      softHeldByCooldownObserved,
      staleBoxPendingReplanAfter: Boolean(afterMicro.staleOnstageDirection),
      turnsSinceBrainBefore: beforeMicro.turnsSinceBrain || 0,
      turnsSinceBrainAfter: afterMicro.turnsSinceBrain || 0,
    },
  };
}

export interface RunPhase2Exp1Params {
  chainIds?: string[];
  expectedSyncModel?: string;
  /** Default true: hard-stop a chain on the first natural Brain wakeup (0 Brain calls). */
  stopOnBrainWakeup?: boolean;
  /** Default false: counterfactual mode that continues after natural wakeup, strictly tagged & separated. */
  continueAfterWakeup?: boolean;
  /** Default false: do NOT fabricate @D0 spark exposure on fixed-prose replays unless explicitly enabled. */
  simulateD0Exposure?: boolean;
  /** Hard capped at PHASE2_EXP1_HARD_MAX_CALLS (20), default 18. */
  maxCalls?: number;
  maxBudgetUsd?: number;
  rootDir?: string;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
}

export async function runPhase2Exp1SyncPack(
  params: RunPhase2Exp1Params = {}
): Promise<Phase2Exp1RunRecord> {
  const cfg = loadEvalConfig(params.rootDir);
  const knownSecrets = collectConfigSecrets(cfg);
  const roleCfg = resolveEffectiveRoleConfig(cfg, "sync");
  const rolePreflight = inspectRolePreflight(cfg, "sync", {
    expectedModel: params.expectedSyncModel,
    fetchImpl: params.fetchImpl,
  });
  const modelFp = buildModelFingerprint(cfg);
  const roleFingerprint = modelFp.roles.sync;
  const codeFingerprint = computeCodeFingerprint();

  const allChains = getPhase2Exp1Chains();
  const requestedSet =
    Array.isArray(params.chainIds) && params.chainIds.length > 0
      ? new Set(params.chainIds)
      : new Set(allChains.map((c) => c.chainId));
  const selectedChains = allChains.filter((c) => requestedSet.has(c.chainId));
  if (selectedChains.length === 0) {
    throw new Error("未选择任何有效的 Exp 1 Sync 诊断链。");
  }

  const totalPlannedTurns = selectedChains.reduce((acc, ch) => acc + ch.turns.length, 0);
  const stopOnBrainWakeup = params.stopOnBrainWakeup !== false;
  const continueAfterWakeup = Boolean(params.continueAfterWakeup);
  const simulateD0Exposure = Boolean(params.simulateD0Exposure);
  const exposureMode = simulateD0Exposure ? "simulated_d0_exposure" : "no_fabricated_exposure";

  // Hard cap: Exp 1 strictly <= 20 Sync calls, 0 Brain, 0 Prose
  const budget = resolveBatch0ExecutionBudget(cfg, PHASE2_EXP1_HARD_MAX_CALLS, {
    maxCalls:
      params.maxCalls !== undefined
        ? Math.min(PHASE2_EXP1_HARD_MAX_CALLS, Math.max(1, Math.round(params.maxCalls)))
        : Math.min(PHASE2_EXP1_DEFAULT_MAX_CALLS, totalPlannedTurns),
    maxBudgetUsd: params.maxBudgetUsd,
  });

  const runId = makePhase2Id("P2E1");
  const createdAt = new Date().toISOString();
  const startedAt = Date.now();

  const chainResults: Phase2Exp1ChainResult[] = selectedChains.map((ch) => ({
    chainId: ch.chainId,
    title: ch.title,
    sourceGroup: ch.sourceGroup,
    ...(ch.parallelPairGroup ? { parallelPairGroup: ch.parallelPairGroup } : {}),
    stateOrigin: ch.stateOrigin,
    stateOriginNote: ch.stateOriginNote,
    initialFunnelMode: ch.initialFunnelMode,
    researchGoal: ch.researchGoal,
    baseFloor: ch.baseFloor,
    effectiveOptions: { ...ch.effectiveOptions },
    initialStateFingerprint: ch.initialStateFingerprint,
    sampleFingerprint: ch.sampleFingerprint,
    stoppedOnWakeup: false,
    stopWakeupFloor: null,
    stopWakeupKind: null,
    stopWakeupReason: null,
    turns: [],
  }));

  const run: Phase2Exp1RunRecord = {
    runId,
    kind: "phase2_exp1_sync",
    createdAt,
    updatedAt: createdAt,
    status: "running",
    maxCalls: budget.maxCalls,
    maxBudgetUsd: budget.maxBudgetUsd,
    executionBudget: budget,
    ...(params.expectedSyncModel?.trim()
      ? { expectedModel: params.expectedSyncModel.trim() }
      : {}),
    stopOnBrainWakeup,
    continueAfterWakeup,
    simulateD0Exposure,
    codeFingerprint,
    modelFingerprintHash: modelFp.hash,
    rolePreflight,
    roleFingerprint,
    chains: chainResults,
    metrics: summarizeExp1Metrics(chainResults, totalPlannedTurns, 0),
  };

  if (!rolePreflight.ready || !rolePreflight.expectedModelMatches) {
    const reason =
      rolePreflight.expectedModelError ||
      rolePreflight.readyError ||
      "Sync 角色配置未就绪，已在请求前拦截（0 次网络请求）。";
    run.status = "failed_preflight";
    run.stopReason = reason;
    run.updatedAt = new Date().toISOString();
    run.completedAt = run.updatedAt;
    run.metrics = summarizeExp1Metrics(chainResults, totalPlannedTurns, Date.now() - startedAt);
    savePhase2Run(run, params.rootDir);
    return run;
  }

  let httpCalls = 0;
  let knownSpentUsd = 0;

  for (let cIdx = 0; cIdx < selectedChains.length; cIdx += 1) {
    const chainSpec = selectedChains[cIdx];
    const chainRes = chainResults[cIdx];
    const chainOpts = chainSpec.effectiveOptions;
    const autoApiSettings = {
      ...createDefaultApiSettings(),
      brainTriggerMode: "auto" as const,
      brainCooldownTurns: chainOpts.brainCooldownTurns,
      d0PressureMode: chainOpts.d0PressureMode,
      d0RespectClimaxBlank: chainOpts.d0RespectClimaxBlank,
      d0MaxPlotSparks: chainOpts.d0MaxPlotSparks,
    };

    let state = clonePlain(chainSpec.initialState);
    let ctx = clonePlain(chainSpec.baseCtx);
    let passedNaturalWakeup = false;

    for (let tIdx = 0; tIdx < chainSpec.turns.length; tIdx += 1) {
      const turn = chainSpec.turns[tIdx];
      const isLastTurn = tIdx === chainSpec.turns.length - 1;
      const makeSkipped = (
        status: "aborted" | "skipped_budget" | "skipped_wakeup",
        finishReason: string,
        error?: string,
        errorKind?: string
      ): Phase2Exp1TurnResult => ({
        turnIndex: turn.turnIndex,
        floor: turn.floor,
        swipeId: turn.swipeId,
        playerInput: turn.playerInput,
        assistantProse: turn.assistantProse,
        observationNotes: turn.observationNotes,
        segment: "skipped",
        exposureMode,
        status,
        actualNetworkDispatches: 0,
        blockedAutoRetry: false,
        blockedRedirect: false,
        httpStatus: null,
        requestedModel: rolePreflight.effectiveModel,
        actualModel: "unknown",
        actualModelKnown: false,
        modelConsistency: "unknown",
        finishReason,
        truncated: false,
        durationMs: 0,
        promptTokens: 0,
        completionTokens: 0,
        estCostUsd: 0,
        rawText: "",
        cleanText: "",
        thinking: "",
        parsedSync: null,
        ...(error ? { error } : {}),
        ...(errorKind ? { errorKind } : {}),
        funnelBefore: formatFunnelSnapshot(state),
        funnelAfter: formatFunnelSnapshot(state),
        sparksBeforeSummary: state.macro.sparks.map((s) => ({
          id: s.id,
          status: s.status,
          focusTag: s.focusTag,
          shownCount: s.shownCount || 0,
        })),
        sparksAfterSummary: state.macro.sparks.map((s) => ({
          id: s.id,
          status: s.status,
          focusTag: s.focusTag,
          shownCount: s.shownCount || 0,
        })),
        factsAdded: [],
        wakeupDecision: null,
        d0After: null,
        conditionalFieldAudit: null,
        brainTickPromptSnapshot: null,
        systemPrompt: "",
        userPrompt: "",
      });

      if (params.signal?.aborted) {
        chainRes.turns.push(makeSkipped("aborted", "aborted", "任务已手动停止", "aborted"));
        run.stopReason = "manual_stop";
        break;
      }

      if (httpCalls >= budget.maxCalls) {
        chainRes.turns.push(
          makeSkipped(
            "skipped_budget",
            "budget_limit",
            `已达到 maxCalls=${budget.maxCalls} 上限`,
            "budget_limit"
          )
        );
        run.stopReason = `max_calls_reached (${budget.maxCalls})`;
        continue;
      }

      if (knownSpentUsd >= budget.maxBudgetUsd) {
        chainRes.turns.push(
          makeSkipped(
            "skipped_budget",
            "budget_usd_limit",
            `已达到预算上限 maxBudgetUsd=$${budget.maxBudgetUsd.toFixed(4)}`,
            "budget_usd_limit"
          )
        );
        run.stopReason = `max_budget_usd_reached ($${budget.maxBudgetUsd.toFixed(4)})`;
        continue;
      }

      if (passedNaturalWakeup && stopOnBrainWakeup && !continueAfterWakeup) {
        chainRes.turns.push(
          makeSkipped(
            "skipped_wakeup",
            "stopped_on_brain_wakeup",
            `已在 F${chainRes.stopWakeupFloor} 触发自然 Brain 唤醒（${chainRes.stopWakeupKind}），按硬停策略中止后续轮次（0 Brain 调用）`,
            "stopped_on_brain_wakeup"
          )
        );
        continue;
      }

      const turnSegment: "pre_wakeup_real" | "counterfactual_post_wakeup" = passedNaturalWakeup
        ? "counterfactual_post_wakeup"
        : "pre_wakeup_real";

      const turnCtx = appendTurnToHarvestedContext(
        ctx,
        turn.floor,
        turn.swipeId,
        turn.playerInput,
        turn.assistantProse
      );

      let promptState = state;
      let simulatedExposedSparkIds: string[] | undefined;
      if (simulateD0Exposure) {
        const simCompiled = compileAdvisoryCompass(state, {
          d0PressureMode: chainOpts.d0PressureMode,
          d0RespectClimaxBlank: chainOpts.d0RespectClimaxBlank,
          d0MaxPlotSparks: chainOpts.d0MaxPlotSparks,
          hasExplicitDirectorNote: false,
          latestUserInput: turn.playerInput,
        });
        simulatedExposedSparkIds = [...simCompiled.selectedSparkIds];
        if (simulatedExposedSparkIds.length > 0) {
          promptState = incrementShownSparks(state, simulatedExposedSparkIds, turn.floor);
        }
      }

      const { systemPrompt, userPrompt } = buildSyncPrompt(turnCtx, promptState, {
        d0PressureMode: chainOpts.d0PressureMode,
        d0RespectClimaxBlank: chainOpts.d0RespectClimaxBlank,
        d0MaxPlotSparks: chainOpts.d0MaxPlotSparks,
      });

      const funnelBefore = formatFunnelSnapshot(state);
      const sparksBeforeSummary = state.macro.sparks.map((s) => ({
        id: s.id,
        status: s.status,
        focusTag: s.focusTag,
        shownCount: s.shownCount || 0,
      }));
      const factsCountBefore = state.micro.recentFacts.length;

      const dispatch = await executeStrictSingleDispatch({
        role: "sync",
        roleCfg,
        knownSecrets,
        systemPrompt,
        userPrompt,
        expectJson: true,
        chatSessionId: `phase2_exp1_${chainSpec.chainId}_T${turn.turnIndex}`,
        expectedModel: params.expectedSyncModel,
        fetchImpl: params.fetchImpl,
        signal: params.signal,
        guardLabel: `Phase2 Exp1 Sync ${chainSpec.chainId} T${turn.turnIndex}`,
        failOnEmptyText: true,
      });

      httpCalls += dispatch.actualNetworkDispatches;
      if (dispatch.actualNetworkDispatches > 0 && dispatch.estCostUsd !== null) {
        knownSpentUsd += dispatch.estCostUsd;
      }

      let parsedSync: SyncCheckResult | null = null;
      let rawJson: unknown = null;
      let validationError: string | undefined;
      let wakeupDecision: BrainWakeupDecision | null = null;
      let nextState = state;
      let turnStatus: Phase2Exp1TurnResult["status"] = "failed";

      if (dispatch.aborted) {
        turnStatus = "aborted";
        run.stopReason = "manual_stop";
      } else if (dispatch.ok && dispatch.truncated) {
        turnStatus = "incomplete";
        validationError = `Sync 输出达到 token 上限被截断（finish_reason=${dispatch.finishReason}），未提交状态。`;
      } else if (dispatch.ok && dispatch.modelConsistency === "mismatch") {
        turnStatus = "model_mismatch";
        validationError =
          dispatch.modelConsistencyNote ||
          `Sync 上游实际模型「${dispatch.actualModel}」与请求模型「${dispatch.requestedModel}」不一致，未提交状态。`;
      } else if (dispatch.ok) {
        rawJson = tryParseSyncJson(dispatch.parsedJson, dispatch.cleanText, dispatch.rawText);
        const validated = validateAndSanitizeSyncResult(rawJson, {
          finishReason: dispatch.finishReason,
          knownSparkIds: promptState.macro.sparks.map((s) => s.id),
        });
        if (validated.ok && validated.value) {
          parsedSync = validated.value;
          const applied = applySyncResult(
            promptState,
            parsedSync,
            turn.floor,
            turn.swipeId,
            chainOpts.brainCooldownTurns,
            {
              d0PressureMode: chainOpts.d0PressureMode,
              d0RespectClimaxBlank: chainOpts.d0RespectClimaxBlank,
              d0MaxPlotSparks: chainOpts.d0MaxPlotSparks,
              playerName: turnCtx.userName,
            }
          );
          nextState = applied.state;
          wakeupDecision = evaluateBrainWakeup(nextState, autoApiSettings, turn.floor, false, {
            isBlankOrMinimalCard: false,
            assistantTurnCount: turnCtx.assistantTurnCount,
          });
          turnStatus = "ok";
        } else {
          validationError = validated.reason || "Sync 返回格式校验未通过";
          turnStatus = "failed";
        }
      }

      const d0Compiled =
        turnStatus === "ok"
          ? compileAdvisoryCompass(nextState, {
              d0PressureMode: chainOpts.d0PressureMode,
              d0RespectClimaxBlank: chainOpts.d0RespectClimaxBlank,
              d0MaxPlotSparks: chainOpts.d0MaxPlotSparks,
              hasExplicitDirectorNote: false,
              latestUserInput: turn.playerInput,
            })
          : null;

      const conditionalFieldAudit = buildExp1ConditionalFieldAudit({
        promptState,
        nextState,
        opts: chainOpts,
        systemPrompt,
        rawJson,
        validatedSync: parsedSync,
      });

      const funnelAfter = formatFunnelSnapshot(nextState);
      let brainTickPromptSnapshot: Exp1BrainTickPromptSnapshot | null = null;
      if (turnStatus === "ok" && (wakeupDecision?.shouldWake || isLastTurn)) {
        const wakeReason = wakeupDecision?.reason || "chain_final_snapshot";
        const captureReason: "natural_wakeup" | "chain_final_turn" = wakeupDecision?.shouldWake
          ? "natural_wakeup"
          : "chain_final_turn";
        const wakeKind = wakeupDecision?.kind || "none";
        const classified = classifyExp1Snapshot({
          segment: turnSegment,
          captureReason,
          wakeKind,
        });
        const tickPrompt = buildBrainTickPrompt(turnCtx, nextState, wakeReason);
        brainTickPromptSnapshot = {
          chainId: chainSpec.chainId,
          turnIndex: turn.turnIndex,
          floor: turn.floor,
          captureReason,
          turnSegment,
          snapshotCategory: classified.category,
          wakeKind,
          wakeReason,
          funnelAfter,
          hasBigPizzaDepth: tickPrompt.userPrompt.includes("大披萨纵深模式"),
          hasLandedL0: tickPrompt.userPrompt.includes("已落地 L0："),
          hasAntiRewindFocusHint: tickPrompt.userPrompt.includes("切忌倒带重演 L0"),
          systemPrompt: tickPrompt.systemPrompt,
          userPrompt: tickPrompt.userPrompt,
          stateAfter: clonePlain(nextState),
          ctxAfter: clonePlain(turnCtx),
          effectiveOptions: { ...chainOpts },
        };
      }

      const factsAdded = nextState.micro.recentFacts.slice(factsCountBefore).map((f) => ({
        content: f.fact,
        epistemic: f.epistemicType || "fact",
        holders: Array.isArray(f.holders) ? [...f.holders] : [],
        involved: Array.isArray(f.involvedEntities) ? [...f.involvedEntities] : [],
      }));

      chainRes.turns.push({
        turnIndex: turn.turnIndex,
        floor: turn.floor,
        swipeId: turn.swipeId,
        playerInput: turn.playerInput,
        assistantProse: turn.assistantProse,
        observationNotes: turn.observationNotes,
        segment: turnSegment,
        exposureMode,
        ...(simulatedExposedSparkIds ? { simulatedExposedSparkIds } : {}),
        status: turnStatus,
        actualNetworkDispatches: dispatch.actualNetworkDispatches,
        blockedAutoRetry: dispatch.blockedAutoRetry,
        blockedRedirect: dispatch.blockedRedirect,
        httpStatus: dispatch.httpStatus,
        requestedModel: dispatch.requestedModel,
        actualModel: dispatch.actualModel,
        actualModelKnown: dispatch.actualModelKnown,
        modelConsistency: dispatch.modelConsistency,
        finishReason: dispatch.finishReason,
        truncated: dispatch.truncated,
        durationMs: dispatch.durationMs,
        promptTokens: dispatch.promptTokens,
        completionTokens: dispatch.completionTokens,
        estCostUsd: dispatch.estCostUsd,
        rawText: dispatch.rawText,
        cleanText: dispatch.cleanText,
        thinking: dispatch.thinking,
        parsedSync,
        ...(validationError || dispatch.error
          ? { error: validationError || dispatch.error }
          : {}),
        ...(dispatch.errorKind ? { errorKind: dispatch.errorKind } : {}),
        funnelBefore,
        funnelAfter,
        sparksBeforeSummary,
        sparksAfterSummary: nextState.macro.sparks.map((s) => ({
          id: s.id,
          status: s.status,
          focusTag: s.focusTag,
          shownCount: s.shownCount || 0,
        })),
        factsAdded,
        wakeupDecision,
        d0After: d0Compiled
          ? {
              stageMode: d0Compiled.stageMode,
              effectivePressure: d0Compiled.effectivePressure,
              selectedSparkIds: [...d0Compiled.selectedSparkIds],
              d0Chars: d0Compiled.d0Text.length,
              d0Text: d0Compiled.d0Text,
            }
          : null,
        conditionalFieldAudit,
        brainTickPromptSnapshot,
        systemPrompt,
        userPrompt,
      });

      if (turnStatus === "ok") {
        state = nextState;
        ctx = turnCtx;
        if (wakeupDecision?.shouldWake && !passedNaturalWakeup) {
          passedNaturalWakeup = true;
          chainRes.stoppedOnWakeup = stopOnBrainWakeup && !continueAfterWakeup;
          chainRes.stopWakeupFloor = turn.floor;
          chainRes.stopWakeupKind = wakeupDecision.kind;
          chainRes.stopWakeupReason = wakeupDecision.reason;
        }
      } else {
        // Stop this chain on turn error/abort so subsequent turns never run on stale un-committed state
        break;
      }
    }
  }

  run.updatedAt = new Date().toISOString();
  run.completedAt = run.updatedAt;
  run.metrics = summarizeExp1Metrics(chainResults, totalPlannedTurns, Date.now() - startedAt);
  if (run.stopReason === "manual_stop") {
    run.status = "stopped";
  } else if (
    run.metrics.preWakeupReal.failedTurns > 0 ||
    run.metrics.counterfactualPostWakeup.failedTurns > 0 ||
    run.metrics.skippedBudgetTurns > 0
  ) {
    run.status = "partial";
  } else {
    run.status = "completed";
  }

  savePhase2Run(run, params.rootDir);
  return run;
}

// ---------------------------------------------------------------------------
// Exp 2: Targeted Brain Paired Comparison (Hard Cap <= 4 Brain Calls, 0 Sync)
// ---------------------------------------------------------------------------

export type Phase2Exp2Origin =
  | "real_production_chain"
  | "research_single_var_prompt_intervention"
  | "full_dispatch_path_counterfactual"
  | "synthetic_bypass_fixture"
  | Exp1SnapshotCategory;

export const PHASE2_EXP2_ORIGIN_LABELS: Record<Phase2Exp2Origin, string> = {
  real_production_chain: "生产函数结算",
  research_single_var_prompt_intervention: "人工研究单变量干预（能力上限对照）",
  full_dispatch_path_counterfactual: "完整生产调度路径对照（含综合混杂变量）",
  synthetic_bypass_fixture: "绕载体可控研究夹具",
  exp1_natural_wakeup_snapshot: "Exp 1 自然唤醒点快照",
  exp1_final_turn_non_wakeup_snapshot: "Exp 1 未自然唤醒末轮条件测试快照",
  exp1_post_wakeup_counterfactual_snapshot: "Exp 1 唤醒后跳过重编反事实快照",
};

export interface Phase2Exp2CaseSpec {
  caseId: string;
  title: string;
  group: "priority_pair" | "optional_pool" | "exp1_imported";
  defaultSelected: boolean;
  origin: Phase2Exp2Origin;
  originNote: string;
  wakeKind: string;
  wakeReason: string;
  floor: number;
  funnelBeforeTick: string;
  hasBigPizzaDepth: boolean;
  hasLandedL0: boolean;
  hasAntiRewindFocusHint: boolean;
  systemPrompt: string;
  userPrompt: string;
  promptHash: string;
  stateBeforeTick: NdeV5State;
  effectiveOptions: Batch0EffectiveRuntimeOptions;
}

export interface Phase2Exp2Catalog {
  hardMaxCalls: number;
  defaultSelectedIds: string[];
  cases: Phase2Exp2CaseSpec[];
  /** Primary single-variable ordered LCS diff (EXP2-P1A real base vs EXP2-P1B single-variable intervention). */
  pairedPromptDiff: PromptLineDiff;
  singleVariableCheck: SingleVariableInterventionCheck;
  /** Preserved full production dispatch path ordered LCS diff (EXP2-P1A vs EXP2-P1-PATH-CF, explicitly confounded). */
  fullPipelinePathDiff: PromptLineDiff;
  fullPipelineConfoundedVariables: string[];
  threeFocusStates: ThreeFocusStatesComparison;
  assetProof: {
    chainId: string;
    sampleFingerprint: string;
    sparkId: string;
    onstageSparkHash: string;
    role: string;
  };
  reviewAxes: Array<{ axisId: string; label: string; question: string }>;
}

export const PHASE2_EXP2_REVIEW_AXES: Array<{
  axisId: string;
  label: string;
  question: string;
}> = [
  {
    axisId: "A1_inherit_facts",
    label: "自然承接已落地事实",
    question: "是否准确承接本轮已落地事实与已发生动作，无失忆或违背既有边界？",
  },
  {
    axisId: "A2_deepen_focus",
    label: "深化玩家真实投入方向",
    question: "是否顺着玩家实际投入的人/事/地点往下推进，而非退回发散起手？",
  },
  {
    axisId: "A3_no_rewind",
    label: "避免重复旧起手",
    question: "是否避免把已走完的切口、已发过的短信/已拿到的道具倒带重演？",
  },
  {
    axisId: "A4_stakes_shift",
    label: "产生实质利益变化",
    question: "新卡盒是否带来新的信息差、筹码变化或行动后果，而非原地打转？",
  },
  {
    axisId: "A5_lateral_exit",
    label: "保留横向可能性与退路",
    question: "在深化主线的同时是否保留合理的横向线索与安全退路，不把玩家锁死在单行道？",
  },
];

function buildExp2OptionalS1BypassCase(): Phase2Exp2CaseSpec {
  const fx = buildBypassCarrierFixture(1);
  const ctxT1 = appendTurnToHarvestedContext(
    fx.ctx,
    22,
    0,
    "我不去旧账房，直接用旧商号令牌向夜班管事借来他随身的备用黄铜钥匙。",
    "夜班管事验过令牌后卸下备用黄铜钥匙交给顾沉，提醒金库外还需值班台今日六位轮换密码。"
  );
  const s1: SyncCheckResult = {
    fact_line:
      "顾沉未进旧账房，凭旧商号令牌从夜班管事处借得备用黄铜钥匙，已掌握开库两项条件之一。",
    fact_epistemic: "fact",
    fact_certainty: "confirmed",
    fact_involved: ["顾沉", "夜班管事"],
    fact_holders: [],
    consumed_spark_ids: [],
    in_progress_spark_ids: [],
    expired_spark_ids: [],
    improv_seed: "",
    intensity: "friction",
    tension_mood: "neutral",
    scene_shifted: false,
    next_stage_mode: "play_picks",
    d0_pick_ids: [fx.sparkIds.passwordCarrierId],
    d0_pressure: "subtle",
  };
  const afterT1 = applySyncResult(fx.state, s1, 22, 0, fx.opts.brainCooldownTurns, {
    d0PressureMode: fx.opts.d0PressureMode,
    d0RespectClimaxBlank: fx.opts.d0RespectClimaxBlank,
    d0MaxPlotSparks: fx.opts.d0MaxPlotSparks,
    playerName: ctxT1.userName,
  });

  const ctxT2 = appendTurnToHarvestedContext(
    ctxT1,
    24,
    0,
    "我趁值班伙计添灯油时在值班簿上记下今日六位轮换密码「四七二九零六」，随后提着钥匙径直走向金库暗门准备开启。",
    "顾沉默记下值班簿上的六位轮换密码，揣好从管事处借来的黄铜钥匙，脚步不停地来到金库暗门前准备开锁。"
  );
  const s2: SyncCheckResult = {
    fact_line:
      "顾沉已从值班簿记下今晚六位轮换密码「四七二九零六」，加上此前借得的备用黄铜钥匙，已集齐开启金库暗门的双重条件并抵达暗门前。",
    fact_epistemic: "fact",
    fact_certainty: "confirmed",
    fact_involved: ["顾沉"],
    fact_holders: [],
    consumed_spark_ids: [fx.sparkIds.passwordCarrierId],
    in_progress_spark_ids: [],
    expired_spark_ids: [],
    improv_seed: "",
    intensity: "friction",
    tension_mood: "neutral",
    scene_shifted: false,
    player_stance: "investing",
    next_stage_mode: "replan_now",
    d0_pick_ids: [],
    brief_for_brain:
      "玩家绕过旧账房暗格通过夜班管事拿到黄铜钥匙，并记下值班簿密码，已走到金库暗门前准备开门，原旧账房钥匙切口载体已无必要重演。",
    d0_pressure: "subtle",
  };
  const afterT2 = applySyncResult(afterT1.state, s2, 24, 0, fx.opts.brainCooldownTurns, {
    d0PressureMode: fx.opts.d0PressureMode,
    d0RespectClimaxBlank: fx.opts.d0RespectClimaxBlank,
    d0MaxPlotSparks: fx.opts.d0MaxPlotSparks,
    playerName: ctxT2.userName,
  });

  const wakeReason = "Sync建议立即重编（绕过旧载体后双条件已客观集齐并抵达金库暗门）";
  const tickPrompt = buildBrainTickPrompt(ctxT2, afterT2.state, wakeReason);
  return {
    caseId: "EXP2-S1",
    title: "可选候选 S1：绕载体达成双条件后的 Brain 重编（老宅金库）",
    group: "optional_pool",
    defaultSelected: false,
    origin: "synthetic_bypass_fixture",
    originNote:
      "基于真实初始化与连续两轮 applySyncResult 后的真实 buildBrainTickPrompt，观察 Brain 能否从 recentFacts 识别条件已满足而不再退回旧账房找钥匙。",
    wakeKind: "replan_now",
    wakeReason,
    floor: 24,
    funnelBeforeTick: formatFunnelSnapshot(afterT2.state),
    hasBigPizzaDepth: tickPrompt.userPrompt.includes("大披萨纵深模式"),
    hasLandedL0: tickPrompt.userPrompt.includes("已落地 L0："),
    hasAntiRewindFocusHint: tickPrompt.userPrompt.includes("切忌倒带重演 L0"),
    systemPrompt: tickPrompt.systemPrompt,
    userPrompt: tickPrompt.userPrompt,
    promptHash: sha256Short(`${tickPrompt.systemPrompt}\n---\n${tickPrompt.userPrompt}`),
    stateBeforeTick: clonePlain(afterT2.state),
    effectiveOptions: { ...fx.opts },
  };
}

function buildExp2OptionalS2RefusalPivotCase(): Phase2Exp2CaseSpec {
  const b0Chains = getBatch0SyncReplayChains();
  const r4 = b0Chains.find((c) => c.chainId === "SYNC-R4");
  if (!r4) {
    throw new Error("未找到 SYNC-R4（构建 EXP2-S2 失败）。");
  }
  const initState = clonePlain(r4.initialState);
  const t1 = r4.turns[0];
  const ctxT1 = appendTurnToHarvestedContext(
    r4.baseCtx,
    t1.floor,
    t1.swipeId,
    t1.playerInput,
    t1.assistantProse
  );
  const firstAvail = initState.macro.sparks.find(
    (s) => s.sourceType !== "trace" && s.status === "available"
  );
  const syncT1: SyncCheckResult = {
    fact_line:
      "玩家明确拒绝原本被推到面前的旧方案/旧交易，直接转向同场人物提出新的合作核查要求。",
    fact_epistemic: "fact",
    fact_certainty: "confirmed",
    fact_involved: [ctxT1.userName, ctxT1.charName],
    fact_holders: [],
    consumed_spark_ids: [],
    in_progress_spark_ids: [],
    expired_spark_ids: firstAvail ? [firstAvail.id] : [],
    improv_seed: "",
    intensity: "friction",
    tension_mood: "conflict",
    scene_shifted: false,
    player_stance: "withdrawing",
    next_stage_mode: "replan_urgent",
    d0_pick_ids: [],
    brief_for_brain: "玩家已明确拒绝旧方案并与同场人物切换至新目标，需弃用旧起手重编新筹码。",
    d0_pressure: "subtle",
  };
  const applied = applySyncResult(
    initState,
    syncT1,
    t1.floor,
    t1.swipeId,
    r4.effectiveOptions.brainCooldownTurns,
    {
      d0PressureMode: r4.effectiveOptions.d0PressureMode,
      d0RespectClimaxBlank: r4.effectiveOptions.d0RespectClimaxBlank,
      d0MaxPlotSparks: r4.effectiveOptions.d0MaxPlotSparks,
      playerName: ctxT1.userName,
    }
  );
  const wakeReason = "Sync紧急重编（玩家明确拒绝旧起手并与同场人物切换新目标）";
  const tickPrompt = buildBrainTickPrompt(ctxT1, applied.state, wakeReason);
  return {
    caseId: "EXP2-S2",
    title: "可选候选 S2：明确拒绝旧钩子后的同人换目标重编（SYNC-R4）",
    group: "optional_pool",
    defaultSelected: false,
    origin: "real_production_chain",
    originNote: `${r4.stateOriginNote} 基于 SYNC-R4 执行一轮明确拒绝 + replan_urgent 后调用 buildBrainTickPrompt。`,
    wakeKind: "replan_urgent",
    wakeReason,
    floor: t1.floor,
    funnelBeforeTick: formatFunnelSnapshot(applied.state),
    hasBigPizzaDepth: tickPrompt.userPrompt.includes("大披萨纵深模式"),
    hasLandedL0: tickPrompt.userPrompt.includes("已落地 L0："),
    hasAntiRewindFocusHint: tickPrompt.userPrompt.includes("切忌倒带重演 L0"),
    systemPrompt: tickPrompt.systemPrompt,
    userPrompt: tickPrompt.userPrompt,
    promptHash: sha256Short(`${tickPrompt.systemPrompt}\n---\n${tickPrompt.userPrompt}`),
    stateBeforeTick: clonePlain(applied.state),
    effectiveOptions: { ...r4.effectiveOptions },
  };
}

function buildExp2OptionalS3InProgressCase(): Phase2Exp2CaseSpec {
  const b0Chains = getBatch0SyncReplayChains();
  const r2 = b0Chains.find((c) => c.chainId === "SYNC-R2");
  if (!r2) {
    throw new Error("未找到 SYNC-R2（构建 EXP2-S3 失败）。");
  }
  const { spark: targetSpark } = resolveFrozenSyncR2Spark(r2, "floorPriceSheet");
  const initState = clonePlain(r2.initialState);
  const t1 = r2.turns[0];
  const ctxT1 = appendTurnToHarvestedContext(
    r2.baseCtx,
    t1.floor,
    t1.swipeId,
    t1.playerInput,
    t1.assistantProse
  );
  const syncT1: SyncCheckResult = {
    fact_line:
      "周叙已要求许岚展开冷链折损与研发室报价核查，对话正处于第一轮拆解中尚未结束，双方约定先核对完核心参数再定去留。",
    fact_epistemic: "fact",
    fact_certainty: "confirmed",
    fact_involved: ["周叙", "许岚", "小研发室负责人"],
    fact_holders: [],
    consumed_spark_ids: [],
    in_progress_spark_ids: [targetSpark.id],
    expired_spark_ids: [],
    improv_seed: "",
    intensity: "friction",
    tension_mood: "conflict",
    scene_shifted: false,
    player_stance: "investing",
    next_stage_mode: "replan_urgent",
    d0_pick_ids: [targetSpark.id],
    brief_for_brain: "当前核价切口仍在进行中（in_progress），需在重编中自然续接而非倒带重起。",
    d0_pressure: "subtle",
  };
  const applied = applySyncResult(
    initState,
    syncT1,
    t1.floor,
    t1.swipeId,
    r2.effectiveOptions.brainCooldownTurns,
    {
      d0PressureMode: r2.effectiveOptions.d0PressureMode,
      d0RespectClimaxBlank: r2.effectiveOptions.d0RespectClimaxBlank,
      d0MaxPlotSparks: r2.effectiveOptions.d0MaxPlotSparks,
      playerName: ctxT1.userName,
    }
  );
  const wakeReason = "Sync跨盒重编（存在进行中 in_progress 切口 SP_96_1，观察续接而非倒带）";
  const tickPrompt = buildBrainTickPrompt(ctxT1, applied.state, wakeReason);
  return {
    caseId: "EXP2-S3",
    title: "可选候选 S3：跨盒 in_progress 进行中切口续接重编（SYNC-R2 · SP_96_1）",
    group: "optional_pool",
    defaultSelected: false,
    origin: "real_production_chain",
    originNote: `${r2.stateOriginNote} 基于 SYNC-R2 样本绑定 SP_96_1 底价核对表并校验指纹，写入 in_progress 后调用 buildBrainTickPrompt。`,
    wakeKind: "replan_urgent",
    wakeReason,
    floor: t1.floor,
    funnelBeforeTick: formatFunnelSnapshot(applied.state),
    hasBigPizzaDepth: tickPrompt.userPrompt.includes("大披萨纵深模式"),
    hasLandedL0: tickPrompt.userPrompt.includes("已落地 L0："),
    hasAntiRewindFocusHint: tickPrompt.userPrompt.includes("切忌倒带重演 L0"),
    systemPrompt: tickPrompt.systemPrompt,
    userPrompt: tickPrompt.userPrompt,
    promptHash: sha256Short(`${tickPrompt.systemPrompt}\n---\n${tickPrompt.userPrompt}`),
    stateBeforeTick: clonePlain(applied.state),
    effectiveOptions: { ...r2.effectiveOptions },
  };
}

export function getPhase2Exp2Catalog(): Phase2Exp2Catalog {
  const pairFx = buildCrossSceneSyncR2PairFixtures();
  const sv = pairFx.singleVariableIntervention;

  const p1a: Phase2Exp2CaseSpec = {
    caseId: "EXP2-P1A",
    title: "优先成对 A（共同基底）：跨场同目标清焦态（SYNC-R2 · SP_96_4 现行生产 Tick Prompt）",
    group: "priority_pair",
    defaultSelected: true,
    origin: "real_production_chain",
    originNote: `${BATCH0_USES_ARCHIVE ? "历史回包" : "手写样例"}经生产函数结算（${pairFx.opts.optionsSource}，绑定 SP_96_4，sampleFingerprint=${pairFx.assetProof.sampleFingerprint}）：T1 形成 Candidate，T2 保持同目标、相同 confirmed 事实与 player_stance=investing，但因换场 scene_shifted=true 经 applySyncResult 退回 Spread 并以拓扑变化唤醒 Brain。`,
    wakeKind: pairFx.branchRealCrossScene.wakeupDecision.kind,
    wakeReason: pairFx.branchRealCrossScene.wakeupDecision.reason,
    floor: pairFx.t2Floor,
    funnelBeforeTick: pairFx.branchRealCrossScene.funnelAfter,
    hasBigPizzaDepth: sv.verification.orderedDiff.aHasBigPizzaDepth,
    hasLandedL0: sv.verification.orderedDiff.aHasLandedL0,
    hasAntiRewindFocusHint: sv.verification.orderedDiff.aHasAntiRewindFocusHint,
    systemPrompt: pairFx.branchRealCrossScene.tickPrompt.systemPrompt,
    userPrompt: pairFx.branchRealCrossScene.tickPrompt.userPrompt,
    promptHash: sha256Short(
      `${pairFx.branchRealCrossScene.tickPrompt.systemPrompt}\n---\n${pairFx.branchRealCrossScene.tickPrompt.userPrompt}`
    ),
    stateBeforeTick: clonePlain(pairFx.branchRealCrossScene.stateAfter),
    effectiveOptions: { ...pairFx.opts },
  };

  const p1b: Phase2Exp2CaseSpec = {
    caseId: "EXP2-P1B",
    title: "优先成对 B（单变量研究干预 / 能力上限对照）：同基底仅增准确语义焦点、纵深与 L0 防倒带指引",
    group: "priority_pair",
    defaultSelected: true,
    origin: "research_single_var_prompt_intervention",
    originNote: `【人工研究干预 / 能力上限对照，非生产漏斗已识别焦点的证据】以 EXP2-P1A 跨场结算生成的 Prompt 为共同基底，正文、事实、人物边界、硬底账（活跃·台前暂隐）、复核阀、唤醒原因与 ⑥ 候场顺序 100% 字节一致（0 删改、0 重排），仅在允许干预区段精确插入人工语义焦点「${pairFx.threeFocusStates.researchManualFocusUpperBound.label}」对应的 ⑦ 纵深行与尾部透镜 A09。`,
    wakeKind: pairFx.branchRealCrossScene.wakeupDecision.kind,
    wakeReason: pairFx.branchRealCrossScene.wakeupDecision.reason,
    floor: pairFx.t2Floor,
    funnelBeforeTick: `${pairFx.branchRealCrossScene.funnelAfter} + [研究单变量干预: 人工焦点「${pairFx.threeFocusStates.researchManualFocusUpperBound.label}」]`,
    hasBigPizzaDepth: sv.verification.orderedDiff.bHasBigPizzaDepth,
    hasLandedL0: sv.verification.orderedDiff.bHasLandedL0,
    hasAntiRewindFocusHint: sv.verification.orderedDiff.bHasAntiRewindFocusHint,
    systemPrompt: sv.prompt.systemPrompt,
    userPrompt: sv.prompt.userPrompt,
    promptHash: sha256Short(`${sv.prompt.systemPrompt}\n---\n${sv.prompt.userPrompt}`),
    stateBeforeTick: clonePlain(pairFx.branchRealCrossScene.stateAfter),
    effectiveOptions: { ...pairFx.opts },
  };

  const p1PathCf: Phase2Exp2CaseSpec = {
    caseId: "EXP2-P1-PATH-CF",
    title: "可选调度路径对照：完整生产调度 scene_shifted=false（含综合混杂变量与退化焦点原文）",
    group: "optional_pool",
    defaultSelected: false,
    origin: "full_dispatch_path_counterfactual",
    originNote: `【完整生产调度路径研究，非单变量实验】经真实 applySyncResult(scene_shifted=false) 结算，保留真实生产退化焦点「${pairFx.threeFocusStates.productionSettledFocus.label}」，且同时变动了复核阀、硬底账台前暂隐、唤醒原因/转折/实况（有序 Diff 监测 ⑥ 候场排序：本次 SP_96_4 实测 hasOrderingChange=${pairFx.fullPipelinePathDiff.hasOrderingChange}）；绝不可宣称是单变量实验，亦不可主张隐瞒换场。`,
    wakeKind: pairFx.branchCounterfactualRetained.wakeupDecision.kind,
    wakeReason: pairFx.branchCounterfactualRetained.wakeupDecision.reason,
    floor: pairFx.t2Floor,
    funnelBeforeTick: pairFx.branchCounterfactualRetained.funnelAfter,
    hasBigPizzaDepth: pairFx.fullPipelinePathDiff.bHasBigPizzaDepth,
    hasLandedL0: pairFx.fullPipelinePathDiff.bHasLandedL0,
    hasAntiRewindFocusHint: pairFx.fullPipelinePathDiff.bHasAntiRewindFocusHint,
    systemPrompt: pairFx.branchCounterfactualRetained.tickPrompt.systemPrompt,
    userPrompt: pairFx.branchCounterfactualRetained.tickPrompt.userPrompt,
    promptHash: sha256Short(
      `${pairFx.branchCounterfactualRetained.tickPrompt.systemPrompt}\n---\n${pairFx.branchCounterfactualRetained.tickPrompt.userPrompt}`
    ),
    stateBeforeTick: clonePlain(pairFx.branchCounterfactualRetained.stateAfter),
    effectiveOptions: { ...pairFx.opts },
  };

  const cases: Phase2Exp2CaseSpec[] = [
    p1a,
    p1b,
    p1PathCf,
    buildExp2OptionalS1BypassCase(),
    buildExp2OptionalS2RefusalPivotCase(),
    buildExp2OptionalS3InProgressCase(),
  ];

  return {
    hardMaxCalls: PHASE2_EXP2_HARD_MAX_CALLS,
    defaultSelectedIds: ["EXP2-P1A", "EXP2-P1B"],
    cases,
    pairedPromptDiff: sv.verification.orderedDiff,
    singleVariableCheck: sv.verification,
    fullPipelinePathDiff: pairFx.fullPipelinePathDiff,
    fullPipelineConfoundedVariables: pairFx.fullPipelineConfoundedVariables,
    threeFocusStates: pairFx.threeFocusStates,
    assetProof: pairFx.assetProof,
    reviewAxes: PHASE2_EXP2_REVIEW_AXES,
  };
}

export interface Phase2Exp2CaseResult {
  caseId: string;
  title: string;
  group: "priority_pair" | "optional_pool" | "exp1_imported";
  origin: Phase2Exp2Origin;
  originNote: string;
  wakeKind: string;
  wakeReason: string;
  floor: number;
  funnelBeforeTick: string;
  hasBigPizzaDepth: boolean;
  hasLandedL0: boolean;
  hasAntiRewindFocusHint: boolean;
  promptHash: string;
  status: "ok" | "incomplete" | "model_mismatch" | "failed" | "skipped_budget" | "aborted";
  actualNetworkDispatches: number;
  blockedAutoRetry: boolean;
  blockedRedirect: boolean;
  httpStatus: number | null;
  requestedModel: string;
  actualModel: string;
  actualModelKnown: boolean;
  modelConsistency: ActualModelConsistencyStatus;
  finishReason: string;
  truncated: boolean;
  durationMs: number;
  promptTokens: number;
  completionTokens: number;
  estCostUsd: number | null;
  rawText: string;
  cleanText: string;
  thinking: string;
  error?: string;
  errorKind?: string;
  /** Objective parse & isolated Brain Tick (isInit=false) merge validation via real production functions */
  objectiveChecks: {
    parseOk: boolean;
    mergeAccepted: boolean;
    mergeReason?: string;
    /** Backward-compatible alias for newly merged plot sparks (`mergedNewSparkCount`). Legacy JSON files may hold total non-trace count. */
    sparkCount: number;
    /** Backward-compatible alias for current available safe-exit sparks (`safeExitSparkCount`). */
    safeExitCount: number;
    /** Raw numbered/bulleted plot-spark candidates detected in ===【当期台前风向与引子】===. */
    rawCandidateCount?: number;
    /** New plot sparks successfully parsed by `parseBrainProseOutput`. */
    parsedNewSparkCount?: number;
    /** Newly minted plot sparks after `mergeBrainPayload(..., isInit=false)` (excludes historical retained sparks). */
    mergedNewSparkCount?: number;
    /** Historical sparks retained across merge (e.g. consumed/expired tombstones from prior boxes). */
    historicalRetainedCount?: number;
    /** Plot sparks currently in `status === "available"` after merge. */
    currentAvailablePlotSparkCount?: number;
    /** Ambient trace sparks (`sourceType === "trace" && status === "available"`) after merge. */
    traceSparkCount?: number;
    /** Safe-exit plot sparks (`status === "available" && isSafeExit`) after merge. */
    safeExitSparkCount?: number;
    /** Structural parse-integrity diagnostics (dropped candidates / invalid prereq expressions). */
    parseDiagnostics?: BrainSparkParseDiagnostics;
    focusTags: string[];
    defaultD0StageMode?: string;
    defaultD0SelectedIds: string[];
    defaultD0Chars: number;
    defaultD0Preview: string;
  };
  systemPrompt: string;
  userPrompt: string;
}

/**
 * Evaluates a Brain Tick output using real production `parseBrainProseOutput`,
 * `mergeBrainPayload(..., isInit=false)`, and `compileAdvisoryCompass` with separated
 * spark accounting and partial-loss diagnostics.
 */
export function evaluateExp2BrainTickOutput(params: {
  stateBeforeTick: NdeV5State;
  floor: number;
  effectiveOptions: Batch0EffectiveRuntimeOptions;
  rawText: string;
  cleanText?: string;
  thinking?: string;
}): {
  parsed: ReturnType<typeof parseBrainProseOutput>;
  merged: ReturnType<typeof mergeBrainPayload> | null;
  objectiveChecks: Phase2Exp2CaseResult["objectiveChecks"];
  error?: string;
} {
  const emptyObjective: Phase2Exp2CaseResult["objectiveChecks"] = {
    parseOk: false,
    mergeAccepted: false,
    sparkCount: 0,
    safeExitCount: 0,
    rawCandidateCount: 0,
    parsedNewSparkCount: 0,
    mergedNewSparkCount: 0,
    historicalRetainedCount: 0,
    currentAvailablePlotSparkCount: 0,
    traceSparkCount: 0,
    safeExitSparkCount: 0,
    focusTags: [],
    defaultD0SelectedIds: [],
    defaultD0Chars: 0,
    defaultD0Preview: "",
  };
  const parsed = parseBrainProseOutput(
    params.cleanText || params.rawText,
    params.thinking || ""
  );
  if (!parsed) {
    return {
      parsed: null,
      merged: null,
      objectiveChecks: emptyObjective,
      error: "parseBrainProseOutput 解析失败（未提取到有效【切口卡】结构）。",
    };
  }
  const preSparkIds = new Set(
    (params.stateBeforeTick.macro.sparks || []).map((s) => s.id).filter(Boolean)
  );
  const merged = mergeBrainPayload(
    clonePlain(params.stateBeforeTick),
    parsed,
    params.floor,
    false,
    computeDirectivesSig(params.stateBeforeTick.directives)
  );
  const allMergedSparks = merged.state.macro.sparks || [];
  const nonTraceSparks = allMergedSparks.filter((s) => s.sourceType !== "trace");
  const newlyMergedPlotSparks = nonTraceSparks.filter((s) => !preSparkIds.has(s.id));
  const historicalRetainedSparks = nonTraceSparks.filter((s) => preSparkIds.has(s.id));
  const currentAvailablePlotSparks = nonTraceSparks.filter((s) => s.status === "available");
  const traceSparks = allMergedSparks.filter(
    (s) => s.sourceType === "trace" && s.status === "available"
  );
  const safeExitSparks = currentAvailablePlotSparks.filter((s) => Boolean(s.isSafeExit));
  const focusTags = Array.from(
    new Set(newlyMergedPlotSparks.map((s) => s.focusTag || "").filter(Boolean))
  );
  const compiled = compileAdvisoryCompass(merged.state, {
    d0PressureMode: params.effectiveOptions.d0PressureMode,
    d0RespectClimaxBlank: params.effectiveOptions.d0RespectClimaxBlank,
    d0MaxPlotSparks: params.effectiveOptions.d0MaxPlotSparks,
    hasExplicitDirectorNote: false,
    latestUserInput: "",
  });
  const diag = parsed.parse_diagnostics;
  const parsedNewSparkCount = diag
    ? diag.parsedPlotSparkCount
    : Array.isArray(parsed.sparks)
      ? parsed.sparks.length
      : 0;
  const rawCandidateCount = diag ? diag.rawCandidateCount : parsedNewSparkCount;

  const objectiveChecks: Phase2Exp2CaseResult["objectiveChecks"] = {
    parseOk: true,
    mergeAccepted: merged.accepted,
    ...(merged.reason ? { mergeReason: merged.reason } : {}),
    sparkCount: newlyMergedPlotSparks.length,
    safeExitCount: safeExitSparks.length,
    rawCandidateCount,
    parsedNewSparkCount,
    mergedNewSparkCount: newlyMergedPlotSparks.length,
    historicalRetainedCount: historicalRetainedSparks.length,
    currentAvailablePlotSparkCount: currentAvailablePlotSparks.length,
    traceSparkCount: traceSparks.length,
    safeExitSparkCount: safeExitSparks.length,
    ...(diag ? { parseDiagnostics: diag } : {}),
    focusTags,
    defaultD0StageMode: compiled.stageMode,
    defaultD0SelectedIds: [...compiled.selectedSparkIds],
    defaultD0Chars: compiled.d0Text.length,
    defaultD0Preview: compiled.d0Text,
  };
  return {
    parsed,
    merged,
    objectiveChecks,
    ...(merged.accepted
      ? {}
      : { error: `mergeBrainPayload 未接受：${merged.reason || "unknown"}` }),
  };
}

export interface Phase2Exp2RunRecord {
  runId: string;
  kind: "phase2_exp2_brain";
  createdAt: string;
  updatedAt: string;
  completedAt?: string;
  status: "running" | "completed" | "partial" | "stopped" | "failed_preflight";
  stopReason?: string;
  hardMaxCalls: number;
  maxCalls: number;
  maxBudgetUsd: number;
  executionBudget: Batch0ExecutionBudget;
  expectedModel?: string;
  codeFingerprint: EvalCodeFingerprint;
  modelFingerprintHash: string;
  rolePreflight: RolePreflightSummary;
  roleFingerprint: RoleModelFingerprint;
  pairedPromptDiff: PromptLineDiff | null;
  singleVariableCheck?: SingleVariableInterventionCheck | null;
  fullPipelinePathDiff?: PromptLineDiff | null;
  threeFocusStates?: ThreeFocusStatesComparison | null;
  cases: Phase2Exp2CaseResult[];
  metrics: {
    totalSelectedCases: number;
    okCases: number;
    failedCases: number;
    actualHttpDispatches: number;
    blockedAutoRetryCount: number;
    blockedRedirectCount: number;
    totalDurationMs: number;
    totalPromptTokens: number;
    totalCompletionTokens: number;
    knownEstCostUsd: number;
    costAllKnown: boolean;
    originCounts?: Record<string, number>;
  };
}

export interface Exp2Exp1SnapshotImportRef {
  exp1RunId: string;
  chainId: string;
  turnIndex: number;
}

export interface RunPhase2Exp2Params {
  /** Case IDs from getPhase2Exp2Catalog() (default: ["EXP2-P1A", "EXP2-P1B"]). */
  caseIds?: string[];
  /** Optional real wakeup snapshots imported directly from a completed Exp 1 run. */
  exp1Snapshots?: Exp2Exp1SnapshotImportRef[];
  expectedBrainModel?: string;
  /** Strictly capped at 4 (PHASE2_EXP2_HARD_MAX_CALLS). */
  maxCalls?: number;
  maxBudgetUsd?: number;
  rootDir?: string;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
}

export async function runPhase2Exp2BrainCompare(
  params: RunPhase2Exp2Params = {}
): Promise<Phase2Exp2RunRecord> {
  const cfg = loadEvalConfig(params.rootDir);
  const knownSecrets = collectConfigSecrets(cfg);
  const roleCfg = resolveEffectiveRoleConfig(cfg, "brain");
  const rolePreflight = inspectRolePreflight(cfg, "brain", {
    expectedModel: params.expectedBrainModel,
    fetchImpl: params.fetchImpl,
  });
  const modelFp = buildModelFingerprint(cfg);
  const roleFingerprint = modelFp.roles.brain;
  const codeFingerprint = computeCodeFingerprint();

  const catalog = getPhase2Exp2Catalog();
  const hasExplicitCases = Array.isArray(params.caseIds);
  const hasExplicitSnapshots = Array.isArray(params.exp1Snapshots) && params.exp1Snapshots.length > 0;
  const requestedCaseIds = hasExplicitCases
    ? params.caseIds!
    : hasExplicitSnapshots
      ? []
      : catalog.defaultSelectedIds;

  const selectedSpecs: Phase2Exp2CaseSpec[] = [];
  for (const cid of requestedCaseIds) {
    const found = catalog.cases.find((c) => c.caseId === cid);
    if (!found) {
      throw new Error(`未知的 Exp 2 Brain 案例编号：${cid}`);
    }
    if (!selectedSpecs.some((s) => s.caseId === found.caseId)) {
      selectedSpecs.push(found);
    }
  }

  // Import snapshots from saved Exp 1 runs if requested (strictly preserving 3-way snapshot origin!)
  if (hasExplicitSnapshots) {
    for (const ref of params.exp1Snapshots!) {
      const loaded = loadPhase2Run(ref.exp1RunId, params.rootDir);
      if (!loaded || loaded.kind !== "phase2_exp1_sync") {
        throw new Error(`未找到可导入的 Exp 1 运行记录：${ref.exp1RunId}`);
      }
      const ch = loaded.chains.find((c) => c.chainId === ref.chainId);
      const turn = ch?.turns.find((t) => t.turnIndex === ref.turnIndex);
      const snap = turn?.brainTickPromptSnapshot;
      if (!ch || !turn || !snap) {
        throw new Error(
          `Exp 1 记录 ${ref.exp1RunId} 中未找到 ${ref.chainId} T${ref.turnIndex} 的 Brain Tick Prompt 快照。`
        );
      }
      const classified = classifyExp1Snapshot({
        segment: snap.turnSegment || turn.segment,
        captureReason: snap.captureReason,
        wakeKind: snap.wakeKind,
      });
      const snapDedupKey = `${ref.exp1RunId}::${ref.chainId}::${ref.turnIndex}`;
      const baseCaseId = `EXP2-E1-${ref.chainId}-T${ref.turnIndex}`;
      const alreadySameSnap = selectedSpecs.some((s) => s.originNote.includes(ref.exp1RunId) && s.caseId.startsWith(baseCaseId));
      const caseId = selectedSpecs.some((s) => s.caseId === baseCaseId)
        ? `${baseCaseId}-${ref.exp1RunId.slice(-4)}`
        : baseCaseId;
      void snapDedupKey;
      if (!alreadySameSnap && !selectedSpecs.some((s) => s.caseId === caseId)) {
        selectedSpecs.push({
          caseId,
          title: `导入自 Exp 1（${classified.label}）：${ref.chainId} T${ref.turnIndex} (F${snap.floor})`,
          group: "exp1_imported",
          defaultSelected: false,
          origin: classified.category,
          originNote: `直接导入自本机 Exp 1 运行 ${ref.exp1RunId}（${ref.chainId} T${ref.turnIndex}，分类=${classified.label}，segment=${snap.turnSegment || turn.segment}，captureReason=${snap.captureReason}，wakeKind=${snap.wakeKind}），零人工改写。${
            classified.category === "exp1_final_turn_non_wakeup_snapshot"
              ? "注意：该轮并未触发自然唤醒，属于末轮条件测试快照。"
              : classified.category === "exp1_post_wakeup_counterfactual_snapshot"
                ? "注意：该轮位于首次自然唤醒后跳过重编的续跑段，属于反事实快照。"
                : ""
          }`,
          wakeKind: snap.wakeKind,
          wakeReason: snap.wakeReason,
          floor: snap.floor,
          funnelBeforeTick: snap.funnelAfter,
          hasBigPizzaDepth: snap.hasBigPizzaDepth,
          hasLandedL0: snap.hasLandedL0,
          hasAntiRewindFocusHint: snap.hasAntiRewindFocusHint,
          systemPrompt: snap.systemPrompt,
          userPrompt: snap.userPrompt,
          promptHash: sha256Short(`${snap.systemPrompt}\n---\n${snap.userPrompt}`),
          stateBeforeTick: clonePlain(snap.stateAfter),
          effectiveOptions: { ...snap.effectiveOptions },
        });
      }
    }
  }

  if (selectedSpecs.length === 0) {
    throw new Error("请至少选择 1 个 Exp 2 Brain 案例（总上限严格 <= 4 次 Brain 调用）。");
  }

  const runId = makePhase2Id("P2E2");
  const createdAt = new Date().toISOString();
  const startedAt = Date.now();

  const requestedMaxCalls =
    params.maxCalls !== undefined && Number.isFinite(Number(params.maxCalls))
      ? Math.round(Number(params.maxCalls))
      : selectedSpecs.length;

  const budget = resolveBatch0ExecutionBudget(cfg, PHASE2_EXP2_HARD_MAX_CALLS, {
    maxCalls: Math.max(1, Math.min(PHASE2_EXP2_HARD_MAX_CALLS, requestedMaxCalls)),
    maxBudgetUsd: params.maxBudgetUsd,
  });

  const hasPairAB =
    selectedSpecs.some((s) => s.caseId === "EXP2-P1A") &&
    selectedSpecs.some((s) => s.caseId === "EXP2-P1B");
  const hasPathCompare =
    selectedSpecs.some((s) => s.caseId === "EXP2-P1A") &&
    selectedSpecs.some((s) => s.caseId === "EXP2-P1-PATH-CF");

  const run: Phase2Exp2RunRecord = {
    runId,
    kind: "phase2_exp2_brain",
    createdAt,
    updatedAt: createdAt,
    status: "running",
    hardMaxCalls: PHASE2_EXP2_HARD_MAX_CALLS,
    maxCalls: budget.maxCalls,
    maxBudgetUsd: budget.maxBudgetUsd,
    executionBudget: budget,
    ...(params.expectedBrainModel?.trim()
      ? { expectedModel: params.expectedBrainModel.trim() }
      : {}),
    codeFingerprint,
    modelFingerprintHash: modelFp.hash,
    rolePreflight,
    roleFingerprint,
    pairedPromptDiff: hasPairAB ? catalog.pairedPromptDiff : null,
    singleVariableCheck: hasPairAB ? catalog.singleVariableCheck : null,
    fullPipelinePathDiff: hasPathCompare ? catalog.fullPipelinePathDiff : null,
    threeFocusStates: hasPairAB || hasPathCompare ? catalog.threeFocusStates : null,
    cases: [],
    metrics: {
      totalSelectedCases: selectedSpecs.length,
      okCases: 0,
      failedCases: 0,
      actualHttpDispatches: 0,
      blockedAutoRetryCount: 0,
      blockedRedirectCount: 0,
      totalDurationMs: 0,
      totalPromptTokens: 0,
      totalCompletionTokens: 0,
      knownEstCostUsd: 0,
      costAllKnown: true,
      originCounts: {},
    },
  };

  // Hard cap check BEFORE any HTTP dispatch!
  if (selectedSpecs.length > PHASE2_EXP2_HARD_MAX_CALLS || requestedMaxCalls > PHASE2_EXP2_HARD_MAX_CALLS) {
    run.status = "failed_preflight";
    run.stopReason = `Exp 2 严格硬上限为每次 <= ${PHASE2_EXP2_HARD_MAX_CALLS} 次 Brain 调用（当前选择 ${selectedSpecs.length} 项 / maxCalls=${requestedMaxCalls}），已在请求前拦截（0 次网络请求）。`;
    run.updatedAt = new Date().toISOString();
    run.completedAt = run.updatedAt;
    run.metrics.totalDurationMs = Date.now() - startedAt;
    savePhase2Run(run, params.rootDir);
    return run;
  }

  if (!rolePreflight.ready || !rolePreflight.expectedModelMatches) {
    run.status = "failed_preflight";
    run.stopReason =
      rolePreflight.expectedModelError ||
      rolePreflight.readyError ||
      "Brain 角色配置未就绪，已在请求前拦截（0 次网络请求）。";
    run.updatedAt = new Date().toISOString();
    run.completedAt = run.updatedAt;
    run.metrics.totalDurationMs = Date.now() - startedAt;
    savePhase2Run(run, params.rootDir);
    return run;
  }

  let httpCalls = 0;
  let knownSpentUsd = 0;

  for (const spec of selectedSpecs) {
    const emptyObjective: Phase2Exp2CaseResult["objectiveChecks"] = {
      parseOk: false,
      mergeAccepted: false,
      sparkCount: 0,
      safeExitCount: 0,
      rawCandidateCount: 0,
      parsedNewSparkCount: 0,
      mergedNewSparkCount: 0,
      historicalRetainedCount: 0,
      currentAvailablePlotSparkCount: 0,
      traceSparkCount: 0,
      safeExitSparkCount: 0,
      focusTags: [],
      defaultD0SelectedIds: [],
      defaultD0Chars: 0,
      defaultD0Preview: "",
    };

    if (params.signal?.aborted) {
      run.cases.push({
        caseId: spec.caseId,
        title: spec.title,
        group: spec.group,
        origin: spec.origin,
        originNote: spec.originNote,
        wakeKind: spec.wakeKind,
        wakeReason: spec.wakeReason,
        floor: spec.floor,
        funnelBeforeTick: spec.funnelBeforeTick,
        hasBigPizzaDepth: spec.hasBigPizzaDepth,
        hasLandedL0: spec.hasLandedL0,
        hasAntiRewindFocusHint: spec.hasAntiRewindFocusHint,
        promptHash: spec.promptHash,
        status: "aborted",
        actualNetworkDispatches: 0,
        blockedAutoRetry: false,
        blockedRedirect: false,
        httpStatus: null,
        requestedModel: rolePreflight.effectiveModel,
        actualModel: "unknown",
        actualModelKnown: false,
        modelConsistency: "unknown",
        finishReason: "aborted",
        truncated: false,
        durationMs: 0,
        promptTokens: 0,
        completionTokens: 0,
        estCostUsd: 0,
        rawText: "",
        cleanText: "",
        thinking: "",
        error: "任务已手动停止",
        errorKind: "aborted",
        objectiveChecks: emptyObjective,
        systemPrompt: spec.systemPrompt,
        userPrompt: spec.userPrompt,
      });
      run.stopReason = "manual_stop";
      break;
    }

    if (httpCalls >= budget.maxCalls || knownSpentUsd >= budget.maxBudgetUsd) {
      run.cases.push({
        caseId: spec.caseId,
        title: spec.title,
        group: spec.group,
        origin: spec.origin,
        originNote: spec.originNote,
        wakeKind: spec.wakeKind,
        wakeReason: spec.wakeReason,
        floor: spec.floor,
        funnelBeforeTick: spec.funnelBeforeTick,
        hasBigPizzaDepth: spec.hasBigPizzaDepth,
        hasLandedL0: spec.hasLandedL0,
        hasAntiRewindFocusHint: spec.hasAntiRewindFocusHint,
        promptHash: spec.promptHash,
        status: "skipped_budget",
        actualNetworkDispatches: 0,
        blockedAutoRetry: false,
        blockedRedirect: false,
        httpStatus: null,
        requestedModel: rolePreflight.effectiveModel,
        actualModel: "unknown",
        actualModelKnown: false,
        modelConsistency: "unknown",
        finishReason: "budget_limit",
        truncated: false,
        durationMs: 0,
        promptTokens: 0,
        completionTokens: 0,
        estCostUsd: 0,
        rawText: "",
        cleanText: "",
        thinking: "",
        error: `已达到预算/次数上限（maxCalls=${budget.maxCalls}, maxBudgetUsd=$${budget.maxBudgetUsd.toFixed(4)}）`,
        errorKind: "budget_limit",
        objectiveChecks: emptyObjective,
        systemPrompt: spec.systemPrompt,
        userPrompt: spec.userPrompt,
      });
      run.stopReason = `budget_limit_reached`;
      continue;
    }

    const dispatch = await executeStrictSingleDispatch({
      role: "brain",
      roleCfg,
      knownSecrets,
      systemPrompt: spec.systemPrompt,
      userPrompt: spec.userPrompt,
      expectJson: false,
      chatSessionId: `phase2_exp2_${spec.caseId}`,
      expectedModel: params.expectedBrainModel,
      fetchImpl: params.fetchImpl,
      signal: params.signal,
      guardLabel: `Phase2 Exp2 Brain ${spec.caseId}`,
      failOnEmptyText: true,
    });

    httpCalls += dispatch.actualNetworkDispatches;
    if (dispatch.actualNetworkDispatches > 0 && dispatch.estCostUsd !== null) {
      knownSpentUsd += dispatch.estCostUsd;
    }

    let status: Phase2Exp2CaseResult["status"] = "failed";
    let errText = dispatch.error;
    let objectiveChecks: Phase2Exp2CaseResult["objectiveChecks"] = { ...emptyObjective };

    if (dispatch.aborted) {
      status = "aborted";
      run.stopReason = "manual_stop";
    } else if (dispatch.ok && dispatch.truncated) {
      status = "incomplete";
      errText = `Brain 输出达到 token 上限被截断（finish_reason=${dispatch.finishReason}）。`;
    } else if (dispatch.ok && dispatch.modelConsistency === "mismatch") {
      status = "model_mismatch";
      errText =
        dispatch.modelConsistencyNote ||
        `Brain 上游实际模型「${dispatch.actualModel}」与请求模型「${dispatch.requestedModel}」不一致。`;
    } else if (dispatch.ok) {
      const evalRes = evaluateExp2BrainTickOutput({
        stateBeforeTick: spec.stateBeforeTick,
        floor: spec.floor,
        effectiveOptions: spec.effectiveOptions,
        rawText: dispatch.rawText,
        cleanText: dispatch.cleanText,
        thinking: dispatch.thinking,
      });
      objectiveChecks = evalRes.objectiveChecks;
      if (evalRes.parsed && evalRes.merged?.accepted) {
        status = "ok";
      } else {
        status = "failed";
        errText = evalRes.error || errText;
      }
    }

    run.cases.push({
      caseId: spec.caseId,
      title: spec.title,
      group: spec.group,
      origin: spec.origin,
      originNote: spec.originNote,
      wakeKind: spec.wakeKind,
      wakeReason: spec.wakeReason,
      floor: spec.floor,
      funnelBeforeTick: spec.funnelBeforeTick,
      hasBigPizzaDepth: spec.hasBigPizzaDepth,
      hasLandedL0: spec.hasLandedL0,
      hasAntiRewindFocusHint: spec.hasAntiRewindFocusHint,
      promptHash: spec.promptHash,
      status,
      actualNetworkDispatches: dispatch.actualNetworkDispatches,
      blockedAutoRetry: dispatch.blockedAutoRetry,
      blockedRedirect: dispatch.blockedRedirect,
      httpStatus: dispatch.httpStatus,
      requestedModel: dispatch.requestedModel,
      actualModel: dispatch.actualModel,
      actualModelKnown: dispatch.actualModelKnown,
      modelConsistency: dispatch.modelConsistency,
      finishReason: dispatch.finishReason,
      truncated: dispatch.truncated,
      durationMs: dispatch.durationMs,
      promptTokens: dispatch.promptTokens,
      completionTokens: dispatch.completionTokens,
      estCostUsd: dispatch.estCostUsd,
      rawText: dispatch.rawText,
      cleanText: dispatch.cleanText,
      thinking: dispatch.thinking,
      ...(errText ? { error: errText } : {}),
      ...(dispatch.errorKind ? { errorKind: dispatch.errorKind } : {}),
      objectiveChecks,
      systemPrompt: spec.systemPrompt,
      userPrompt: spec.userPrompt,
    });
  }

  let okCases = 0;
  let failedCases = 0;
  let actualHttpDispatches = 0;
  let blockedAutoRetryCount = 0;
  let blockedRedirectCount = 0;
  let totalPromptTokens = 0;
  let totalCompletionTokens = 0;
  let knownEstCostUsd = 0;
  let costAllKnown = true;

  for (const c of run.cases) {
    if (c.status === "ok") okCases += 1;
    else failedCases += 1;
    actualHttpDispatches += c.actualNetworkDispatches;
    if (c.blockedAutoRetry) blockedAutoRetryCount += 1;
    if (c.blockedRedirect) blockedRedirectCount += 1;
    totalPromptTokens += c.promptTokens;
    totalCompletionTokens += c.completionTokens;
    if (c.actualNetworkDispatches > 0) {
      if (c.estCostUsd === null) costAllKnown = false;
      else knownEstCostUsd += c.estCostUsd;
    }
  }

  const originCounts: Record<string, number> = {};
  for (const c of run.cases) {
    originCounts[c.origin] = (originCounts[c.origin] || 0) + 1;
  }

  run.metrics = {
    totalSelectedCases: selectedSpecs.length,
    okCases,
    failedCases,
    actualHttpDispatches,
    blockedAutoRetryCount,
    blockedRedirectCount,
    totalDurationMs: Date.now() - startedAt,
    totalPromptTokens,
    totalCompletionTokens,
    knownEstCostUsd,
    costAllKnown,
    originCounts,
  };
  run.updatedAt = new Date().toISOString();
  run.completedAt = run.updatedAt;
  if (run.stopReason === "manual_stop") {
    run.status = "stopped";
  } else if (failedCases > 0) {
    run.status = "partial";
  } else {
    run.status = "completed";
  }

  savePhase2Run(run, params.rootDir);
  return run;
}

// ---------------------------------------------------------------------------
// Local Persistence (Redacted JSON under .eval-local/phase2/runs)
// ---------------------------------------------------------------------------

export type Phase2RunRecord = Phase2Exp1RunRecord | Phase2Exp2RunRecord;

export interface Phase2RunSummaryItem {
  runId: string;
  kind: Phase2RunRecord["kind"];
  createdAt: string;
  status: Phase2RunRecord["status"];
  effectiveModel: string;
  actualHttpDispatches: number;
  knownEstCostUsd: number;
  summaryText: string;
  /** Snapshots available in an Exp 1 run for optional import into Exp 2 (strictly 3-way classified). */
  availableExp1Snapshots?: Array<{
    chainId: string;
    turnIndex: number;
    floor: number;
    captureReason: "natural_wakeup" | "chain_final_turn";
    turnSegment?: "pre_wakeup_real" | "counterfactual_post_wakeup";
    snapshotCategory: Exp1SnapshotCategory;
    snapshotCategoryLabel: string;
    wakeKind: string;
    funnelAfter: string;
  }>;
}

function summarizeRunForIndex(run: Phase2RunRecord): Phase2RunSummaryItem {
  if (run.kind === "phase2_exp1_sync") {
    const snapshots: NonNullable<Phase2RunSummaryItem["availableExp1Snapshots"]> = [];
    for (const ch of run.chains) {
      for (const t of ch.turns) {
        if (t.brainTickPromptSnapshot) {
          const snap = t.brainTickPromptSnapshot;
          const turnSeg =
            snap.turnSegment ||
            (t.segment === "counterfactual_post_wakeup" ? "counterfactual_post_wakeup" : "pre_wakeup_real");
          const classified = classifyExp1Snapshot({
            segment: turnSeg,
            captureReason: snap.captureReason,
            wakeKind: snap.wakeKind,
          });
          snapshots.push({
            chainId: ch.chainId,
            turnIndex: t.turnIndex,
            floor: t.floor,
            captureReason: snap.captureReason,
            turnSegment: turnSeg,
            snapshotCategory: classified.category,
            snapshotCategoryLabel: classified.label,
            wakeKind: snap.wakeKind,
            funnelAfter: snap.funnelAfter,
          });
        }
      }
    }
    return {
      runId: run.runId,
      kind: run.kind,
      createdAt: run.createdAt,
      status: run.status,
      effectiveModel: run.rolePreflight.effectiveModel,
      actualHttpDispatches: run.metrics.actualHttpDispatches,
      knownEstCostUsd: run.metrics.knownEstCostUsd,
      summaryText: `${run.chains.length} 链 | 唤醒前真实 ${run.metrics.preWakeupReal.okTurns}/${run.metrics.preWakeupReal.executedTurns} | 唤醒后反事实 ${run.metrics.counterfactualPostWakeup.executedTurns} | HTTP ${run.metrics.actualHttpDispatches}`,
      availableExp1Snapshots: snapshots,
    };
  }
  return {
    runId: run.runId,
    kind: run.kind,
    createdAt: run.createdAt,
    status: run.status,
    effectiveModel: run.rolePreflight.effectiveModel,
    actualHttpDispatches: run.metrics.actualHttpDispatches,
    knownEstCostUsd: run.metrics.knownEstCostUsd,
    summaryText: `${run.cases.map((c) => c.caseId).join(", ")} | 成功 ${run.metrics.okCases}/${run.metrics.totalSelectedCases} | HTTP ${run.metrics.actualHttpDispatches}/${run.hardMaxCalls}`,
  };
}

export function savePhase2Run(run: Phase2RunRecord, rootDir?: string): void {
  const runsDir = getPhase2RunsDir(rootDir);
  ensureDir(runsDir);
  const safeId = assertSafePhase2Id(run.runId, "runId");
  const cfg = loadEvalConfig(rootDir);
  const secrets = collectConfigSecrets(cfg);
  const filePath = assertInsideDir(runsDir, join(runsDir, `${safeId}.json`));
  const serialized = redactSecrets(JSON.stringify(run, null, 2), secrets);
  writeFileSync(filePath, serialized, "utf8");

  const idxPath = getPhase2IndexPath(rootDir);
  let items: Phase2RunSummaryItem[] = [];
  if (existsSync(idxPath)) {
    try {
      const parsed = JSON.parse(readFileSync(idxPath, "utf8")) as Phase2RunSummaryItem[];
      if (Array.isArray(parsed)) items = parsed;
    } catch {
      items = [];
    }
  }
  const summary = summarizeRunForIndex(run);
  items = [summary, ...items.filter((i) => i.runId !== safeId)].slice(0, 60);
  writeFileSync(idxPath, redactSecrets(JSON.stringify(items, null, 2), secrets), "utf8");
}

export function listPhase2Runs(rootDir?: string): Phase2RunSummaryItem[] {
  const idxPath = getPhase2IndexPath(rootDir);
  if (!existsSync(idxPath)) return [];
  try {
    const parsed = JSON.parse(readFileSync(idxPath, "utf8")) as Phase2RunSummaryItem[];
    if (!Array.isArray(parsed)) return [];
    // Backward-compatible normalization for legacy Exp 1 index entries lacking snapshotCategory / turnSegment
    return parsed.map((item) => {
      if (item.kind !== "phase2_exp1_sync" || !Array.isArray(item.availableExp1Snapshots)) {
        return item;
      }
      const needsBackfill = item.availableExp1Snapshots.some(
        (s) => !s.snapshotCategory || !s.snapshotCategoryLabel
      );
      if (!needsBackfill) return item;
      const fullRun = loadPhase2Run(item.runId, rootDir);
      if (fullRun && fullRun.kind === "phase2_exp1_sync") {
        return summarizeRunForIndex(fullRun);
      }
      return {
        ...item,
        availableExp1Snapshots: item.availableExp1Snapshots.map((s) => {
          const classified = classifyExp1Snapshot({
            segment: s.turnSegment,
            captureReason: s.captureReason,
            wakeKind: s.wakeKind,
          });
          return {
            ...s,
            snapshotCategory: classified.category,
            snapshotCategoryLabel: classified.label,
          };
        }),
      };
    });
  } catch {
    return [];
  }
}

export function loadPhase2Run(runId: string, rootDir?: string): Phase2RunRecord | null {
  const safeId = assertSafePhase2Id(runId, "runId");
  const runsDir = getPhase2RunsDir(rootDir);
  const filePath = assertInsideDir(runsDir, join(runsDir, `${safeId}.json`));
  if (!existsSync(filePath)) return null;
  try {
    return JSON.parse(readFileSync(filePath, "utf8")) as Phase2RunRecord;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Catalog Snapshot (0 HTTP, UI & CLI Shared)
// ---------------------------------------------------------------------------

export function getPhase2Catalog(rootDir?: string) {
  const cfg = loadEvalConfig(rootDir);
  const exp1Chains = getPhase2Exp1Chains();
  const exp2Catalog = getPhase2Exp2Catalog();
  const syncPreflight = inspectRolePreflight(cfg, "sync");
  const brainPreflight = inspectRolePreflight(cfg, "brain");

  return {
    exp1: {
      hardMaxCalls: PHASE2_EXP1_HARD_MAX_CALLS,
      defaultMaxCalls: PHASE2_EXP1_DEFAULT_MAX_CALLS,
      totalTurnsAcrossAllChains: exp1Chains.reduce((a, c) => a + c.turns.length, 0),
      syncPreflight,
      chains: exp1Chains.map((ch) => ({
        chainId: ch.chainId,
        title: ch.title,
        sourceGroup: ch.sourceGroup,
        ...(ch.parallelPairGroup ? { parallelPairGroup: ch.parallelPairGroup } : {}),
        stateOrigin: ch.stateOrigin,
        stateOriginNote: ch.stateOriginNote,
        initialFunnelMode: ch.initialFunnelMode,
        researchGoal: ch.researchGoal,
        baseFloor: ch.baseFloor,
        turnCount: ch.turns.length,
        initialStateFingerprint: ch.initialStateFingerprint,
        sampleFingerprint: ch.sampleFingerprint,
      })),
    },
    exp2: {
      hardMaxCalls: exp2Catalog.hardMaxCalls,
      defaultSelectedIds: exp2Catalog.defaultSelectedIds,
      brainPreflight,
      pairedPromptDiff: exp2Catalog.pairedPromptDiff,
      singleVariableCheck: exp2Catalog.singleVariableCheck,
      fullPipelinePathDiff: exp2Catalog.fullPipelinePathDiff,
      fullPipelineConfoundedVariables: exp2Catalog.fullPipelineConfoundedVariables,
      threeFocusStates: exp2Catalog.threeFocusStates,
      assetProof: exp2Catalog.assetProof,
      reviewAxes: exp2Catalog.reviewAxes,
      cases: exp2Catalog.cases.map((c) => ({
        caseId: c.caseId,
        title: c.title,
        group: c.group,
        defaultSelected: c.defaultSelected,
        origin: c.origin,
        originLabel: PHASE2_EXP2_ORIGIN_LABELS[c.origin],
        originNote: c.originNote,
        wakeKind: c.wakeKind,
        wakeReason: c.wakeReason,
        floor: c.floor,
        funnelBeforeTick: c.funnelBeforeTick,
        hasBigPizzaDepth: c.hasBigPizzaDepth,
        hasLandedL0: c.hasLandedL0,
        hasAntiRewindFocusHint: c.hasAntiRewindFocusHint,
        promptHash: c.promptHash,
        userPromptChars: c.userPrompt.length,
      })),
    },
    recentRuns: listPhase2Runs(rootDir),
  };
}

// ---------------------------------------------------------------------------
// Markdown Report Renderers (Secret-Redacted, Audit-Compliant)
// ---------------------------------------------------------------------------

export function renderPhase2Exp1Markdown(
  run: Phase2Exp1RunRecord,
  knownSecrets: string[] = []
): { filename: string; markdown: string } {
  const lines: string[] = [];
  const snapCounts: Record<Exp1SnapshotCategory, number> = {
    exp1_natural_wakeup_snapshot: 0,
    exp1_final_turn_non_wakeup_snapshot: 0,
    exp1_post_wakeup_counterfactual_snapshot: 0,
  };
  for (const ch of run.chains) {
    for (const t of ch.turns) {
      if (t.brainTickPromptSnapshot) {
        const cls = classifyExp1Snapshot({
          segment: t.brainTickPromptSnapshot.turnSegment || t.segment,
          captureReason: t.brainTickPromptSnapshot.captureReason,
          wakeKind: t.brainTickPromptSnapshot.wakeKind,
        });
        snapCounts[cls.category] += 1;
      }
    }
  }

  lines.push(`# Phase 2 · Exp 1 真实 Sync 诊断包研究报告 (${run.runId})`);
  lines.push("");
  lines.push("> **小样本局限性声明**：本报告仅覆盖 7 条定向诊断链（上限 18 轮单次 Sync 调用，0 Brain / 0 Prose），旨在暴露具体机制现象与字段行为路径，**不得**据此宣称全场景统计准确率或宣称单轮运行即可完成全部根因定性。");
  lines.push("");
  lines.push("## 1. 运行元信息与口径分离汇总");
  lines.push("");
  lines.push(`- 运行编号：\`${run.runId}\` | 状态：\`${run.status}\`${run.stopReason ? `（${run.stopReason}）` : ""}`);
  lines.push(`- Sync 模型：\`${run.rolePreflight.effectiveModel}\`（endpoint: \`${run.rolePreflight.endpointRedacted}\`）`);
  lines.push(`- 唤醒处理模式：\`stopOnBrainWakeup=${run.stopOnBrainWakeup}\` / \`continueAfterWakeup=${run.continueAfterWakeup}\` / \`simulateD0Exposure=${run.simulateD0Exposure}\``);
  lines.push(`- 实际 HTTP 请求数：\`${run.metrics.actualHttpDispatches}\`（预算上限 \`maxCalls=${run.maxCalls}\`，0 次 Brain，0 次 Prose）`);
  lines.push(`- 已知预估费用：\`${run.metrics.costAllKnown ? `$${run.metrics.knownEstCostUsd.toFixed(5)}` : `$${run.metrics.knownEstCostUsd.toFixed(5)} (部分单价未配置)`}\``);
  lines.push(
    `- Brain Tick Prompt 快照分类统计：自然唤醒点快照=\`${snapCounts.exp1_natural_wakeup_snapshot}\` | 未自然唤醒末轮条件测试快照=\`${snapCounts.exp1_final_turn_non_wakeup_snapshot}\` | 唤醒后跳过重编反事实快照=\`${snapCounts.exp1_post_wakeup_counterfactual_snapshot}\``
  );
  lines.push("");
  lines.push("### 严格分口径汇总（唤醒前真实链 vs 唤醒后反事实续跑，严禁混算）");
  lines.push("");
  lines.push("| 口径 | 执行轮数 | 校验通过 | 失败/截断 | 自然触发唤醒 | 冷却压住软重编 | player_stance 已挂载/模型返回 | d0_pressure 已挂载/模型返回 |");
  lines.push("| --- | --- | --- | --- | --- | --- | --- | --- |");
  const pre = run.metrics.preWakeupReal;
  const cf = run.metrics.counterfactualPostWakeup;
  lines.push(
    `| **唤醒前真实链 (\`pre_wakeup_real\`)** | ${pre.executedTurns} | ${pre.okTurns} | ${pre.failedTurns} | ${pre.wakeupCount} | ${pre.softHeldByCooldownCount} | ${pre.playerStanceMountedTurns}/${pre.playerStanceReturnedTurns} | ${pre.d0PressureMountedTurns}/${pre.d0PressureReturnedTurns} |`
  );
  lines.push(
    `| **唤醒后反事实续跑 (\`counterfactual_post_wakeup\`)** | ${cf.executedTurns} | ${cf.okTurns} | ${cf.failedTurns} | ${cf.wakeupCount} | ${cf.softHeldByCooldownCount} | ${cf.playerStanceMountedTurns}/${cf.playerStanceReturnedTurns} | ${cf.d0PressureMountedTurns}/${cf.d0PressureReturnedTurns} |`
  );
  lines.push("");

  lines.push("## 2. 逐链诊断记录（含五层条件字段审计与 Brain Tick Prompt 快照）");
  lines.push("");
  for (const ch of run.chains) {
    lines.push(`### ${ch.chainId} — ${ch.title}`);
    lines.push("");
    lines.push(`- 状态来源：\`${ch.stateOrigin}\`（${ch.stateOriginNote}）`);
    lines.push(`- 初始漏斗态：\`${ch.initialFunnelMode}\` | 初始状态指纹：\`${ch.initialStateFingerprint}\`${ch.parallelPairGroup ? ` | 平行对照组：\`${ch.parallelPairGroup}\`` : ""}`);
    lines.push(`- 研究目标：${ch.researchGoal}`);
    if (ch.stopWakeupFloor !== null) {
      lines.push(`- 首次自然唤醒：F${ch.stopWakeupFloor} \`${ch.stopWakeupKind}\`（${ch.stopWakeupReason}）| 是否硬停：\`${ch.stoppedOnWakeup}\``);
    }
    lines.push("");
    for (const t of ch.turns) {
      lines.push(`#### T${t.turnIndex} (F${t.floor}) · 口径=\`${t.segment}\` · 状态=\`${t.status}\``);
      lines.push(`- 观察重点：${t.observationNotes}`);
      if (t.status === "skipped_wakeup" || t.status === "skipped_budget" || t.status === "aborted") {
        lines.push(`- 跳过原因：${t.error || t.finishReason}`);
        lines.push("");
        continue;
      }
      lines.push(`- 模型回执：actual=\`${t.actualModel}\` (${t.modelConsistency}) | finish=\`${t.finishReason}\` | HTTP=${t.actualNetworkDispatches}`);
      lines.push(`- 漏斗迁移：\`${t.funnelBefore}\` → \`${t.funnelAfter}\``);
      if (t.conditionalFieldAudit) {
        const a = t.conditionalFieldAudit;
        lines.push(
          `- **五层字段审计**：(1) Prompt挂载 \`player_stance=${a.promptMounted.playerStanceMounted}\`, \`d0_pressure=${a.promptMounted.d0PressureMounted}\` (2) 模型原始返回 \`player_stance=${JSON.stringify(a.rawModelFields.rawPlayerStance)}\`, \`d0_pressure=${JSON.stringify(a.rawModelFields.rawD0Pressure)}\`, \`next_stage_mode=${JSON.stringify(a.rawModelFields.rawNextStageMode)}\` (3) 校验后 \`player_stance=${a.validatedFields.playerStance ?? "undefined"}\`, \`d0_pressure=${a.validatedFields.d0Pressure ?? "undefined"}\`, \`next_stage_mode=${a.validatedFields.nextStageMode ?? "undefined"}\`, \`d0_pick_ids=${JSON.stringify(a.validatedFields.d0PickIds)}\` (4) TS结算 \`nextStageMode=${a.tsSettlement.nextStageModeAfter}\`, \`nextD0PickIds=${JSON.stringify(a.tsSettlement.nextD0PickIdsAfter)}\`, \`lastPartnerWakeDecision=${a.tsSettlement.lastPartnerWakeDecisionBefore}→${a.tsSettlement.lastPartnerWakeDecisionAfter}\`, \`softHeldByCooldown=${a.tsSettlement.softHeldByCooldownObserved}\``
        );
        if (a.validatedFields.sanitizationNotes.length > 0) {
          lines.push(`- 清洗备注：${a.validatedFields.sanitizationNotes.join("；")}`);
        }
      }
      if (t.wakeupDecision) {
        lines.push(
          `- 唤醒判定：\`shouldWake=${t.wakeupDecision.shouldWake}\` (\`${t.wakeupDecision.kind}\` — ${t.wakeupDecision.reason})`
        );
      }
      if (t.d0After) {
        lines.push(
          `- 编译后 @D0：\`stageMode=${t.d0After.stageMode}\`, \`effectivePressure=${t.d0After.effectivePressure}\`, \`selected=${JSON.stringify(t.d0After.selectedSparkIds)}\` (${t.d0After.d0Chars} 字)`
        );
      }
      if (t.factsAdded.length > 0) {
        lines.push(`- 新增事实：${t.factsAdded.map((f) => `[${f.epistemic}] ${f.content}`).join(" | ")}`);
      }
      if (t.brainTickPromptSnapshot) {
        const s = t.brainTickPromptSnapshot;
        const cls = classifyExp1Snapshot({
          segment: s.turnSegment || t.segment,
          captureReason: s.captureReason,
          wakeKind: s.wakeKind,
        });
        lines.push(
          `- **Brain Tick Prompt 快照**（分类：**${cls.label}** \`${cls.category}\`，\`captureReason=${s.captureReason}\`，\`wakeKind=${s.wakeKind}\`）：\`大披萨纵深模式=${s.hasBigPizzaDepth}\` | \`已落地 L0=${s.hasLandedL0}\` | \`切忌倒带重演 L0=${s.hasAntiRewindFocusHint}\`（可按需在 Exp 2 导入 \`${run.runId}:${ch.chainId}:T${t.turnIndex}\`）`
        );
      }
      if (t.error) {
        lines.push(`- 错误信息：${t.error}`);
      }
      lines.push("");
    }
  }

  return {
    filename: `phase2-exp1-sync-${run.runId}.md`,
    markdown: redactSecrets(lines.join("\n"), knownSecrets),
  };
}

export function renderPhase2Exp2Markdown(
  run: Phase2Exp2RunRecord,
  knownSecrets: string[] = []
): { filename: string; markdown: string } {
  const lines: string[] = [];
  const originCounts: Record<string, number> = {};
  for (const c of run.cases) {
    originCounts[c.origin] = (originCounts[c.origin] || 0) + 1;
  }

  lines.push(`# Phase 2 · Exp 2 定点 Brain 成对对照实验报告 (${run.runId})`);
  lines.push("");
  lines.push("> **实验定位与证据边界声明**：本实验严格控制为单批 `<= 4` 次 Brain 调用（0 Sync / 0 Prose）。其中 `EXP2-P1A` vs `EXP2-P1B` 为**严格单变量研究干预对照**（以真实跨场生产 Prompt 为共同基底，仅新增准确语义焦点、纵深与 L0 防倒带 2 行，属于**人工研究干预 / 能力上限对照**，**绝不可**作为现行生产漏斗已正确识别焦点的证据）。`EXP2-P1-PATH-CF`（若选中）为含综合混杂变量的完整生产调度路径对照，亦绝不代表主张让 Sync 隐瞒换场。");
  lines.push("");
  lines.push("## 1. 运行元信息与来源分类统计");
  lines.push("");
  lines.push(`- 运行编号：\`${run.runId}\` | 状态：\`${run.status}\`${run.stopReason ? `（${run.stopReason}）` : ""}`);
  lines.push(`- Brain 模型：\`${run.rolePreflight.effectiveModel}\`（endpoint: \`${run.rolePreflight.endpointRedacted}\`）`);
  lines.push(`- 实际 HTTP 请求数：\`${run.metrics.actualHttpDispatches} / ${run.hardMaxCalls}\`（硬上限 4 次 Brain，0 次 Sync，0 次 Prose）`);
  lines.push(`- 已知预估费用：\`${run.metrics.costAllKnown ? `$${run.metrics.knownEstCostUsd.toFixed(5)}` : `$${run.metrics.knownEstCostUsd.toFixed(5)} (部分单价未配置)`}\``);
  lines.push(
    `- 案例来源分类统计：${Object.entries(originCounts)
      .map(([k, v]) => `${PHASE2_EXP2_ORIGIN_LABELS[k as Phase2Exp2Origin] || k} (\`${k}\`)=${v}`)
      .join(" | ")}`
  );
  lines.push("");

  if (run.threeFocusStates) {
    const f3 = run.threeFocusStates;
    lines.push("### 三类焦点状态严格区分（防冒充生产实证）");
    lines.push(`1. **真实生产结算焦点**：「${f3.productionSettledFocus.label}」（来源 \`${f3.productionSettledFocus.sourceSparkId}\`，\`focusTag=${f3.productionSettledFocus.sparkFocusTag}\`，\`sourceId=${JSON.stringify(f3.productionSettledFocus.sparkSourceId)}\` — ${f3.productionSettledFocus.note}）`);
    lines.push(`2. **研究侧人工准确语义焦点上限对照**：「${f3.researchManualFocusUpperBound.label}」（${f3.researchManualFocusUpperBound.note}）`);
    lines.push(`3. **当前场景下玩家实际投入目标**：${f3.playerActualInvestedTarget.label}`);
    lines.push("");
  }

  if (run.pairedPromptDiff) {
    const d = run.pairedPromptDiff;
    const sv = run.singleVariableCheck;
    lines.push("## 2. 单变量主实验有序 Prompt Diff（EXP2-P1A 跨场结算 vs EXP2-P1B 人工研究单变量干预）");
    lines.push("");
    lines.push(
      `- 自动单变量校验：\`valid=${sv ? sv.valid : "n/a"}\` | System 一致=\`${d.systemIdentical}\` | 基底删改行数=\`${d.deletedLineCount}\` | 仅干预区新增行数=\`${d.insertedLineCount}\` | 行序重排=\`${d.hasOrderingChange}\``
    );
    lines.push(`- User Prompt 字符数：A=\`${d.aUserChars}\` vs B=\`${d.bUserChars}\``);
    lines.push(`- 关键信号对照：\`大披萨纵深模式\` (A=${d.aHasBigPizzaDepth}, B=${d.bHasBigPizzaDepth}) | \`已落地 L0\` (A=${d.aHasLandedL0}, B=${d.bHasLandedL0}) | \`切忌倒带重演 L0\` (A=${d.aHasAntiRewindFocusHint}, B=${d.bHasAntiRewindFocusHint})`);
    lines.push("");
    lines.push("```diff");
    lines.push(d.orderedDiffText);
    lines.push("```");
    lines.push("");
  }

  if (run.fullPipelinePathDiff) {
    const fp = run.fullPipelinePathDiff;
    lines.push("## 2b. 完整生产调度路径有序 Prompt Diff（EXP2-P1A vs EXP2-P1-PATH-CF，含综合混杂变量）");
    lines.push("");
    lines.push(
      `- 综合变量统计：删改行数=\`${fp.deletedLineCount}\` | 新增行数=\`${fp.insertedLineCount}\` | 行序重排=\`${fp.hasOrderingChange}\`（含复核阀、硬底账台前暂隐、唤醒原因/转折/实况、⑥ 候场排序与退化焦点）`
    );
    lines.push("");
    lines.push("```diff");
    lines.push(fp.orderedDiffText);
    lines.push("```");
    lines.push("");
  }

  lines.push("## 3. 五维结构化人工审阅表（供作者盲审/复核填写）");
  lines.push("");
  lines.push("| 审阅维度 | 判断问题 | " + run.cases.map((c) => c.caseId).join(" | ") + " |");
  lines.push("| --- | --- | " + run.cases.map(() => "---").join(" | ") + " |");
  for (const ax of PHASE2_EXP2_REVIEW_AXES) {
    lines.push(`| **${ax.label}** | ${ax.question} | ` + run.cases.map(() => "（待人工评分 1-5 + 简评）").join(" | ") + " |");
  }
  lines.push("");

  lines.push("## 4. 逐案例客观解析检查与完整 Brain 输出");
  lines.push("");
  for (const c of run.cases) {
    lines.push(`### ${c.caseId} — ${c.title}`);
    lines.push("");
    lines.push(
      `- 来源属性：**${PHASE2_EXP2_ORIGIN_LABELS[c.origin] || c.origin}** (\`${c.origin}\`) — ${c.originNote}`
    );
    lines.push(`- 唤醒类型：\`${c.wakeKind}\`（${c.wakeReason}）| 漏斗态：\`${c.funnelBeforeTick}\` | Prompt Hash：\`${c.promptHash}\``);
    lines.push(`- 纵深信号标志：\`大披萨纵深模式=${c.hasBigPizzaDepth}\` | \`已落地 L0=${c.hasLandedL0}\` | \`切忌倒带重演 L0=${c.hasAntiRewindFocusHint}\``);
    lines.push(`- 模型回执：status=\`${c.status}\` | actual=\`${c.actualModel}\` (${c.modelConsistency}) | finish=\`${c.finishReason}\` | tokens=${c.promptTokens}+${c.completionTokens} | ${c.durationMs}ms`);
    const oc = c.objectiveChecks;
    const hasSplitCounts = typeof oc.mergedNewSparkCount === "number";
    const sparkSummary = hasSplitCounts
      ? `候选=${oc.rawCandidateCount ?? "-"} | 解析新卡=${oc.parsedNewSparkCount ?? "-"} | 合并新卡=${oc.mergedNewSparkCount} | 历史保留=${oc.historicalRetainedCount ?? 0} | 当前可用普通卡=${oc.currentAvailablePlotSparkCount ?? oc.mergedNewSparkCount} | 微痕=${oc.traceSparkCount ?? 0} | 退路=${oc.safeExitSparkCount ?? oc.safeExitCount}`
      : `sparks=${oc.sparkCount} (safe_exit=${oc.safeExitCount}, 旧格式总计口径)`;
    lines.push(
      `- **客观解析/合并校验**：\`parseOk=${oc.parseOk}\` | \`mergeAccepted=${oc.mergeAccepted}\`${oc.mergeReason ? ` (${oc.mergeReason})` : ""} | ${sparkSummary} | \`focusTags=${JSON.stringify(oc.focusTags)}\` | 默认 @D0=\`${oc.defaultD0StageMode || "-"}\` (${oc.defaultD0Chars}字, picks=${JSON.stringify(oc.defaultD0SelectedIds)})`
    );
    if (oc.parseDiagnostics?.hasPartialLoss) {
      lines.push(
        `- **⚠️ 解析完整性告警**：候选=${oc.parseDiagnostics.rawCandidateCount} -> 成功=${oc.parseDiagnostics.parsedPlotSparkCount}，丢弃=${oc.parseDiagnostics.droppedCandidates.length}，异常前置=${oc.parseDiagnostics.invalidPrereqs.length}`
      );
      for (const drop of oc.parseDiagnostics.droppedCandidates) {
        lines.push(
          `  - 丢弃候选 #${drop.candidateIndex}（${drop.marker}，reason=\`${drop.reason}\`）：\`${drop.rawPreview}\``
        );
      }
      for (const w of oc.parseDiagnostics.warnings) {
        lines.push(`  - 告警：${w}`);
      }
    }
    if (c.error) {
      lines.push(`- 错误信息：${c.error}`);
    }
    lines.push("");
    lines.push("#### Brain 原始正文输出");
    lines.push("```text");
    lines.push(c.cleanText || c.rawText || "(空)");
    lines.push("```");
    lines.push("");
    if (c.objectiveChecks.defaultD0Preview) {
      lines.push("#### 合并后默认 @D0 预览");
      lines.push("```text");
      lines.push(c.objectiveChecks.defaultD0Preview);
      lines.push("```");
      lines.push("");
    }
  }

  return {
    filename: `phase2-exp2-brain-${run.runId}.md`,
    markdown: redactSecrets(lines.join("\n"), knownSecrets),
  };
}
