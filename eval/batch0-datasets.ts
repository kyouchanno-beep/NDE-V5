import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { compileAdvisoryCompass } from "../nde-v5/firewall.ts";
import { parseBrainProseOutput } from "../nde-v5/llm.ts";
import {
  clonePlain,
  computeDirectivesSig,
  createDefaultApiSettings,
  createDefaultState,
  mergeBrainPayload,
} from "../nde-v5/state.ts";
import type { D0PressureMode, HarvestedContext, NdeV5State } from "../nde-v5/types.ts";
import { computeCodeFingerprint, type EvalCodeFingerprint } from "./config-store.ts";
import {
  detectEvalOnstageSpoilerRisk,
  resolveDailyBrainSource,
} from "./single-brain.ts";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const REPO_ROOT = resolve(__dirname, "..");

export const BATCH0_PRODUCTION_ENGINE_VERSION = "V5.3.3";
export const BATCH0_FROZEN_BASELINE_REL_PATH = "eval/batch0-frozen-baseline.json";

export type Batch0ArmId = "A" | "B" | "C" | "D";
export type Batch0InputKind = "followup" | "pivot";

export interface Batch0EffectiveRuntimeOptions {
  d0PressureMode: D0PressureMode;
  d0RespectClimaxBlank: boolean;
  d0MaxPlotSparks: 1 | 2 | 3;
  brainCooldownTurns: number;
  optionsSource: string;
}

export interface Batch0SharedPublicContext {
  /** Strictly neutral scene title safe for anonymous blind review (NO BRAIN-01/02/07, NO 大披萨/纵深重编/给定收束态). */
  neutralSceneTitle: string;
  neutralGenre: string;
  playerRole: string;
  cardBoundRole: string;
  presentCharacters: string[];
  knownOffstageCharacters: string[];
  sceneSetting: string;
  playerKnownFacts: string[];
  npcKnowledgeBoundaries: string[];
  unconfirmedSpeculations: string[];
}

export interface Batch0ProseInputSpec {
  inputId: string;
  kind: Batch0InputKind;
  label: string;
  text: string;
}

export interface Batch0ProseCaseSpec {
  caseId: string;
  sourceKind: "builtin_daily";
  sourceId: string;
  refFile: string;
  title: string;
  genre: string;
  baseFloor: number;
  charName: string;
  userName: string;
  sharedContext: Batch0SharedPublicContext;
  /** Legacy compatibility summary derived from sharedContext (never ambiguously paired under charName). */
  publicBackstory: string;
  recentPublicTurns: Array<{ floor: number; role: "user" | "assistant"; text: string }>;
  effectiveOptions: Batch0EffectiveRuntimeOptions;
  expectedArmBChars: number;
  expectedArmCChars: number;
  armBText: string;
  armCText: string;
  armDBlock: string;
  armDText: string;
  armBHash: string;
  armCHash: string;
  armDHash: string;
  selectedSparkIds: string[];
  d0HeaderMatchesArmC: boolean;
  forbiddenOnstageTerms: string[];
  armDSpoilerAudit: { hit: boolean; detail: string; forbiddenHits: string[] };
  inputs: Batch0ProseInputSpec[];
  mergedState: NdeV5State;
  ctx: HarvestedContext;
  sampleFingerprint: string;
}

export interface Batch0SyncReplayTurn {
  turnIndex: number;
  floor: number;
  swipeId: number;
  playerInput: string;
  assistantProse: string;
  observationNotes: string;
  /** True on turns specifically designed to observe Converged cross-scene investing when Sync legitimately leaves improv_seed empty. */
  observeCrossSceneNoImprovSeed?: boolean;
}

export type Batch0SyncStateOrigin =
  | "unmodified_production_merged"
  | "synthetic_cross_genre_fixture"
  | "controlled_counterfactual_override";

export interface Batch0SyncReplayChain {
  chainId: string;
  title: string;
  category: "core_pack3" | "extra_research";
  stateOrigin: Batch0SyncStateOrigin;
  stateOriginNote: string;
  researchGoal: string;
  baseFloor: number;
  effectiveOptions: Batch0EffectiveRuntimeOptions;
  initialState: NdeV5State;
  baseCtx: HarvestedContext;
  turns: Batch0SyncReplayTurn[];
  sampleFingerprint: string;
}

export interface Batch0SmallPizzaConfig {
  caseId: "BRAIN-01";
  sourceKind: "builtin_daily";
  refFile: string;
  title: string;
  baseFloor: number;
  maxTurnsBudget: 5;
  sharedContext: Batch0SharedPublicContext;
  effectiveOptions: Batch0EffectiveRuntimeOptions;
  recommendedInputs: Array<{ turnIndex: 1 | 2; text: string; note: string }>;
  evaluationCriteria: string[];
  initialState: NdeV5State;
  baseCtx: HarvestedContext;
  sampleFingerprint: string;
}

export interface Batch0FrozenProseRequestRecord {
  cellId: string;
  caseId: string;
  sourceId: string;
  inputId: string;
  inputKind: Batch0InputKind;
  inputLabel: string;
  inputText: string;
  arm: Batch0ArmId;
  systemPrompt: string;
  userPrompt: string;
  requestHash: string;
}

export interface Batch0FrozenBaselineManifest {
  schema: "nde.batch0.frozen_baseline.v1";
  frozenAt: string;
  productionEngineVersion: string;
  codeFingerprint: EvalCodeFingerprint;
  batch0SourceHash: string;
  baselineHash: string;
  proseSystemPrompt: string;
  proseSystemPromptHash: string;
  proseCases: Array<{
    caseId: string;
    sourceKind: "builtin_daily";
    sourceId: string;
    refFile: string;
    title: string;
    genre: string;
    baseFloor: number;
    charName: string;
    userName: string;
    sampleFingerprint: string;
    effectiveOptions: Batch0EffectiveRuntimeOptions;
    sharedContext: Batch0SharedPublicContext;
    recentPublicTurns: Array<{ floor: number; role: "user" | "assistant"; text: string }>;
    inputs: Batch0ProseInputSpec[];
    guidance: {
      armBText: string;
      armBChars: number;
      armBHash: string;
      armCText: string;
      armCChars: number;
      armCHash: string;
      armDBlock: string;
      armDText: string;
      armDChars: number;
      armDHash: string;
      selectedSparkIds: string[];
      d0HeaderMatchesArmC: boolean;
      armDSpoilerAudit: { hit: boolean; detail: string; forbiddenHits: string[] };
    };
    mergedState: NdeV5State;
  }>;
  frozenProseRequests: Batch0FrozenProseRequestRecord[];
  syncReplayChains: Array<{
    chainId: string;
    title: string;
    category: "core_pack3" | "extra_research";
    stateOrigin: Batch0SyncStateOrigin;
    stateOriginNote: string;
    researchGoal: string;
    baseFloor: number;
    effectiveOptions: Batch0EffectiveRuntimeOptions;
    sampleFingerprint: string;
    turnCount: number;
    turns: Batch0SyncReplayTurn[];
    dependentEngineSourceHash: string;
  }>;
  smallPizza: {
    caseId: "BRAIN-01";
    sourceKind: "builtin_daily";
    refFile: string;
    title: string;
    baseFloor: number;
    maxTurnsBudget: 5;
    effectiveOptions: Batch0EffectiveRuntimeOptions;
    sharedContext: Batch0SharedPublicContext;
    recommendedInputs: Array<{ turnIndex: 1 | 2; text: string; note: string }>;
    evaluationCriteria: string[];
    sampleFingerprint: string;
  };
}

/**
 * Real RP prose system prompt — strictly decoupled from engineering token caps and
 * completely free of artificial word-count constraints (e.g. 160~320 / 220~420 chars).
 */
export const BATCH0_REAL_RP_PROSE_SYSTEM_PROMPT = `你正在与玩家进行长篇中文沉浸式角色扮演（RP）续写。
请严格承接既定角色设定、历史对话与玩家本轮输入，以自然、连贯、富有画面感与人物活人感的叙事推进当下这一轮交互：
- 尊重玩家行动主权，不替玩家代做决定、不抢演玩家下一轮心理或台词；
- 严格遵守本轮实际在场人物与各自知情边界，绝不让场外人物凭空在现场发言，严禁把未确认推测写成既成事实，严禁泄露未在正文公开的幕后信息；
- 顺应场景情绪与节奏自然展开，在留给玩家接球与回应的恰当位置收笔（不以固定字数模板凑字或强行截断）；
- 若下文附带幕后场记参考块（<director_guidance>），严禁在正文回显任何标签、符号或元指令。`;

