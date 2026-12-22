import { estimateTokens } from "../nde-v5/llm.ts";
import { buildBrainInitPrompt, buildBrainTickPrompt } from "../nde-v5/prompts.ts";
import { clonePlain } from "../nde-v5/state.ts";
import type {
  BrainUpdatePayload,
  HarvestedContext,
  NarrativeProfile,
  NdeV5State,
  RhythmProfile,
} from "../nde-v5/types.ts";
import {
  applyBrainCreativeDraftV3ToPromptPair,
  computePromptPairSha256,
  computeReadableLineDiff,
  extractMountedLensTitles,
  PROMPT_TAIL_ANCHOR,
  PROTOCOL_DELIMITERS,
  type BrainPromptPair,
} from "./brain-creative-draft.ts";
import { PURE_CREATIVE_ALL_FORBIDDEN_OVERFIT_TERMS } from "./pure-creative.ts";

export const BRAIN_CREATIVE_DRAFT_V4_ID = "creative_draft_v4_proto" as const;

export const BRAIN_CREATIVE_DRAFT_V4_LABEL =
  "实验原型 v4（creative_draft_v4_proto · 创作优先草稿 + 忠实分层工程交付）";

/**
 * Additional case-specific props, numbers, dialogue, or plot details observed in
 * Pure Creative B/C live samples and L1 benchmark cases. NONE of these may appear
 * in the general V4 prompt.
 */
export const V4_EXTRA_FORBIDDEN_OVERFIT_TERMS = [
  "慢七分钟",
  "七分钟",
  "潮汐钟",
  "柴油机油",
  "重号柴油",
  "重油",
  "黄铜分规",
  "分规",
  "潮差修正",
  "潮差",
  "校验卡",
  "半尺",
  "满潮",
  "坐礁",
  "搁浅",
  "游丝",
  "龙骨",
  "粗茶",
  "压纸铜镇",
  "铜镇",
  "微刻",
  "油纸",
  "比例尺",
  "老赵",
  "沈执事",
  "周明川",
  "顾沉",
  "苏砚",
  "苏青",
  "许知遥",
  "陆离",
  "灵矿",
  "钟表铺",
  "绿植铺",
  "轮机长",
  "船期簿",
  "铁盒",
  "青铜罗盘",
  "黄铜怀表",
] as const;

export const V4_ALL_FORBIDDEN_OVERFIT_TERMS = Array.from(
  new Set([
    ...PURE_CREATIVE_ALL_FORBIDDEN_OVERFIT_TERMS,
    ...V4_EXTRA_FORBIDDEN_OVERFIT_TERMS,
  ])
);

/**
 * Production System Prompt boundary anchors replaced by V4:
 * Starts at the production Screenwriter Notebook heading and stops right before `===【导演便签】===`,
 * preserving `collaborationIntro`, `【创作准则】`, and every production 3-section syntax/ledger rule intact.
 */
export const V4_SYSTEM_REPLACE_START_ANCHOR =
  "【幕后编剧手记（在落盘前完成真正的创作思考，字数不限）】";

export const V4_SYSTEM_REPLACE_END_ANCHOR = "===【导演便签】===";

/**
 * Exact 1-line User Prompt tail replacement for V4 (keeps all story materials, facts,
 * vault, ledgers, recent turns, and `<conditional_director_lenses>` byte-for-byte identical).
 */
export const V4_USER_PROMPT_TAIL_REPLACEMENT =
  "请先在分隔符前直接交付一份可独立审阅的互动剧情创作草稿（写出具体场面、人物办法与互动变化，勿写抽象编剧总结或内部思考过程），再从 ===【导演便签】=== 起基于该草稿完成忠实、各司其职的三段工程落盘：";

/**
 * Stage 1 (Creative-First) + Stage 2 (Faithful, Duty-Separated Engineering Delivery)
 * guidance block injected in place of the production engineering-first notebook section.
 */
export const V4_TWO_STAGE_SYSTEM_BLOCK = [
  "【第一阶段：先直接交付可独立审阅的互动剧情创作草稿（写在 ===【导演便签】=== 之前）】",
  "在触碰任何生产台账、切口语法或分隔符之前，先完全以主创编剧的身份，基于真实故事材料直接写出一份「可独立审阅的互动剧情创作草稿」。这份草稿只供主创审阅与下游转译，绝不会直接发给正文写手。",
  "- 写具体可演的创作，不写抽象总结：直接写出接下来台前可能发生的具体场面、关键人物采取的实际办法、必要的对白提示、互动变化与条件性发展（篇幅与形式由题材和当下氛围自然决定）；绝不只交“我选择了什么方向、准备增强主动性、为什么胜过另一条候选”之类的抽象工作摘要，也不输出内部思考过程、思维链、自我评审日志或固定分支树。",
  "- 不设机械配额，允许自然平实：不设固定字数、固定候选条数、固定步骤或固定节拍数；也不要求每场都制造信息差、交易、阻力、伏笔或反转——顺手把事办妥、安静日常相处、轻松闲聊与克制留白本身就是完整且高质量的创作成果。",
  "- 自下而上与自上而下双向激发：既可从近轮正文、人物真实处境与有限认知顺推世界自然生出的变化，也鼓励先构思值得玩家亲身经历的剧情效果、人物变化、意外交汇、情感张力或复杂局面，再反向补齐使其真实成立的人物动机、现实条件、幕后关联与具体过程。让人物逻辑与现实限制既作校验、也作寻找更妙实现方式的创作素材——原构想若按逻辑走不通，优先换一种更贴合人物且更有意思的达成路径，实在不成立再果断舍弃。允许合理原创，也允许有意识的戏剧设计、有价值的巧合、误判、意外关联与远期回响；唯独不能为了硬保预想结果而篡改既有事实、凭空塞给角色无来源的知识、扭曲人物逻辑、把部分透露或主观猜测直接升格成客观事实，或否认已经改变的前提。",
  "- 让人物主动办事，也让世界保留自然质地：思考角色按自身脾性、手头条件与真实顾忌，愿意亲手迈出哪一步具体办法——允许顾忌与主动需求并存，允许护秘者同时为自身需要主动亮出其他真实信息，允许角色随局势改变办法而不改变核心人格；别把人物性格反复拧成考玩家的门槛。同时允许旁人与日常物件保有独立的生活质感，不必机械要求每件物品都是伏笔、每个人都只服务于同一个谜底。",
  "- 敢有编剧野心，更守玩家改写权：尽可预想精彩走向与长程回响，但必须完整允许玩家改道、绕开、提前办妥甚至彻底打翻你的构想——绝不替玩家敲定决定、动作或心理；区分「玩家绕开/离开现场」（人物仍会按自身未解决的处境继续推进）与「实际前提已改变或消失」（旧安排自然调整或作废）。若下方挂载了 `<conditional_director_lenses>` 或 `<active_narrative_modules>`，将贴合盘面的视角自然化入构思，不合则略；落笔前遮住幕后解释自审一遍台前是否鲜活成立，直接交定稿，勿展示修订过程。",
  "- 格式避让：本阶段请用自然段落或普通小标题组织，勿出现 `===【...】===` 或独立成行的 `【导演便签】`、`【后台底牌】`、`【台前引子】` 等分段标题，以免干扰后续正式落盘分段。",
  "",
  "【第二阶段：再基于创作草稿完成忠实、各司其职的工程落盘（从 ===【导演便签】=== 开始）】",
  "第一阶段草稿写定后，立刻从 `===【导演便签】===` 开始，将草稿中真正成立的创作意图忠实转译为下方三段标准生产格式（勿用代码块包裹，第三段结束后勿附额外文字）：",
  "- 忠实转译与台前克制：第一阶段草稿绝不整段照搬进台前；只把草稿里「眼前这一拍」可演的敞开门与人物当下姿态提炼进 `===【当期台前风向与引子】===`，把未公开的幕后动因、角色尚未证实的推测（明确标为推测/读法，勿写成已证实客观事实）、玩家离开后的条件演化与多轮后手忠实收入 `===【后台底牌与后手】===`。",
  "- 各层各司其职，避免跨栏重复强化同一判断：切勿把当前场景里的同一个判断或单一防备行为，同时重复写进 `世界重力`、`关系与分寸`、`[权限与分寸]`、`[硬底账] 台前边界`、`首选引子` 和 `角色当下态度`，导致下游正文写手收到过强的单向行为推动。四层信息严格按职责与时效分放：",
  "  1. 长期客观规则（`世界重力`）：只写跨场成立的公开世界规则、资源或时间成本；纯日常/情感或无额外规则阻力时留空。",
  "  2. 人物稳定特征与跨场关系基线（`关系与分寸` / `[权限与分寸]`）：只锚定人物跨场成立的稳定脾性、称谓分寸、已确立许可与长期底线；允许同时写出顾忌与主动需求，绝不用单场临时防备或一时策略覆盖长期基线。",
  "  3. 当下临时策略与局势条件（`[硬底账]` 与 ④区热账）：只记录此刻正在生效的筹码、交换口或临时博弈门槛；关联方未直接约束眼前场景时标 `暂隐`，条件失效或已被绕过时及时退场，纯日常/顺畅相处不硬凑。",
  "  4. 眼前可演切口与当下姿态（`当期切口` 与 `角色当下态度`）：紧贴第一阶段草稿里角色此刻的具体办法，保持载体可替换，不把所有切口与姿态都锁死在同一个盘问或防备动作上；若玩家绕开原定演出载体，让草稿中其他仍成立的互动价值（如角色自身需要查证/办妥的事、顺手交谈或生活细节）继续自然生效。",
].join("\n");