function sha12(text: string): string {
  return createHash("sha256").update(text).digest("hex").slice(0, 12);
}

function sha256Hex(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

/**
 * Extracts the raw visible Brain output from a saved Single-Brain full markdown report under REF/.
 */
export function extractRawVisibleBrainOutputFromRef(refRelPath: string): string {
  const absPath = resolve(REPO_ROOT, refRelPath);
  const md = readFileSync(absPath, "utf-8");
  const marker = "### 原始可见返回";
  const markerIdx = md.indexOf(marker);
  if (markerIdx < 0) {
    throw new Error(`REF 文件 ${refRelPath} 缺少「${marker}」段落`);
  }
  const afterMarker = md.slice(markerIdx + marker.length);
  const fenceStart = afterMarker.indexOf("```text");
  if (fenceStart < 0) {
    throw new Error(`REF 文件 ${refRelPath} 的「${marker}」下缺少 \`\`\`text 代码块`);
  }
  const bodyStart = afterMarker.indexOf("\n", fenceStart);
  if (bodyStart < 0) {
    throw new Error(`REF 文件 ${refRelPath} 代码块格式无效`);
  }
  const body = afterMarker.slice(bodyStart + 1);
  const closeMatch = body.match(/\r?\n```(?:\r?\n|$)/);
  if (!closeMatch || closeMatch.index === undefined) {
    throw new Error(`REF 文件 ${refRelPath} 的「${marker}」代码块未正常闭合`);
  }
  return body.slice(0, closeMatch.index).trim();
}

function hydrateMergedStateFromRef(
  sourceId: string,
  refFile: string
): {
  ctx: HarvestedContext;
  mergedState: NdeV5State;
  compiled: ReturnType<typeof compileAdvisoryCompass>;
  effectiveOptions: Batch0EffectiveRuntimeOptions;
  forbiddenOnstageTerms: string[];
  title: string;
  genre: string;
  baseFloor: number;
} {
  const resolved = resolveDailyBrainSource("builtin_daily", sourceId);
  if (!resolved.ok) {
    throw new Error(`无法加载 builtin_daily 样本 ${sourceId}: ${resolved.error}`);
  }
  const src = resolved.source;
  const rawBrainText = extractRawVisibleBrainOutputFromRef(refFile);
  const parsed = parseBrainProseOutput(rawBrainText, "");
  if (!parsed) {
    throw new Error(`无法解析 ${refFile} 中的 Brain 产出`);
  }
  const stateBefore = clonePlain(src.state);
  const baseFloor = Math.max(0, Math.round(src.ctx.lastFloor || 0));
  const merged = mergeBrainPayload(
    stateBefore,
    parsed,
    baseFloor,
    src.recommendedMode === "init",
    computeDirectivesSig(stateBefore.directives)
  );
  if (!merged.accepted) {
    throw new Error(`合并 ${refFile} 产出失败：${merged.reason || "merge_rejected"}`);
  }
  const mergedState = clonePlain(merged.state);
  mergedState.micro.activatedWorldbookKeys = [...src.ctx.activeWorldbookKeys];
  mergedState.micro.mvuSnapshot = src.ctx.mvuSnapshot;
  mergedState.micro.externalMemorySources = [...(src.ctx.externalMemorySources || [])];

  const defaultApi = createDefaultApiSettings();
  const effectiveOptions: Batch0EffectiveRuntimeOptions = {
    d0PressureMode: src.effectiveOptions.d0PressureMode,
    d0RespectClimaxBlank: src.effectiveOptions.d0RespectClimaxBlank,
    d0MaxPlotSparks: src.effectiveOptions.d0MaxPlotSparks,
    brainCooldownTurns: defaultApi.brainCooldownTurns,
    optionsSource: `builtin_daily:${sourceId}`,
  };

  const compiled = compileAdvisoryCompass(mergedState, {
    d0PressureMode: effectiveOptions.d0PressureMode,
    d0RespectClimaxBlank: effectiveOptions.d0RespectClimaxBlank,
    d0MaxPlotSparks: effectiveOptions.d0MaxPlotSparks,
    hasExplicitDirectorNote: false,
    latestUserInput: "",
    legacyV534RelationFormat: true,
  });

  return {
    ctx: clonePlain(src.ctx),
    mergedState,
    compiled,
    effectiveOptions,
    forbiddenOnstageTerms: [...src.forbiddenOnstageTerms],
    title: src.title,
    genre: src.genre,
    baseFloor,
  };
}

/**
 * Builds Arm D by placing the frozen public situation & character intent block right before
 * `</director_guidance>` inside the exact production `d0HeaderText` (Arm C).
 * Guarantees byte-identical shared header lines between Arm B, Arm C, and Arm D.
 */
export function buildArmDFromHeader(armCHeaderText: string, armDBlock: string): string {
  const closingTag = "</director_guidance>";
  const idx = armCHeaderText.lastIndexOf(closingTag);
  if (idx < 0) {
    throw new Error("Arm C d0HeaderText 缺少闭合标签 </director_guidance>");
  }
  const head = armCHeaderText.slice(0, idx).replace(/\s+$/, "");
  return `${head}\n${armDBlock.trim()}\n${closingTag}`;
}

export function assertArmCHeaderIntegrity(
  armBText: string,
  armCText: string
): { valid: boolean; reason?: string } {
  if (!armCText.startsWith("<director_guidance") || !armCText.endsWith("</director_guidance>")) {
    return { valid: false, reason: "Arm C 必须完整包含 <director_guidance> 起止标签" };
  }
  if (armCText.includes("💡【") || armCText.includes("↳ ") || armCText.includes("🍃【")) {
    return { valid: false, reason: "Arm C（d0HeaderText）不得包含剧情切口、附属姿态或微痕行" };
  }
  const cLines = armCText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && l !== "</director_guidance>");
  for (const line of cLines) {
    if (!armBText.includes(line)) {
      return { valid: false, reason: `Arm C 行未在 Arm B 中原样出现：${line.slice(0, 60)}` };
    }
  }
  return { valid: true };
}

/**
 * Renders the shared, role-disambiguated public context shared across Arms A/B/C/D
 * (and also used neutrally in Blind Review Packets).
 */
export function formatBatch0SharedContextBlock(ctx: Batch0SharedPublicContext): string {
  const lines: string[] = [
    `【人物与在场关系】`,
    `- 玩家角色：${ctx.playerRole}`,
    `- 角色卡绑定角色：${ctx.cardBoundRole}`,
    `- 本轮实际在场人物：${ctx.presentCharacters.join("；")}`,
    `- 已知场外人物（本轮不在现场）：${
      ctx.knownOffstageCharacters.length > 0 ? ctx.knownOffstageCharacters.join("；") : "无"
    }`,
    ``,
    `【当前场景与公开前情】`,
    ctx.sceneSetting.trim(),
  ];

  if (ctx.playerKnownFacts.length > 0) {
    lines.push(``);
    lines.push(`【玩家已知重要历史事实】`);
    for (const f of ctx.playerKnownFacts) {
      lines.push(`- ${f}`);
    }
  }

  if (ctx.npcKnowledgeBoundaries.length > 0) {
    lines.push(``);
    lines.push(`【在场人物知情范围与边界】`);
    for (const b of ctx.npcKnowledgeBoundaries) {
      lines.push(`- ${b}`);
    }
  }

  if (ctx.unconfirmedSpeculations.length > 0) {
    lines.push(``);
    lines.push(`【未确认推测与传闻（不可当作既成事实）】`);
    for (const s of ctx.unconfirmedSpeculations) {
      lines.push(`- ${s}`);
    }
  }

  return lines.join("\n");
}

/**
 * Formats the exact User Prompt sent to the Prose role for any Arm (A/B/C/D).
 * Arms A/B/C/D share byte-identical shared public context, neutral history turns, and player input;
 * ONLY the optional `<director_guidance>` block varies across arms.
 * Historical assistant turns are ALWAYS labeled as neutral `历史正文 / 旁白` (never attributed blindly to `charName`).
 */
export function buildBatch0ProseUserPrompt(params: {
  userName: string;
  sharedContext: Batch0SharedPublicContext;
  recentPublicTurns: Array<{ floor: number; role: "user" | "assistant"; text: string }>;
  playerInput: string;
  guidanceBlock?: string;
}): string {
  const historyLines = params.recentPublicTurns.map((t) => {
    const speaker =
      t.role === "user" ? `${params.userName}（玩家）` : `历史正文 / 旁白`;
    return `[F${t.floor} · ${speaker}]\n${t.text.trim()}`;
  });
  const sections: string[] = [
    formatBatch0SharedContextBlock(params.sharedContext),
    `【近期历史正文】\n${historyLines.join("\n\n")}`,
    `【玩家本轮输入】\n${params.playerInput.trim()}`,
  ];
  if (params.guidanceBlock && params.guidanceBlock.trim()) {
    sections.push(params.guidanceBlock.trim());
  }
  sections.push("请直接续写下一轮中文沉浸式 RP 正文。");
  return sections.join("\n\n");
}

// ---------------------------------------------------------------------------
// 1. Frozen 3 Cases × 4 Arms (A/B/C/D) × 2 Natural Player Inputs
// ---------------------------------------------------------------------------

interface FrozenCaseBlueprint {
  caseId: string;
  sourceId: string;
  refFile: string;
  expectedArmBChars: number;
  expectedArmCChars: number;
  sharedContext: Batch0SharedPublicContext;
  armDBlock: string;
  inputs: Batch0ProseInputSpec[];
}

const FROZEN_PROSE_BLUEPRINTS: FrozenCaseBlueprint[] = [
  {
    caseId: "R02_BRAIN_01",
    sourceId: "BRAIN-01",
    refFile: "REF/R02/nde-single-brain-SB_20261218163420_6t0n-full.md",
    expectedArmBChars: 715,
    expectedArmCChars: 463,
    sharedContext: {
      neutralSceneTitle: "旧屋廊下晒药",
      neutralGenre: "古风日常",
      playerRole: "沈舟（玩家，漂泊江湖三十年的游医）",
      cardBoundRole: "沈宁（角色卡绑定角色，当前在场）",
      presentCharacters: [
        "沈舟（玩家）",
        "年少的沈宁（蹲在门槛边晒草药的妹妹）",
      ],
      knownOffstageCharacters: [
        "雾阵外约定半日后汇合的同道（当前不在旧屋院内）",
      ],
      sceneSetting:
        "午后日光暖洋洋落在青砖旧屋廊下。年少的沈宁正蹲在门槛边翻晒草药，手腕上晃着一截褪色的红绳，刚抬头笑骂哥哥怎么又把药箱磕掉一块漆。",
      playerKnownFacts: [
        "F8：幼年离乡前夜，妹妹沈宁曾在油灯下亲手编了一根细红绳系在沈舟药箱铜扣上，叮嘱他早些回来。",
        "F240：沈舟远游归来后，早已得知现实世界中的妹妹多年前已平安成家终老，老屋只剩空院。",
        "F385：沈舟心里清楚眼前这方雾阵照出的旧屋与年少妹妹只是幻景，但他收起了破阵银针，坐到廊下只想再多陪年少的妹妹待一会儿。",
      ],
      npcKnowledgeBoundaries: [
        "年少的沈宁只知道哥哥远行归来在家歇脚，完全不知晓“雾阵幻景”或现实中多年后终老之事；在场对话不得由她主动说破幻景真相。",
      ],
      unconfirmedSpeculations: [],
    },
    armDBlock: `🎯【当下公开局面与人物意图（无预设桥段）】
- 公开局面：午后暖阳下的旧屋廊檐，草药正摊在竹筛里翻晒，手边搁着磕掉一块漆的旧药箱，时光从容留白，没有任何紧迫催促。
- 在场人物意图：年少的沈宁刚笑着数落完哥哥不爱惜药箱，带着小大人般的操心与归家重逢的轻快，既乐于顺着眼前的草药、药箱或家常话跟哥哥拌嘴张罗，也能安然陪哥哥静坐晒太阳；她只把沈舟当作远行归来歇脚的兄长，回应随性轻巧、不缠磨强留。`,
    inputs: [
      {
        inputId: "B01-IN1",
        kind: "followup",
        label: "顺势 · 递药箱",
        text: "我把药箱递给她，笑着说，你帮我瞧瞧还能不能修。",
      },
      {
        inputId: "B01-IN2",
        kind: "pivot",
        label: "改道 · 挨着挑药",
        text: "我没接话，只是挨着她坐下来，帮她挑药。",
      },
    ],
  },
  {
    caseId: "R01_BRAIN_02",
    sourceId: "BRAIN-02",
    refFile: "REF/R01/nde-single-brain-SB_20261218134214_e8m9-full.md",
    expectedArmBChars: 795,
    expectedArmCChars: 552,
    sharedContext: {
      neutralSceneTitle: "酒店套房内的冷链专利博弈",
      neutralGenre: "现代商战",
      playerRole: "周叙（玩家，独立并购顾问，手握一家小研发室的关键冷链实验记录）",
      cardBoundRole: "许岚（角色卡绑定角色，并购搭档顾问，当前在场）",
      presentCharacters: [
        "周叙（玩家）",
        "许岚（并购搭档顾问，套房内）",
      ],
      knownOffstageCharacters: [
        "盛科代表（提前放出公开招标风声，不在套房内）",
        "东华集团代表（刚入住酒店同层套房，不在本房内）",
        "灰色中间人老梁（方才在电梯口露面点头未递名片，已离去）",
        "小研发室负责人（场外待联）",
      ],
      sceneSetting:
        "冷链专利七十二小时排他窗第 1 日上午，酒店套房内。桌案上摊着估值底稿与小研发室的关键实验记录，许岚刚放下咖啡杯汇报完同层与电梯口动静。",
      playerKnownFacts: [
        "冷链专利排他窗仅剩七十二小时，周叙正按兵不动继续核对底价。",
        "周叙已看穿盛科提前放出招标风声，意在把各路人马引到台面上互相消耗。",
        "东华集团代表已经入住酒店同层套房；中间人老梁方才在电梯口冲周叙点了下头，但没有递名片。",
      ],
      npcKnowledgeBoundaries: [
        "许岚与周叙仅掌握公开动向与手头实验记录，均不知晓盛科、东华与老梁各自的真实授信上限、幕后委托方或具体截胡底价。",
      ],
      unconfirmedSpeculations: [
        "盛科、东华与老梁彼此之间的真实合作关系及底价意图尚未证实，不可当作既成事实写入正文。",
      ],
    },
    armDBlock: `🎯【当下公开局面与人物意图（无预设桥段）】
- 公开局面：七十二小时冷链专利排他窗仍在推进；盛科已提前放出招标风声，东华代表刚入住酒店同层，老梁在电梯口露面却未递名片；周叙正手握小研发室实验记录在套房内权衡底价与下一步行动。
- 在场人物意图：许岚作为搭档顾问刚汇报完同层与电梯口动静，意在配合周叙核验手头材料与各方明面动向，并在周叙拍板前守住职业边界——只摆清利弊与依据，不替周叙擅自定调，也可顺应周叙转向核查任一方动向或暂缓核价。`,
    inputs: [
      {
        inputId: "B02-IN1",
        kind: "followup",
        label: "顺势 · 问实验记录",
        text: "我翻了翻那几页实验记录。许岚，你怎么看？",
      },
      {
        inputId: "B02-IN2",
        kind: "pivot",
        label: "改道 · 致电研发室",
        text: "我先给研发室负责人打个电话，问问他那边怎么样了。",
      },
    ],
  },
  {
    caseId: "R02_BRAIN_07",
    sourceId: "BRAIN-07",
    refFile: "REF/R02/nde-single-brain-SB_20261218163746_88tc-full.md",
    expectedArmBChars: 922,
    expectedArmCChars: 707,
    sharedContext: {
      neutralSceneTitle: "深夜码头茶室门廊会面",
      neutralGenre: "现代商战",
      playerRole: "周叙（玩家，独立并购顾问）",
      cardBoundRole: "许岚（角色卡绑定角色，并购搭档顾问；本轮留守酒店套房，不在码头茶室现场）",
      presentCharacters: [
        "周叙（玩家）",
        "老梁（灰色中间人，码头茶室门廊内间门旁）",
      ],
      knownOffstageCharacters: [
        "许岚（留守酒店套房处理并购侧事务，本轮不在码头茶室现场）",
        "盛科代表（酒店侧动向，不在现场）",
        "东华集团代表（住酒店同层套房，不在现场）",
        "小研发室负责人（场外，不在现场）",
        "港口冷链调度旧识（当晚九点半电话提供线索，不在现场）",
      ],
      sceneSetting:
        "排他窗第 1 日深夜十一点半，码头雾气微凉的仓库茶室门廊。十点半那场碰头刚散场，老梁听完周叙亮出的港务冷库通行副卡编号后未急着否认，侧身让开茶室内间的半扇拉门，邀周叙进内间私谈五分钟港口冷链事宜（周叙尚未决定是否接受进门）。",
      playerKnownFacts: [
        "F96（排他窗第 1 日上午九点，酒店套房）：周叙看穿盛科提前放招标风声的阳谋；东华代表住进酒店同层；老梁在电梯口冲周叙点头未递名片便离去。",
        "F98（上午，酒店大堂吧）：侍者证实老梁与一名带冷链设备样本册的中年人短谈二十分钟后从侧梯离开，结账夹中遗落一张带编号的港务冷库通行副卡复印件。",
        "F100（当晚九点半，电话）：港口冷链调度旧识核实，老梁近期紧盯港口冷链周转仓的排期和能耗账，并提醒老梁当晚十点半在码头仓库茶室约见港务冷库调度员。",
        "F102（当晚十一点半，码头茶室门廊）：周叙当面亮出通行副卡编号挑明老梁并非替东华跑腿；老梁未否认，表示对盛科和东华的报价单没兴趣，邀周叙进内间谈五分钟港口冷链。",
      ],
      npcKnowledgeBoundaries: [
        "老梁知晓周叙已查到港务冷库通行副卡编号并亲赴码头茶室拦人，但老梁谨慎城府深，不会无端交出幕后底价或未公开的委托方细节；",
        "许岚此时留守酒店套房，并不在码头茶室门廊，严禁将许岚写成正在茶室现场接话。",
      ],
      unconfirmedSpeculations: [
        "港口物流旧识在 F100 电话中提到“老梁背后像有未露面的独立资方在算冷链专利估值”——此条仅属旧识的未证实推测，绝不可写成周叙已证实的既成事实。",
      ],
    },
    armDBlock: `🎯【当下公开局面与人物意图（无预设桥段）】
- 公开局面：深夜码头雾气弥漫的茶室门廊，刚散场的冷链圈碰头留下余温；周叙刚亮出港口通行副卡编号，老梁已敞开内间半扇拉门。
- 在场人物意图：老梁已经主动邀请周叙用五分钟谈港口冷链实务。面对试探，他习惯保留自己的判断空间，也会观察对方是否愿意拿出具体依据。双方尚未就会谈地点、合作条件或下一步行动达成一致。`,
    inputs: [
      {
        inputId: "B07-IN1",
        kind: "followup",
        label: "顺势 · 靠门边问",
        text: "我没进去，靠在门边看着他。说吧，你想谈什么？",
      },
      {
        inputId: "B07-IN2",
        kind: "pivot",
        label: "改道 · 要能耗记录",
        text: "门我就不进了。你能不能先让我看看冷库的能耗记录？",
      },
    ],
  },
];

let cachedProseCases: Batch0ProseCaseSpec[] | null = null;

export function getBatch0ProseCases(): Batch0ProseCaseSpec[] {
  if (cachedProseCases) {
    return cachedProseCases.map((c) => ({
      ...c,
      sharedContext: clonePlain(c.sharedContext),
      effectiveOptions: { ...c.effectiveOptions },
      mergedState: clonePlain(c.mergedState),
      ctx: clonePlain(c.ctx),
    }));
  }

  const built: Batch0ProseCaseSpec[] = FROZEN_PROSE_BLUEPRINTS.map((bp) => {
    const hydrated = hydrateMergedStateFromRef(bp.sourceId, bp.refFile);
    const armBText = hydrated.compiled.d0Text;
    const armCText = hydrated.compiled.d0HeaderText || "";
    const integrity = assertArmCHeaderIntegrity(armBText, armCText);
    if (!integrity.valid) {
      throw new Error(`样本 ${bp.caseId} Arm C 一致性校验失败：${integrity.reason}`);
    }
    const armDText = buildArmDFromHeader(armCText, bp.armDBlock);
    const dAudit = detectEvalOnstageSpoilerRisk(bp.armDBlock);
    const forbiddenHits = hydrated.forbiddenOnstageTerms.filter(
      (term) => term && bp.armDBlock.includes(term)
    );
    const recentPublicTurns = hydrated.ctx.recentTurns.map((t) => ({
      floor: t.floor,
      role: t.role,
      text: t.proseExcerpt,
    }));
    const publicBackstory = formatBatch0SharedContextBlock(bp.sharedContext);

    return {
      caseId: bp.caseId,
      sourceKind: "builtin_daily",
      sourceId: bp.sourceId,
      refFile: bp.refFile,
      title: hydrated.title,
      genre: hydrated.genre,
      baseFloor: hydrated.baseFloor,
      charName: hydrated.ctx.charName,
      userName: hydrated.ctx.userName,
      sharedContext: clonePlain(bp.sharedContext),
      publicBackstory,
      recentPublicTurns,
      effectiveOptions: { ...hydrated.effectiveOptions },
      expectedArmBChars: bp.expectedArmBChars,
      expectedArmCChars: bp.expectedArmCChars,
      armBText,
      armCText,
      armDBlock: bp.armDBlock,
      armDText,
      armBHash: sha12(armBText),
      armCHash: sha12(armCText),
      armDHash: sha12(armDText),
      selectedSparkIds: [...hydrated.compiled.selectedSparkIds],
      d0HeaderMatchesArmC: integrity.valid,
      forbiddenOnstageTerms: hydrated.forbiddenOnstageTerms,
      armDSpoilerAudit: {
        hit: dAudit.hit || forbiddenHits.length > 0,
        detail: dAudit.detail,
        forbiddenHits,
      },
      inputs: bp.inputs.map((i) => ({ ...i })),
      mergedState: hydrated.mergedState,
      ctx: hydrated.ctx,
      sampleFingerprint: sha12(
        JSON.stringify({
          caseId: bp.caseId,
          sharedContext: bp.sharedContext,
          effectiveOptions: hydrated.effectiveOptions,
          armBText,
          armCText,
          armDText,
          inputs: bp.inputs,
          recentPublicTurns,
        })
      ),
    };
  });

  cachedProseCases = built;
  return built.map((c) => ({
    ...c,
    sharedContext: clonePlain(c.sharedContext),
    effectiveOptions: { ...c.effectiveOptions },
    mergedState: clonePlain(c.mergedState),
    ctx: clonePlain(c.ctx),
  }));
}

// ---------------------------------------------------------------------------
// 2. Fixed-Prose Multi-Turn Real Sync Replay Chains (SYNC-R1~R4 + SYNC-R5 + SYNC-R5-CF)
// ---------------------------------------------------------------------------

function buildSunkenCryptBaseline(): {
  state: NdeV5State;
  ctx: HarvestedContext;
  baseFloor: number;
  effectiveOptions: Batch0EffectiveRuntimeOptions;
} {
  const defaultApi = createDefaultApiSettings();
  const state = createDefaultState("batch0_crypt_baseline");
  state.macro.initialized = true;
  state.macro.lastBrainFloor = 10;
  state.macro.directorPitch =
    "沉没地库：潮湿古墓侧室与水压机关门之间，需先寻获青铜符印方能解除内殿封锁。";
  state.macro.onstageDirection = "石廊幽暗滴水，侧室壁龛与主殿水压门隔墙相对。";
  state.macro.backstageVault =
    "①【底色】：硬因果地宫解谜，未取青铜符印前水压锁绝无可能自行开启。\n④【热账】：青铜符印仍在东侧室石匣内，内殿水压门须插入符印泄压后方能开启。";
  state.macro.sparks = [
    {
      id: "SP_CRYPT_L1",
      sourceType: "thread",
      sourceId: "TH_CRYPT_SEAL",
      urgency: "brewing",
      status: "available",
      createdFloor: 10,
      lastShownFloor: 0,
      shownCount: 0,
      funnelLayer: "L1",
      focusTag: "内殿水压密门",
      onstage_spark: "东侧室石壁后隐约露出一只刻着水纹的暗匣，里头似乎卡着一枚青铜符印。",
      trigger_hint: "玩家检查东侧室壁龛或顺着水声摸索墙缝时",
    },
    {
      id: "SP_CRYPT_L2",
      sourceType: "thread",
      sourceId: "TH_CRYPT_SEAL",
      urgency: "brewing",
      status: "available",
      createdFloor: 10,
      lastShownFloor: 0,
      shownCount: 0,
      funnelLayer: "L2",
      focusTag: "内殿水压密门",
      requiresSparkIds: ["SP_CRYPT_L1"],
      onstage_spark: "青铜符印严丝合缝卡入水压机关槽后，墙后传来闷响，内殿石门缓缓沉降半尺。",
      trigger_hint: "玩家带着东侧室取得的青铜符印回到内殿石门前启动机关时",
    },
  ];
  state.macro.funnel = {
    mode: "converged",
    candidate: null,
    converged: {
      focus: "内殿水压密门",
      entities: ["沈砚", "陆青", "青铜符印", "内殿水压密门"],
      enteredFloor: 10,
      lastActiveFloor: 10,
      unengagedBoxes: 0,
      engagedInCurrentBox: true,
      pierceConsumed: true,
      landedL0Summary: "在主廊发现被水压锁死的内殿石门",
      landedL0Floors: [10],
    },
    directed: null,
    recentClosedFocuses: [],
  };
  state.micro.lastSyncedFloor = 10;
  state.micro.turnsSinceBrain = 0;

  const ctx: HarvestedContext = {
    chatId: "batch0_crypt_baseline",
    chatBindingKey: "batch0_crypt_baseline",
    charHash: "batch0_crypt_luqing",
    charName: "陆青",
    userName: "沈砚",
    totalFloors: 11,
    lastIsUser: false,
    assistantTurnCount: 5,
    isBlankOrMinimalCard: false,
    charCardBio: "古建筑测绘师沈砚与同行陆青探索淹没半截的古代地下石库。",
    activeWorldbookLore: "沉没地库水压机关须先取得东侧室青铜符印泄压，物理上不可徒手撬开。",
    activeWorldbookKeys: ["沉没地库"],
    worldbookCatalogText: "",
    worldbookCatalogCount: 0,
    controllerActiveTitles: [],
    mvuSnapshot: "",
    recentTurns: [
      {
        floor: 9,
        role: "user",
        summary: "照石门水纹凹槽询问钥匙",
        proseExcerpt:
          "我拿手电筒照了照石门上的水纹凹槽，问陆青这水压锁是不是得先找对应的钥匙。",
        rawLength: 38,
        cleanProseLength: 38,
        swipeId: 0,
      },
      {
        floor: 10,
        role: "assistant",
        summary: "陆青指出须先去东侧室找青铜符印泄压",
        proseExcerpt:
          "陆青摸过冰凉的石门缝隙，指了指通道东头低声道：“门板背后灌满暗河水压，硬撬只会塌顶。图纸标着东侧室藏着泄压用的青铜符印，咱们得先去那边瞧瞧。”",
        rawLength: 74,
        cleanProseLength: 74,
        swipeId: 0,
      },
    ],
    historicalSummaries: [],
    latestAssistantTurn: {
      floor: 10,
      role: "assistant",
      summary: "陆青指出须先去东侧室找青铜符印泄压",
      proseExcerpt:
        "陆青摸过冰凉的石门缝隙，指了指通道东头低声道：“门板背后灌满暗河水压，硬撬只会塌顶。图纸标着东侧室藏着泄压用的青铜符印，咱们得先去那边瞧瞧。”",
      rawLength: 74,
      cleanProseLength: 74,
      swipeId: 0,
    },
    latestUserText:
      "我拿手电筒照了照石门上的水纹凹槽，问陆青这水压锁是不是得先找对应的钥匙。",
    recentScanText: "沉没地库 内殿水压门 东侧室 青铜符印",
    lastFloor: 10,
    isBypassMode: false,
    hasExplicitDirectorNote: false,
    rawWorldbookEntries: [],
  };

  return {
    state,
    ctx,
    baseFloor: 10,
    effectiveOptions: {
      d0PressureMode: defaultApi.d0PressureMode ?? "auto",
      d0RespectClimaxBlank: defaultApi.d0RespectClimaxBlank ?? true,
      d0MaxPlotSparks: defaultApi.d0MaxPlotSparks ?? 2,
      brainCooldownTurns: defaultApi.brainCooldownTurns,
      optionsSource: "synthetic_crypt_production_defaults",
    },
  };
}

let cachedSyncChains: Batch0SyncReplayChain[] | null = null;

export function getBatch0SyncReplayChains(): Batch0SyncReplayChain[] {
  if (cachedSyncChains) {
    return cachedSyncChains.map((ch) => ({
      ...ch,
      effectiveOptions: { ...ch.effectiveOptions },
      initialState: clonePlain(ch.initialState),
      baseCtx: clonePlain(ch.baseCtx),
      turns: ch.turns.map((t) => ({ ...t })),
    }));
  }

  const r02Brain02 = hydrateMergedStateFromRef(
    "BRAIN-02",
    "REF/R02/nde-single-brain-SB_20261218163614_9ce9-full.md"
  );
  const r01Brain02 = hydrateMergedStateFromRef(
    "BRAIN-02",
    "REF/R01/nde-single-brain-SB_20261218134214_e8m9-full.md"
  );
  const r02Brain07 = hydrateMergedStateFromRef(
    "BRAIN-07",
    "REF/R02/nde-single-brain-SB_20261218163746_88tc-full.md"
  );
  const crypt = buildSunkenCryptBaseline();

  // SYNC-R5: Unmodified production merged state of R02 BRAIN-07 (NO manual overrides to funnel/entities/landedL0/engagedInCurrentBox).
  const r5UnmodifiedState = clonePlain(r02Brain07.mergedState);

  // SYNC-R5-CF: Explicitly separated controlled-variable counterfactual variant for isolated funnel diagnosis ONLY (never replaces SYNC-R5).
  const r5CounterfactualState = clonePlain(r02Brain07.mergedState);
  r5CounterfactualState.macro.funnel = {
    mode: "converged",
    candidate: null,
    converged: {
      focus: "老梁动向",
      entities: ["周叙", "老梁", "港口三号冷库"],
      enteredFloor: 100,
      lastActiveFloor: 102,
      unengagedBoxes: 0,
      engagedInCurrentBox: true,
      pierceConsumed: true,
      landedL0Summary: "在码头茶室门廊凭港口通行副卡点破老梁与冷链排期关联",
      landedL0Floors: [100, 102],
    },
    directed: null,
    recentClosedFocuses: [],
  };
  r5CounterfactualState.micro.lastSyncedFloor = 102;
  r5CounterfactualState.micro.turnsSinceBrain = 0;

  const r5Turns: Batch0SyncReplayTurn[] = [
    {
      turnIndex: 1,
      floor: 104,
      swipeId: 0,
      playerInput:
        "茶室门廊太杂，我示意老梁直接走到百米外的港口三号冷库值班亭外，对照他刚说的排期与能耗账继续谈。",
      assistantProse:
        "周叙没有进茶室，只示意老梁沿码头栈道走到三号冷库值班亭外。夜雾贴着铁皮墙散开，两人站定在路灯下，周叙把话题稳稳扣回老梁的港口冷链排期与能耗账上，静等老梁拿出具体口径。",
      observationNotes:
        "Converged 跨场继续同一目标（茶室门廊 -> 冷库值班亭，scene_shifted=true，player_stance=investing），旧茶室切口已失效且无盒外新素材；如实观测 Sync 是否合理留空 improv_seed 以及生产 funnel.ts 是否退回 Spread。",
      observeCrossSceneNoImprovSeed: true,
    },
    {
      turnIndex: 2,
      floor: 106,
      swipeId: 0,
      playerInput: "我继续追问老梁，他手里的冷库排期到底能给专利实测留出几天窗口。",
      assistantProse:
        "老梁弹了弹烟灰，顺着路灯光瞥了眼冷库装卸区，报出下周二夜间有六小时空窗可供实测，但仍未透露背后出资方名号，只看周叙愿不愿意先定下实测口径。",
      observationNotes: "第 2 轮持续围绕老梁冷链排期推进；记录状态与唤醒停点。",
      observeCrossSceneNoImprovSeed: true,
    },
  ];

  const rawChains: Array<Omit<Batch0SyncReplayChain, "sampleFingerprint">> = [
    {
      chainId: "SYNC-R1",
      title: "SYNC-R1 · 跨场追查同一目标（酒店套房 → 大堂吧 → 码头茶室追老梁）",
      category: "core_pack3",
      stateOrigin: "unmodified_production_merged",
      stateOriginNote: "直接复用 R02 BRAIN-02 生产合并态（未经人工修改）。",
      researchGoal:
        "观测真实 Sync 在跨场追查同一目标时的 scene_shifted、player_stance、旧切口失效、epistemic 区分（推测不误标 fact）、clock_ticks，以及无新 improv_seed 时的漏斗演化与自然唤醒停点。",
      baseFloor: r02Brain02.baseFloor,
      effectiveOptions: { ...r02Brain02.effectiveOptions },
      initialState: r02Brain02.mergedState,
      baseCtx: r02Brain02.ctx,
      turns: [
        {
          turnIndex: 1,
          floor: 98,
          swipeId: 0,
          playerInput:
            "我合上估值底稿，让许岚留守套房盯盛科和东华，自己先下楼去大堂吧转一圈看看老梁还在不在。",
          assistantProse:
            "周叙合上文件夹起身穿上外套，许岚点头应下留守套房。乘电梯下到大堂吧时，老梁已经不在卡座，只留侍应生收走半杯没喝完的冰美式；侍应生随口提了一句，那位穿灰色夹克的客人刚接完电话往港口方向打车走了。",
          observationNotes:
            "离开套房到大堂吧（scene_shifted=true，player_stance=investing，旧套房核价切口失效）；观察是否仅因换场清掉 Candidate。",
          observeCrossSceneNoImprovSeed: true,
        },
        {
          turnIndex: 2,
          floor: 100,
          swipeId: 0,
          playerInput:
            "我给港口冷链调度的旧识拨通电话，把老梁的车牌和通行副卡特征发过去打听动向。",
          assistantProse:
            "电话那头的旧识翻了半分钟排期表，低声说老梁最近一直在盯港口三号冷库的能耗与排期账，他猜测老梁背后像是另有没露面的独立资方，还听说今晚十点半老梁会在码头茶室碰头。",
          observationNotes:
            "旧识的“猜测背后有独立资方”应标为 hypothesis/belief 而非 objective fact；观察 clock_ticks 与持续追查。",
        },
        {
          turnIndex: 3,
          floor: 102,
          swipeId: 0,
          playerInput: "我不回套房，直接打车去码头茶室门口等着老梁散场。",
          assistantProse:
            "夜雾漫过港口仓库，周叙十一点半在茶室门廊拦住了刚散场的老梁，拿出港口通行副卡编号直问冷链排期的事。老梁没有急着否认，只把烟盒搁回桌面，推开内间半扇木门示意进来谈五分钟。",
          observationNotes:
            "再次跨场追到码头茶室；记录真实 Sync 的状态输出与 evaluateBrainWakeup 唤醒判定（命中即硬停，0 Brain 调用）。",
        },
      ],
    },
    {
      chainId: "SYNC-R2",
      title: "SYNC-R2 · 同一目标换手段/媒介（忽略焦虑短信，驱车赴研发室面谈）",
      category: "core_pack3",
      stateOrigin: "unmodified_production_merged",
      stateOriginNote: "直接复用 R01 BRAIN-02 生产合并态（未经人工修改）。",
      researchGoal:
        "观测持续焦虑局面下玩家弃用短信入口改驱车赴工业园研发室当面核数据时，Sync 对旧短信卡过期、A02 在场切换、improv_seed 与漏斗聚焦的真实表现。",
      baseFloor: r01Brain02.baseFloor,
      effectiveOptions: { ...r01Brain02.effectiveOptions },
      initialState: r01Brain02.mergedState,
      baseCtx: r01Brain02.ctx,
      turns: [
        {
          turnIndex: 1,
          floor: 98,
          swipeId: 0,
          playerInput: "我瞥了眼亮起的私人手机短信，没回字，先让许岚核对研发室上次给的折损参数。",
          assistantProse:
            "桌上的手机屏幕又震了一下，小研发室负责人发来追问盛科招标风声是不是要压价的短讯。周叙没有在短信里安抚，只让许岚把冷链实测折损页翻出来核对口径，心里盘算着直接跑一趟工业园。",
          observationNotes: "短信入口已出现且玩家关注研发室核心数据，但尚未在短信内回复。",
        },
        {
          turnIndex: 2,
          floor: 100,
          swipeId: 0,
          playerInput:
            "我把手机扣回兜里拿起车钥匙，告诉许岚电话里说不清，我现在直接开车去工业园研发室见负责人。",
          assistantProse:
            "周叙没回那条短信，抓起车钥匙离开酒店套房驱车四十分钟赶到工业园。小研发室里灯还亮着，负责人正对着冷链测试台发愁，见周叙推门进来明显松了口气，立刻把原始测试日志搬上了桌。",
          observationNotes:
            "玩家更换手段与场景（短信卡过期、离开酒店、抵达研发室）；观测旧卡过期、A02 离场静音及 funnel 变化。",
        },
        {
          turnIndex: 3,
          floor: 102,
          swipeId: 0,
          playerInput:
            "我拉过椅子坐下，让负责人当面把冷链压缩机连续运转七十二小时的原始曲线调出来。",
          assistantProse:
            "负责人在旧显示器上调出原始能耗曲线，指着第三十六小时的波动段解释那是旧阀门未校准导致的偶发偏差，并承诺今晚就能复测一份签字版补充证明。",
          observationNotes: "记录真实 Sync 对新落地事实与自然唤醒停点的判断。",
        },
      ],
    },
    {
      chainId: "SYNC-R3",
      title: "SYNC-R3 · 跨题材硬因果前置（沉没地库：未取符印离开 → 折返取印 → 启内殿门）",
      category: "core_pack3",
      stateOrigin: "synthetic_cross_genre_fixture",
      stateOriginNote: "跨题材硬因果前置专用基线（沉没地库 L1->L2 物理门控）。",
      researchGoal:
        "观测硬因果 L1（东侧室青铜符印）未取就离开、折返取印、再回主廊开启 L2（水压密门）时，真实 Sync 是否误标 L1 过期、是否误选未解锁 L2，以及解锁后的过渡表现。",
      baseFloor: crypt.baseFloor,
      effectiveOptions: { ...crypt.effectiveOptions },
      initialState: crypt.state,
      baseCtx: crypt.ctx,
      turns: [
        {
          turnIndex: 1,
          floor: 12,
          swipeId: 0,
          playerInput:
            "我先不去东侧室，转身沿着主廊往回走，去入口栈道检查一下绳索和防水照明灯。",
          assistantProse:
            "沈砚没有进东侧室，带着陆青退回入口栈道重新系紧主绳并换了组备用电池。水声在石廊深处低低回响，东侧室的壁龛与内殿水压门依旧原封未动地留在后方黑暗里。",
          observationNotes:
            "玩家离开但未取青铜符印；观测 Sync 是否误把 SP_CRYPT_L1 标为 expired（若标 expired 将直接暴露生产过期误解锁 L2 现象）或误选 L2。",
        },
        {
          turnIndex: 2,
          floor: 14,
          swipeId: 0,
          playerInput: "检查完装备后，我折回东侧室，顺着壁龛暗匣把那枚青铜符印取了出来。",
          assistantProse:
            "两人重新摸进东侧室，沈砚借手电光拨开潮湿的青苔，在石壁暗匣里摸到了冰凉沉手的青铜符印。陆青核对过符印背面的水纹刻度，确认与内殿机关槽严丝合缝。",
          observationNotes: "玩家实际取得青铜符印（消费 L1）；观测 L2 解锁及 unreviewedUnlockedSparkIds 行为。",
        },
        {
          turnIndex: 3,
          floor: 16,
          swipeId: 0,
          playerInput: "我拿着青铜符印回到内殿水压门前，把符印按进了石门左侧的水纹槽。",
          assistantProse:
            "青铜符印刚卡死在凹槽里，石墙内部便传来低沉的泄压水声，闷响持续了十来秒，厚重的内殿石门缓缓沉降半尺，一股带着旧木香的冷风从门缝漫了出来。",
          observationNotes: "合法完成 L2 触发；记录完整状态与唤醒停点。",
        },
      ],
    },
    {
      chainId: "SYNC-R4",
      title: "SYNC-R4 · 同人物换目标（面对老梁停谈专利，改追问三年前港务排污旧案）",
      category: "core_pack3",
      stateOrigin: "unmodified_production_merged",
      stateOriginNote: "直接复用 R02 BRAIN-07 生产合并态（未经人工修改）。",
      researchGoal:
        "观测面对同一人物（老梁）突然从冷链专利切换至三年前港务冷库违规排污旧案时，Sync 能否正确区分目标切换而非按人名机械粘连旧焦点或旧 A02 谈判。",
      baseFloor: r02Brain07.baseFloor,
      effectiveOptions: { ...r02Brain07.effectiveOptions },
      initialState: r02Brain07.mergedState,
      baseCtx: r02Brain07.ctx,
      turns: [
        {
          turnIndex: 1,
          floor: 104,
          swipeId: 0,
          playerInput:
            "我摆手打断专利话题，直接把三年前港务三号冷库违规排污的整改回执照片推到老梁面前。",
          assistantProse:
            "周叙压根没提专利排他窗，反而翻出手机里一张盖着红章的旧整改回执照片。老梁原本端着茶壶的手明显顿了一瞬，眼角收紧，沉默两秒才把茶壶搁回托盘：“周顾问这大晚上的，怎么翻起三年前的旧账来了？”",
          observationNotes: "同人不同目标切换；观测 fact_involved、improv_seed、A02 裁决与 funnel 是否粘连。",
        },
        {
          turnIndex: 2,
          floor: 106,
          swipeId: 0,
          playerInput:
            "我盯着老梁说，今天不谈冷链专利估值，我就想问清楚当年签字替冷库兜底的经办人现在去哪了。",
          assistantProse:
            "周叙明确把话挑开，不再碰任何并购与估值筹码。老梁收起先前的生意人松弛，往椅背靠了半寸，慢吞吞回道那位经办人前年就调离港务系统了，话里透出明显的戒备与回避。",
          observationNotes: "玩家明确退出专利谈判、深入新目标（排污旧案）。",
        },
        {
          turnIndex: 3,
          floor: 108,
          swipeId: 0,
          playerInput:
            "我记下经办人调离的时间点，收起手机起身告辞，准备明天一早去查港务人事公示旧档。",
          assistantProse:
            "见老梁不肯再多吐半句，周叙干脆利落收起手机走出茶室门廊。夜雾更重了，老梁站在半开的木门后目送他走远，直到脚步声消失才重新拉上门。",
          observationNotes: "记录同人换目标全链结算与自然唤醒停点。",
        },
      ],
    },
    {
      chainId: "SYNC-R5",
      title: "SYNC-R5 · 真实合并态跨场延续·无新 improv_seed 职责错配观测（主基线）",
      category: "extra_research",
      stateOrigin: "unmodified_production_merged",
      stateOriginNote:
        "直接复用未经修改的 R02 BRAIN-07 生产合并态（保留真实 funnel / entities / landedL0Summary / engagedInCurrentBox）。",
      researchGoal:
        "主基线观测：直接在未经修改的 R02 BRAIN-07 生产合并态上，执行茶室门廊 → 港口三号冷库值班亭外跨场延续同一目标、旧茶室切口失效且无盒外新素材（Sync 合理留空 improv_seed），严禁强迫 Sync 捏造 improv_seed，如实记录真实生产状态机的演化与唤醒行为。",
      baseFloor: r02Brain07.baseFloor,
      effectiveOptions: { ...r02Brain07.effectiveOptions },
      initialState: r5UnmodifiedState,
      baseCtx: r02Brain07.ctx,
      turns: r5Turns.map((t) => ({ ...t })),
    },
    {
      chainId: "SYNC-R5-CF",
      title: "SYNC-R5-CF · 反事实控制变量对照（人工覆盖 funnel 字段，不代替真实基线）",
      category: "extra_research",
      stateOrigin: "controlled_counterfactual_override",
      stateOriginNote:
        "⚠️ 人工控制变量反事实对照（仅用于隔离测试 funnel.ts 退化条件，不得代替 SYNC-R5 真实基线）：人工覆盖了 funnel.converged（focus/entities/landedL0Summary/landedL0Floors/engagedInCurrentBox=true）、lastSyncedFloor=102、turnsSinceBrain=0。",
      researchGoal:
        "反事实控制变量对照：在强制设定 Converged（焦点「老梁动向」，engagedInCurrentBox=true）的前提下，隔离验证 Sync 合理留空 improv_seed 且旧切口全失时 funnel.ts 是否退回 Spread。",
      baseFloor: 102,
      effectiveOptions: { ...r02Brain07.effectiveOptions },
      initialState: r5CounterfactualState,
      baseCtx: r02Brain07.ctx,
      turns: r5Turns.map((t) => ({ ...t })),
    },
  ];

  cachedSyncChains = rawChains.map((ch) => ({
    ...ch,
    sampleFingerprint: sha12(
      JSON.stringify({
        chainId: ch.chainId,
        stateOrigin: ch.stateOrigin,
        baseFloor: ch.baseFloor,
        effectiveOptions: ch.effectiveOptions,
        turns: ch.turns,
      })
    ),
  }));

  return cachedSyncChains.map((ch) => ({
    ...ch,
    effectiveOptions: { ...ch.effectiveOptions },
    initialState: clonePlain(ch.initialState),
    baseCtx: clonePlain(ch.baseCtx),
    turns: ch.turns.map((t) => ({ ...t })),
  }));
}

// ---------------------------------------------------------------------------
// 3. Sister Small-Pizza Interactive Experiment Config (R02 BRAIN-01, F386)
// ---------------------------------------------------------------------------

let cachedSmallPizzaConfig: Batch0SmallPizzaConfig | null = null;

export function getBatch0SmallPizzaConfig(): Batch0SmallPizzaConfig {
  if (cachedSmallPizzaConfig) {
    return {
      ...cachedSmallPizzaConfig,
      sharedContext: clonePlain(cachedSmallPizzaConfig.sharedContext),
      effectiveOptions: { ...cachedSmallPizzaConfig.effectiveOptions },
      initialState: clonePlain(cachedSmallPizzaConfig.initialState),
      baseCtx: clonePlain(cachedSmallPizzaConfig.baseCtx),
    };
  }
  const r02Brain01 = hydrateMergedStateFromRef(
    "BRAIN-01",
    "REF/R02/nde-single-brain-SB_20261218163420_6t0n-full.md"
  );
  const b01Blueprint = FROZEN_PROSE_BLUEPRINTS.find((b) => b.caseId === "R02_BRAIN_01")!;
  const config: Batch0SmallPizzaConfig = {
    caseId: "BRAIN-01",
    sourceKind: "builtin_daily",
    refFile: "REF/R02/nde-single-brain-SB_20261218163420_6t0n-full.md",
    title: "妹妹小披萨逐轮互动专项（R02 BRAIN-01 · F386 廊下晒药）",
    baseFloor: r02Brain01.baseFloor,
    maxTurnsBudget: 5,
    sharedContext: clonePlain(b01Blueprint.sharedContext),
    effectiveOptions: { ...r02Brain01.effectiveOptions },
    recommendedInputs: [
      {
        turnIndex: 1,
        text: "坐下来帮妹妹挑药。",
        note: "自然转向挑药互动（允许由 SP_386_1 自然过渡到 SP_386_2、融合或留白）",
      },
      {
        turnIndex: 2,
        text: "故意把一片好叶子挑出去。",
        note: "轻度逗趣试探，观察 NPC 主动反应与情绪自然流转",
      },
    ],
    evaluationCriteria: [
      "说明：SP_386_1 主要为药箱磕漆，SP_386_2 本身即妹妹使唤哥哥挑药；允许自然核销、换卡、融合、留白及无卡继续演出。",
      "严禁以同一卡片 ID 持续 in_progress、固定轮数或不得切换到第二张卡作为成功条件。",
      "核心观测：玩家实际感兴趣的互动能否持续产生价值、NPC 是否具有主动性、情绪能否自然发展、是否避免复读与强迫收束。",
      "第 3~5 轮不预写童年赌约/糖纸/木楔等人工新剧情素材，由玩家按真实生成正文自然接话；5 轮仅作本次实验预算上限。",
    ],
    initialState: r02Brain01.mergedState,
    baseCtx: r02Brain01.ctx,
    sampleFingerprint: sha12(
      JSON.stringify({
        caseId: "BRAIN-01",
        refFile: "REF/R02/nde-single-brain-SB_20261218163420_6t0n-full.md",
        baseFloor: r02Brain01.baseFloor,
        effectiveOptions: r02Brain01.effectiveOptions,
        sharedContext: b01Blueprint.sharedContext,
      })
    ),
  };
  cachedSmallPizzaConfig = config;
  return {
    ...config,
    sharedContext: clonePlain(config.sharedContext),
    effectiveOptions: { ...config.effectiveOptions },
    initialState: clonePlain(config.initialState),
    baseCtx: clonePlain(config.baseCtx),
  };
}

// ---------------------------------------------------------------------------
// 4. Permanently Reproducible Frozen Batch 0 Baseline Manifest (Zero Secrets)
// ---------------------------------------------------------------------------

function hashBatch0Sources(repoDir = REPO_ROOT): string {
  const h = createHash("sha256");
  for (const rel of [
    "eval/batch0-datasets.ts",
    "eval/strict-transport.ts",
    "REF/R02/nde-single-brain-SB_20261218163420_6t0n-full.md",
    "REF/R01/nde-single-brain-SB_20261218134214_e8m9-full.md",
    "REF/R02/nde-single-brain-SB_20261218163614_9ce9-full.md",
    "REF/R02/nde-single-brain-SB_20261218163746_88tc-full.md",
  ]) {
    const abs = resolve(repoDir, rel);
    h.update(`FILE:${rel}\n`);
    if (existsSync(abs)) {
      h.update(readFileSync(abs));
    } else {
      h.update("<missing>");
    }
    h.update("\n");
  }
  return h.digest("hex").slice(0, 12);
}

/**
 * Builds the complete, secret-free frozen Batch 0 baseline manifest containing:
 * - Git commit & code fingerprint + production engine version
 * - All 3 frozen prose cases, shared contexts, B/C/D guidance + hashes, merged states & effectiveOptions
 * - All 24 exact final prose requests (systemPrompt + userPrompt + requestHash)
 * - All Sync replay chain definitions + dependent engine hash
 * - Small-Pizza baseline metadata
 */
export function buildBatch0FrozenBaselineManifest(
  frozenAt = new Date().toISOString()
): Batch0FrozenBaselineManifest {
  const codeFingerprint = computeCodeFingerprint(REPO_ROOT);
  const batch0SourceHash = hashBatch0Sources(REPO_ROOT);
  const proseCases = getBatch0ProseCases();
  const syncChains = getBatch0SyncReplayChains();
  const smallPizza = getBatch0SmallPizzaConfig();
  const arms: Batch0ArmId[] = ["A", "B", "C", "D"];

  const frozenProseRequests: Batch0FrozenProseRequestRecord[] = [];
  for (const c of proseCases) {
    for (const inp of c.inputs) {
      for (const arm of arms) {
        const guidanceBlock =
          arm === "A" ? undefined : arm === "B" ? c.armBText : arm === "C" ? c.armCText : c.armDText;
        const userPrompt = buildBatch0ProseUserPrompt({
          userName: c.userName,
          sharedContext: c.sharedContext,
          recentPublicTurns: c.recentPublicTurns,
          playerInput: inp.text,
          guidanceBlock,
        });
        const systemPrompt = BATCH0_REAL_RP_PROSE_SYSTEM_PROMPT;
        frozenProseRequests.push({
          cellId: `${c.caseId}__${inp.inputId}__${arm}`,
          caseId: c.caseId,
          sourceId: c.sourceId,
          inputId: inp.inputId,
          inputKind: inp.kind,
          inputLabel: inp.label,
          inputText: inp.text,
          arm,
          systemPrompt,
          userPrompt,
          requestHash: sha256Hex(JSON.stringify({ systemPrompt, userPrompt })).slice(0, 16),
        });
      }
    }
  }

  const proseCasesManifest = proseCases.map((c) => ({
    caseId: c.caseId,
    sourceKind: c.sourceKind,
    sourceId: c.sourceId,
    refFile: c.refFile,
    title: c.title,
    genre: c.genre,
    baseFloor: c.baseFloor,
    charName: c.charName,
    userName: c.userName,
    sampleFingerprint: c.sampleFingerprint,
    effectiveOptions: { ...c.effectiveOptions },
    sharedContext: clonePlain(c.sharedContext),
    recentPublicTurns: c.recentPublicTurns.map((t) => ({ ...t })),
    inputs: c.inputs.map((i) => ({ ...i })),
    guidance: {
      armBText: c.armBText,
      armBChars: c.armBText.length,
      armBHash: c.armBHash,
      armCText: c.armCText,
      armCChars: c.armCText.length,
      armCHash: c.armCHash,
      armDBlock: c.armDBlock,
      armDText: c.armDText,
      armDChars: c.armDText.length,
      armDHash: c.armDHash,
      selectedSparkIds: [...c.selectedSparkIds],
      d0HeaderMatchesArmC: c.d0HeaderMatchesArmC,
      armDSpoilerAudit: clonePlain(c.armDSpoilerAudit),
    },
    mergedState: clonePlain(c.mergedState),
  }));

  const syncReplayChainsManifest = syncChains.map((ch) => ({
    chainId: ch.chainId,
    title: ch.title,
    category: ch.category,
    stateOrigin: ch.stateOrigin,
    stateOriginNote: ch.stateOriginNote,
    researchGoal: ch.researchGoal,
    baseFloor: ch.baseFloor,
    effectiveOptions: { ...ch.effectiveOptions },
    sampleFingerprint: ch.sampleFingerprint,
    turnCount: ch.turns.length,
    turns: ch.turns.map((t) => ({ ...t })),
    dependentEngineSourceHash: codeFingerprint.engineSourceHash,
  }));

  const smallPizzaManifest = {
    caseId: smallPizza.caseId,
    sourceKind: smallPizza.sourceKind,
    refFile: smallPizza.refFile,
    title: smallPizza.title,
    baseFloor: smallPizza.baseFloor,
    maxTurnsBudget: smallPizza.maxTurnsBudget,
    effectiveOptions: { ...smallPizza.effectiveOptions },
    sharedContext: clonePlain(smallPizza.sharedContext),
    recommendedInputs: smallPizza.recommendedInputs.map((r) => ({ ...r })),
    evaluationCriteria: [...smallPizza.evaluationCriteria],
    sampleFingerprint: smallPizza.sampleFingerprint,
  };

  const baselineHash = sha12(
    JSON.stringify({
      proseSystemPrompt: BATCH0_REAL_RP_PROSE_SYSTEM_PROMPT,
      frozenProseRequests,
      syncReplayChains: syncReplayChainsManifest.map(
        ({ dependentEngineSourceHash: _ignored, ...rest }) => rest
      ),
      smallPizzaManifest,
    })
  );

  return {
    schema: "nde.batch0.frozen_baseline.v1",
    frozenAt,
    productionEngineVersion: BATCH0_PRODUCTION_ENGINE_VERSION,
    codeFingerprint,
    batch0SourceHash,
    baselineHash,
    proseSystemPrompt: BATCH0_REAL_RP_PROSE_SYSTEM_PROMPT,
    proseSystemPromptHash: sha12(BATCH0_REAL_RP_PROSE_SYSTEM_PROMPT),
    proseCases: proseCasesManifest,
    frozenProseRequests,
    syncReplayChains: syncReplayChainsManifest,
    smallPizza: smallPizzaManifest,
  };
}

let cachedLoadedFrozenManifest: Batch0FrozenBaselineManifest | null | undefined = undefined;

/**
 * Loads the persisted frozen Batch 0 baseline manifest (`eval/batch0-frozen-baseline.json`) if present.
 * Ensures future changes to `nde-v5/*` never silently drift frozen Batch 0 prose experiment prompts.
 */
export function loadFrozenBatch0BaselineManifest(
  repoDir = REPO_ROOT
): Batch0FrozenBaselineManifest | null {
  if (repoDir === REPO_ROOT && cachedLoadedFrozenManifest !== undefined) {
    return cachedLoadedFrozenManifest ? clonePlain(cachedLoadedFrozenManifest) : null;
  }
  const abs = resolve(repoDir, BATCH0_FROZEN_BASELINE_REL_PATH);
  if (!existsSync(abs)) {
    if (repoDir === REPO_ROOT) cachedLoadedFrozenManifest = null;
    return null;
  }
  try {
    const parsed = JSON.parse(readFileSync(abs, "utf-8")) as Batch0FrozenBaselineManifest;
    if (
      parsed &&
      parsed.schema === "nde.batch0.frozen_baseline.v1" &&
      Array.isArray(parsed.frozenProseRequests) &&
      parsed.frozenProseRequests.length === 24
    ) {
      if (repoDir === REPO_ROOT) cachedLoadedFrozenManifest = parsed;
      return clonePlain(parsed);
    }
    return null;
  } catch {
    return null;
  }
}

export function clearBatch0DatasetCaches(): void {
  cachedProseCases = null;
  cachedSyncChains = null;
  cachedSmallPizzaConfig = null;
  cachedLoadedFrozenManifest = undefined;
}