export interface BrainCreativeDraftV4TransformResult {
  version: "v4";
  draftId: typeof BRAIN_CREATIVE_DRAFT_V4_ID;
  draftLabel: string;
  baseline: BrainPromptPair;
  candidate: BrainPromptPair;
  systemAnchorMatched: boolean;
  userTailAnchorMatched: boolean;
  baselineSha256: string;
  candidateSha256: string;
  systemCharDelta: number;
  userCharDelta: number;
  estTokenDelta: number;
  systemDiffFromProduction: ReturnType<typeof computeReadableLineDiff>;
  userDiffFromProduction: ReturnType<typeof computeReadableLineDiff>;
}

/**
 * Isolated Eval-only transform for `creative_draft_v4_proto`.
 * - Never touches `nde-v5/` production code.
 * - Replaces the production engineering-first notebook section (`【幕后编剧手记...】` up to `===【导演便签】===`)
 *   with V4's Creative-First Stage 1 + Faithful, Duty-Separated Stage 2 Engineering Delivery.
 * - Preserves 100% of production 3-section syntax (`===【导演便签】===`, `===【后台底牌与后手】===`,
 *   `===【当期台前风向与引子】===`, ledger tags, `[前置：L1]`, `[微痕]`, etc.).
 * - Updates only the 1-line tail handoff in `userPrompt`, preserving 100% of story facts,
 *   recent turns, backstage vault, ledgers, and mounted `<conditional_director_lenses>` byte-for-byte.
 */
export function applyBrainCreativeDraftV4ToPromptPair(
  baseline: BrainPromptPair
): BrainCreativeDraftV4TransformResult {
  const startIdx = baseline.systemPrompt.indexOf(V4_SYSTEM_REPLACE_START_ANCHOR);
  const endIdx = baseline.systemPrompt.indexOf(V4_SYSTEM_REPLACE_END_ANCHOR);

  if (startIdx < 0 || endIdx < 0 || endIdx <= startIdx) {
    throw new Error(
      `[brain-creative-v4] 生产 System Prompt 中未命中 V4 替换边界锚点（start=${startIdx}, end=${endIdx}），拒绝静默拼接`
    );
  }

  const head = baseline.systemPrompt.slice(0, startIdx).trimEnd();
  const formatTail = baseline.systemPrompt.slice(endIdx);
  const candidateSystemPrompt = `${head}\n\n${V4_TWO_STAGE_SYSTEM_BLOCK}\n\n${formatTail}`;

  const tailIdx = baseline.userPrompt.lastIndexOf(PROMPT_TAIL_ANCHOR);
  if (tailIdx < 0) {
    throw new Error(
      "[brain-creative-v4] 生产 User Prompt 中未命中末尾交接锚点，拒绝静默修改故事材料"
    );
  }
  const candidateUserPrompt =
    baseline.userPrompt.slice(0, tailIdx) +
    V4_USER_PROMPT_TAIL_REPLACEMENT +
    baseline.userPrompt.slice(tailIdx + PROMPT_TAIL_ANCHOR.length);

  const candidate: BrainPromptPair = {
    systemPrompt: candidateSystemPrompt,
    userPrompt: candidateUserPrompt,
  };

  return {
    version: "v4",
    draftId: BRAIN_CREATIVE_DRAFT_V4_ID,
    draftLabel: BRAIN_CREATIVE_DRAFT_V4_LABEL,
    baseline,
    candidate,
    systemAnchorMatched: true,
    userTailAnchorMatched: true,
    baselineSha256: computePromptPairSha256(baseline),
    candidateSha256: computePromptPairSha256(candidate),
    systemCharDelta: candidate.systemPrompt.length - baseline.systemPrompt.length,
    userCharDelta: candidate.userPrompt.length - baseline.userPrompt.length,
    estTokenDelta:
      estimateTokens(candidate.systemPrompt + candidate.userPrompt) -
      estimateTokens(baseline.systemPrompt + baseline.userPrompt),
    systemDiffFromProduction: computeReadableLineDiff(baseline.systemPrompt, candidate.systemPrompt),
    userDiffFromProduction: computeReadableLineDiff(baseline.userPrompt, candidate.userPrompt),
  };
}

// ---------------------------------------------------------------------------
// 5-Link Eval Traceability Split & Layer Duty Inspector (Structural Only!)
// ---------------------------------------------------------------------------

export type CreativeDraftChannelSource =
  | "pre_delimiter"
  | "thinking_fallback"
  | "unsplit_full_output"
  | "none";

export interface BrainOutputTraceabilitySplit {
  /** Link 1: Independently reviewable creative draft / pre-delimiter notebook text (verbatim). */
  creativeDraftText: string;
  creativeDraftSource: CreativeDraftChannelSource;
  /** Link 2: Exact production 3-section engineering commit text starting at the first commit delimiter. */
  engineeringDeliveryText: string;
  /** True when output cleanly contains both a non-empty pre-delimiter draft (or thinking fallback) AND a 3-section engineering delivery block. */
  hasCleanTwoStageSplit: boolean;
  /** First detected production section header label, if any. */
  firstDelimiterLabel: string | null;
}

const COMMIT_SECTION_START_RE =
  /(?:^|\n)\s*(?:={2,}|#{1,4})?\s*[【\[]?\s*(导演便签|一句话风向|后台底牌与后手|后台底牌与远期走向|后台底牌|幕后底牌|当期台前风向与引子|当期台前风向|台前风向与引子|台前活切口|台前引子)\s*[】\]]?\s*(?:={2,})?\s*(?=\n|$)/;

function unwrapCompatEnvelope(raw: string): string {
  const trimmed = String(raw || "").trim();
  if (!trimmed) return "";
  const sfMatch = trimmed.match(/<snowflake_json\b[^>]*>([\s\S]*?)<\/snowflake_json>/i);
  if (sfMatch && sfMatch[1] && sfMatch[1].trim()) {
    return sfMatch[1].trim();
  }
  const gameMatch = trimmed.match(/<game\b[^>]*>([\s\S]*?)<\/game>/i);
  if (
    gameMatch &&
    gameMatch[1] &&
    /===?\s*【?(?:导演便签|后台底牌|当期台前)|^\s*\{/m.test(gameMatch[1])
  ) {
    return gameMatch[1].trim();
  }
  return trimmed;
}

/**
 * Pure structural splitter for 5-link Eval observability:
 * Separates Stage 1 (independently reviewable creative draft before `===【导演便签】===`)
 * from Stage 2 (exact 3-section production engineering delivery from `===【导演便签】===` onward).
 * Performs ZERO literary-quality scoring, keyword matching, or length gating.
 */
export function splitBrainOutputForTraceability(params: {
  rawText?: string;
  cleanText?: string;
  thinking?: string;
}): BrainOutputTraceabilitySplit {
  const primary = unwrapCompatEnvelope(params.cleanText || params.rawText || "");
  const thinking = String(params.thinking || "").trim();

  const match = COMMIT_SECTION_START_RE.exec(primary);
  if (match && typeof match.index === "number") {
    const splitIdx = match.index;
    const preDelimiter = primary.slice(0, splitIdx).trim();
    const engineeringDeliveryText = primary.slice(splitIdx).trim();
    const firstDelimiterLabel = match[1] || null;

    if (preDelimiter) {
      return {
        creativeDraftText: preDelimiter,
        creativeDraftSource: "pre_delimiter",
        engineeringDeliveryText,
        hasCleanTwoStageSplit: true,
        firstDelimiterLabel,
      };
    }
    if (thinking) {
      return {
        creativeDraftText: thinking,
        creativeDraftSource: "thinking_fallback",
        engineeringDeliveryText,
        hasCleanTwoStageSplit: true,
        firstDelimiterLabel,
      };
    }
    return {
      creativeDraftText: "",
      creativeDraftSource: "none",
      engineeringDeliveryText,
      hasCleanTwoStageSplit: false,
      firstDelimiterLabel,
    };
  }

  if (primary) {
    return {
      creativeDraftText: primary,
      creativeDraftSource: "unsplit_full_output",
      engineeringDeliveryText: "",
      hasCleanTwoStageSplit: false,
      firstDelimiterLabel: null,
    };
  }

  if (thinking) {
    return {
      creativeDraftText: thinking,
      creativeDraftSource: "thinking_fallback",
      engineeringDeliveryText: "",
      hasCleanTwoStageSplit: false,
      firstDelimiterLabel: null,
    };
  }

  return {
    creativeDraftText: "",
    creativeDraftSource: "none",
    engineeringDeliveryText: "",
    hasCleanTwoStageSplit: false,
    firstDelimiterLabel: null,
  };
}

export interface DeliveryLayerBreakdown {
  worldGravity: string;
  relationBaseline: string;
  permissionNotes: Array<{ target: string; note: string }>;
  activeHardLedgers: Array<{
    id: string;
    title: string;
    onstageMuted: boolean;
    onstageBoundary: string;
    exchangeDoor?: string;
    invalidationCondition?: string;
  }>;
  sparksWithStance: Array<{
    id: string;
    sourceType: string;
    urgency: string;
    onstageSpark: string;
    triggerHint: string;
    characterStance: string;
  }>;
  ambientTrace: string | null;
}

/**
 * Extracts a clean, side-by-side layer breakdown from merged state & parsed payload
 * so human reviewers can immediately inspect whether World Gravity / Relation Baseline /
 * Hard Ledgers / Primary Spark & Character Stance stayed cleanly separated or redundantly
 * reinforced the same single-track behavior.
 */
export function buildDeliveryLayerBreakdown(
  parsedPayload: BrainUpdatePayload | null,
  stateAfter: NdeV5State | null
): DeliveryLayerBreakdown | null {
  if (!parsedPayload && !stateAfter) return null;

  const worldGravity = String(
    stateAfter?.macro.arcWave?.worldGravity ?? parsedPayload?.arc_wave?.worldGravity ?? ""
  ).trim();

  const relationBaseline = String(
    stateAfter?.macro.arcWave?.nonSpoilerGuard ?? parsedPayload?.arc_wave?.nonSpoilerGuard ?? ""
  ).trim();

  const rawRelationNotes = stateAfter
    ? (stateAfter.macro.relationNotes || []).filter((r) => r.status === "active")
    : parsedPayload?.relation_notes || [];
  const permissionNotes = rawRelationNotes
    .filter((r) => r && (r.subject || r.note))
    .map((r) => ({
      target: String(r.subject || "").trim(),
      note: String(r.note || "").trim(),
    }));

  const activeHardLedgers = (stateAfter?.macro.hardLedgers || [])
    .filter((l) => l.status === "active")
    .map((l) => {
      const exchangeDoor = Array.isArray(l.exchangeTerms)
        ? l.exchangeTerms.filter(Boolean).join("；")
        : "";
      const invalidationCondition = Array.isArray(l.invalidationTriggers)
        ? l.invalidationTriggers.filter(Boolean).join("；")
        : "";
      return {
        id: l.id,
        title: l.title,
        onstageMuted: Boolean(l.onstageMuted),
        onstageBoundary: String(l.onstageBoundary || "").trim(),
        ...(exchangeDoor ? { exchangeDoor } : {}),
        ...(invalidationCondition ? { invalidationCondition } : {}),
      };
    });

  const sparksWithStance = stateAfter
    ? (stateAfter.macro.sparks || [])
        .filter((s) => s.status === "available")
        .map((s, idx) => ({
          id: String(s.id || `SP_${idx + 1}`),
          sourceType: String(s.sourceType || "plot"),
          urgency: String(s.urgency || "casual"),
          onstageSpark: String(s.onstage_spark || "").trim(),
          triggerHint: String(s.trigger_hint || "").trim(),
          characterStance: String(s.characterStance || "").trim(),
        }))
    : (parsedPayload?.sparks || []).map((s, idx) => ({
        id: String(s.id || `SP_${idx + 1}`),
        sourceType: String(s.sourceType || "plot"),
        urgency: String(s.urgency || "casual"),
        onstageSpark: String(s.onstage_spark || "").trim(),
        triggerHint: String(s.trigger_hint || "").trim(),
        characterStance: String(s.character_stance || "").trim(),
      }));

  const ambientTrace = stateAfter?.macro.ambientTrace
    ? `${stateAfter.macro.ambientTrace.focus}：${stateAfter.macro.ambientTrace.motif}`
    : parsedPayload?.ambient_trace
      ? `${parsedPayload.ambient_trace.focus}：${parsedPayload.ambient_trace.motif}`
      : null;

  return {
    worldGravity,
    relationBaseline,
    permissionNotes,
    activeHardLedgers,
    sparksWithStance,
    ambientTrace,
  };
}

// ---------------------------------------------------------------------------
// Offline Case Audit (V4 vs Production AND V4 vs V3)
// ---------------------------------------------------------------------------

export interface BrainCreativeV4CaseAudit {
  caseId: string;
  title: string;
  mode: "init" | "tick";
  mountedLenses: string[];
  productionSha256: string;
  v3Sha256: string;
  v4Sha256: string;
  productionSystemChars: number;
  v3SystemChars: number;
  v4SystemChars: number;
  productionUserChars: number;
  v3UserChars: number;
  v4UserChars: number;
  systemDeltaVsProduction: number;
  systemDeltaVsV3: number;
  userDeltaVsProduction: number;
  userDeltaVsV3: number;
  productionEstTokens: number;
  v3EstTokens: number;
  v4EstTokens: number;
  storyMaterialsIdenticalToProductionAndV3: boolean;
  allProtocolDelimitersIntact: boolean;
  overfitHitsInV4System: string[];
  systemDiffFromV3: ReturnType<typeof computeReadableLineDiff>;
  userDiffFromV3: ReturnType<typeof computeReadableLineDiff>;
  v4PromptPair: BrainPromptPair;
  v3PromptPair: BrainPromptPair;
  productionPromptPair: BrainPromptPair;
}

export function auditBrainCreativeV4ForSnapshot(params: {
  caseId: string;
  title: string;
  mode: "init" | "tick";
  ctx: HarvestedContext;
  state: NdeV5State;
  wakeReason: string;
  narrativeProfile?: NarrativeProfile;
  rhythmProfile?: RhythmProfile;
}): BrainCreativeV4CaseAudit {
  const ctx = clonePlain(params.ctx);
  const state = clonePlain(params.state);
  const productionPromptPair =
    params.mode === "init"
      ? buildBrainInitPrompt(ctx, state, params.wakeReason, {
          narrativeProfile: params.narrativeProfile,
          rhythmProfile: params.rhythmProfile,
        })
      : buildBrainTickPrompt(ctx, state, params.wakeReason, {
          narrativeProfile: params.narrativeProfile,
          rhythmProfile: params.rhythmProfile,
        });

  const v3Res = applyBrainCreativeDraftV3ToPromptPair(productionPromptPair);
  const v4Res = applyBrainCreativeDraftV4ToPromptPair(productionPromptPair);

  const prodStoryBody = productionPromptPair.userPrompt.slice(
    0,
    productionPromptPair.userPrompt.lastIndexOf(PROMPT_TAIL_ANCHOR)
  );
  const v3StoryBody = v3Res.candidate.userPrompt.slice(
    0,
    v3Res.candidate.userPrompt.lastIndexOf(PROMPT_TAIL_ANCHOR)
  );
  const v4StoryBody = v4Res.candidate.userPrompt.slice(
    0,
    v4Res.candidate.userPrompt.lastIndexOf(V4_USER_PROMPT_TAIL_REPLACEMENT)
  );

  const storyMaterialsIdenticalToProductionAndV3 =
    prodStoryBody.length > 0 && prodStoryBody === v3StoryBody && prodStoryBody === v4StoryBody;

  const allProtocolDelimitersIntact = PROTOCOL_DELIMITERS.every((d) =>
    v4Res.candidate.systemPrompt.includes(d)
  );

  const v4AddedText = `${V4_TWO_STAGE_SYSTEM_BLOCK}\n${V4_USER_PROMPT_TAIL_REPLACEMENT}`;
  const overfitHitsInV4System = V4_ALL_FORBIDDEN_OVERFIT_TERMS.filter((term) =>
    v4AddedText.includes(term)
  );

  return {
    caseId: params.caseId,
    title: params.title,
    mode: params.mode,
    mountedLenses: extractMountedLensTitles(v4Res.candidate.userPrompt),
    productionSha256: v4Res.baselineSha256,
    v3Sha256: computePromptPairSha256(v3Res.candidate),
    v4Sha256: v4Res.candidateSha256,
    productionSystemChars: productionPromptPair.systemPrompt.length,
    v3SystemChars: v3Res.candidate.systemPrompt.length,
    v4SystemChars: v4Res.candidate.systemPrompt.length,
    productionUserChars: productionPromptPair.userPrompt.length,
    v3UserChars: v3Res.candidate.userPrompt.length,
    v4UserChars: v4Res.candidate.userPrompt.length,
    systemDeltaVsProduction:
      v4Res.candidate.systemPrompt.length - productionPromptPair.systemPrompt.length,
    systemDeltaVsV3:
      v4Res.candidate.systemPrompt.length - v3Res.candidate.systemPrompt.length,
    userDeltaVsProduction:
      v4Res.candidate.userPrompt.length - productionPromptPair.userPrompt.length,
    userDeltaVsV3: v4Res.candidate.userPrompt.length - v3Res.candidate.userPrompt.length,
    productionEstTokens: estimateTokens(
      productionPromptPair.systemPrompt + productionPromptPair.userPrompt
    ),
    v3EstTokens: estimateTokens(v3Res.candidate.systemPrompt + v3Res.candidate.userPrompt),
    v4EstTokens: estimateTokens(v4Res.candidate.systemPrompt + v4Res.candidate.userPrompt),
    storyMaterialsIdenticalToProductionAndV3,
    allProtocolDelimitersIntact,
    overfitHitsInV4System,
    systemDiffFromV3: computeReadableLineDiff(
      v3Res.candidate.systemPrompt,
      v4Res.candidate.systemPrompt
    ),
    userDiffFromV3: computeReadableLineDiff(
      v3Res.candidate.userPrompt,
      v4Res.candidate.userPrompt
    ),
    v4PromptPair: v4Res.candidate,
    v3PromptPair: v3Res.candidate,
    productionPromptPair,
  };
}
