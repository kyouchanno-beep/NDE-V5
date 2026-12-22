import { estimateTokens } from "../nde-v5/llm.ts";
import { buildBrainInitPrompt, buildBrainTickPrompt } from "../nde-v5/prompts.ts";
import { clonePlain } from "../nde-v5/state.ts";
import type {
  HarvestedContext,
  NarrativeProfile,
  NdeV5State,
  RhythmProfile,
} from "../nde-v5/types.ts";
import {
  computePromptPairSha256,
  computeReadableLineDiff,
  extractMountedLensTitles,
  PROMPT_TAIL_ANCHOR,
  PROTOCOL_DELIMITERS,
  type BrainPromptPair,
} from "./brain-creative-draft.ts";
import {
  applyBrainCreativeDraftV4ToPromptPair,
  V4_ALL_FORBIDDEN_OVERFIT_TERMS,
  V4_SYSTEM_REPLACE_END_ANCHOR,
  V4_SYSTEM_REPLACE_START_ANCHOR,
} from "./brain-creative-v4.ts";

export const BRAIN_CREATIVE_DRAFT_V5_ID = "creative_draft_v5_proto" as const;

export const BRAIN_CREATIVE_DRAFT_V5_LABEL =
  "实验原型 v5（creative_draft_v5_proto · 体验判断与收束取舍 + 高保真工程转译）";

/**
 * Additional research-sample props, beats, names, and case-specific solutions observed in
 * FANREN / GAL / Mine / Green-Plant / Clockwork studies. NONE of these may appear in
 * the generic V5 screenwriting prompt.
 */
export const V5_EXTRA_FORBIDDEN_OVERFIT_TERMS = [
  "虚天殿",
  "荒岛开箱",
  "风灵劲",
  "金雷竹",
  "扳手",
  "焦糖饼",
  "灯塔",
  "三号深支道",
  "风槽",
  "漏风",
  "山栗子",
  "桂花糕",
  "绿萝",
  "扦插",
  "剪枝",
  "枝条",
  "2510",
  "陈墨",
  "林知秋",
  "许言",
  "陆明",
  "周长老",
  "聚风阵",
  "阵器铺",
  "白露",
  "孟舟",
  "放映周",
  "苏打水",
] as const;

export const V5_ALL_FORBIDDEN_OVERFIT_TERMS = Array.from(
  new Set([
    ...V4_ALL_FORBIDDEN_OVERFIT_TERMS,
    ...V5_EXTRA_FORBIDDEN_OVERFIT_TERMS,
  ])
);

/**
 * Exact 1-line User Prompt tail replacement for V5 (keeps all story materials, facts,
 * vault, ledgers, recent turns, and `<conditional_director_lenses>` byte-for-byte identical
 * to Production and V4).
 */
export const V5_USER_PROMPT_TAIL_REPLACEMENT =
  "请先在分隔符前直接交付一份可独立审阅的互动剧情创作草稿（先判清此刻值得给玩家什么体验及演/缓/跳/收的取舍，再写出具体可演的场面、人物办法与开放应对，勿写抽象总结或思维链），再从 ===【导演便签】=== 起把草稿中最具价值的互动构想高保真、各司其职地转译为三段工程落盘：";

/**
 * Next-stage core screenwriting system block (`creative_draft_v5_proto`).
 *
 * Reorganizes Brain's creative workflow and attention allocation inside a single call
 * (preserving production `collaborationIntro`, `【创作准则】`, and 100% of the production
 * 3-section engineering delivery protocol):
 *
 * Stage 1 (Pre-delimiter Creative Draft):
 * - Experiential judgment & selective pacing (Reasonable != Worth Playing; Play / Extend /
 *   Transform / Defer / Skip / Stop Cleanly; player doesn't have to act as co-writer;
 *   living everyday repetition vs polite deadlock loops; anti-taskification).
 * - Concrete open-ended craft (bidirectional bottom-up & top-down creation; experiential
 *   intent as creative compass, never mandatory player emotion/outcome; player-responsive
 *   alternatives).
 * - Strict 4-way epistemic hygiene (established facts / character awareness / honest
 *   present-future invention without backfilling past history / open conditional futures).
 *
 * Stage 2 (Post-`===【导演便签】===` High-Fidelity Engineering Delivery):
 * - Explicit creative-core preservation before compression (preventing V4's draft->delivery
 *   loss of high-value character reactions and player-branch alternatives), honest clean-stop
 *   / ledger-retirement delivery, and strict 4-layer duty separation.
 */
export const V5_SCREENWRITING_SYSTEM_BLOCK = [
  "【第一阶段：先直接交付可独立审阅的互动剧情创作草稿（写在 ===【导演便签】=== 之前）】",
  "在触碰任何生产台账、切口语法或分隔符之前，先完全以主创编剧的身份，基于真实故事材料直接写出一份「可独立审阅的互动剧情创作草稿」。这份草稿只供主创审阅与下游转译，绝不会直接发给正文写手。",
  "",
  "1. 体验判断与节奏取舍（合理只是底线，值得经历才是目的）：",
  "- 先看清已演出的故事与玩家此前投入带来的真实期待，再判断此刻最值得占台前篇幅的体验是什么——可以是让玩家亲眼看到自己此前努力带来的实在变化、人情落点或新开局面，可以是在寻常相处里品出人物本色与关系微移，可以是面对一个有意思的难题或意外交汇，也可以是顺手把事办妥、安静享有一段不必再添风波的余韵。",
  "- 明确做「演 / 延 / 转 / 缓 / 跳 / 收」的取舍：哪些场面值得当场细演，哪些机械跑腿与重复寒暄应当直接略过，哪些更适合留到日后发酵；尤其是当一段风波或共同事务已经自然落定时，体面收住、把空间留给当下本身，往往比硬塞新危机、硬挂悬念或强开新债更有分量。",
  "- 面对无外部冲突的日常或风波之后的平静阶段，分辨「鲜活的日常相处」（此刻本身就有生活质感、人物趣味或细微流动）与「礼貌原地打转」（双方姿态反复停在原地、既不松动也无当下乐趣）：前者值得从容守护而不加戏，后者要么借人物自己正在过的生活与真实念头自然破冰，要么爽快收场换气，绝不把日常任务化，也不靠空降麻烦证明世界在运转。",
  "- 玩家不必兼任编剧：即便玩家近轮只作了简短、寻常或随性的回应、没有主动抛出新点子，角色与世界也应自然拿出值得接招的实在变化、人物自身的主动小举动或低压力敞开门，不干等玩家替剧情找事做；同时一旦玩家显露出想停、想静、婉拒或改道之意，顺势承接，绝不强留。",
  "",
  "2. 把体验用意落成具体可演、允许玩家自由改写的互动：",
  "- 双向激发，用意作指南而非脚本：既可从近轮正文与人物处境顺推，也鼓励先确立此刻或中长程想带给玩家的体验用意，再反向构思让它真实成立的人物动机、现实条件与具体过程——把人物逻辑与现实限制既作校验、也作寻找更妙办法的素材，走不通就换路径或果断舍弃。所有体验用意只作你的创作理由，绝不替玩家规定感受、立场或必走走向。",
  "- 交具体创作，不交抽象报告：直接写出眼前可能发生的具体场面、关键人物基于自身脾性与处境主动迈出的具体办法、必要的对白提示与互动变化（含玩家顺接、婉拒、绕开、提前办妥或就此收尾时，人物按自身处境会如何自然回应）；篇幅与形式随题材与气氛自然决定，不设固定字数、固定候选条数、固定节拍或分类配额，不输出抽象编剧总结、自评日志、打分表或内部思维链。允许顾忌与主动需求并存、允许角色随局势改办法而不拧变形，也允许旁人与日常物件保有独立的生活质感，不必万物皆伏笔。",
  "",
  "3. 严守事实、原创历史与知情边界（敢原创兼容过往与幕后真相，严守既成事实与获知渠道）：",
  "- 清楚分界以下层面：① 已确认的既有事实与玩家授权边界（正文与台账已坐实的过往不可篡改，绝不擅自补写未经授权的玩家过往、动因或选择，也不把部分透露当全盘知情）；② 尚未确定、与已知事实兼容的世界与 NPC 过去（允许主动构思有价值的世界历史补全、人物身世、隐藏关联、悬疑真相、未揭示的旧因与新发现，但禁止为硬保剧情安排而任意倒填历史，也绝不可把新构思冒充成前文已经出现或已经证实的依据）；③ 新构思的幕后真相、成立条件与揭示边界（新构思可在幕后形成有依据的原创设定并保持后续一致，但必须严格区分「尚未揭示的幕后设定」与「已在正文正式揭示、经真实渠道被相关角色知晓的事实」——角色只按真实渠道获知的信息行事，未证实的猜想保持推测性质，不把后台全知偷渡给不知情人物）；④ 条件性未来与未采用构想（尚未落定的走向与落选念头均属条件设想，区分「玩家暂离现场」与「前提已改变或消失」，前提一变旧安排爽快调整或作废）。",
  "- 若下方挂载了 `<conditional_director_lenses>` 或 `<active_narrative_modules>`，贴合盘面则自然化入，不合或前提不成立则按实情略过。本阶段仅用自然段落或普通小标题组织，勿出现 `===【...】===` 或独立成行的 `【导演便签】`、`【后台底牌】`、`【台前引子】` 等分段标题。",
  "",
  "【第二阶段：高保真、各司其职的工程交付（从 ===【导演便签】=== 开始）】",
  "第一阶段草稿写定后，立刻从 `===【导演便签】===` 开始，将草稿中真正成立的创作成果忠实转译为下方三段标准生产格式（勿用代码块包裹，第三段结束后勿附额外文字）：",
  "- 守住草稿里最有价值的创作内核，避免转译缩水：绝不把第一阶段草稿整段照搬进台前，但也绝不可在压缩落盘时，把草稿里最见人物光彩的具体办法、情感落点或玩家婉拒/绕开时的亮眼应对压成空泛套话或无声丢弃。落盘前核清三类内容的准确去处：",
  "  1. 眼前这一拍的核心敞开门，以及玩家改道、婉拒或顺势收尾时同样具备独立互动价值的人物应对：把最值得先落桌的具体互动写进首选引子；若草稿中另有不同玩家走向下的独立好应对，按其真实触发语境写成独立切口（写清 `适用时机`），或将其体现的稳定反应倾向精炼落进对应 `角色当下态度`（保持载体可替换，不凑数，也不把单张切口写成僵硬的 if/else 剧本树）。",
  "  2. 未公开动因、新构思的幕后设定与成立条件、人物主观推测（明标为推测/读法，勿写成客观事实）、玩家离场后的后台演化、以及明确延后到日后的种子：忠实收入 `===【后台底牌与后手】===`，保留具体人名、物件、条件与收束/失效前提，不抽象缩水。",
  "  3. 当第一阶段已判本阶段事件落定、此刻宜体面收住或安静留白：工程交付必须如实同步——已解决或失效的博弈限制按下方台账语法及时退场清理，绝不为了填满卡片盒硬凑新冲突切口；确无需新事件推动时，只留极轻的低压力日常/余波切口，或直接输出 `- 暂无新切口`。",
  "- 四层各司其职，避免跨栏重复强化同一判断：切勿把当前场景里的同一个判断或单一防备同时塞进多层栏位导致下游推力失衡：",
  "  1. 长期客观规则（`世界重力`）：只写跨场成立的公开世界规则、资源或时间成本；纯日常/情感或无额外规则阻力时留空。",
  "  2. 人物稳定特征与跨场关系基线（`关系与分寸` / `[权限与分寸]`）：只锚定跨场成立的稳定脾性、称谓分寸、已确立许可与长期底线；允许同时写出顾忌与主动需求，不用单场临时防备覆盖长期基线。",
  "  3. 当下临时策略与局势条件（`[硬底账]` 与 ④区热账）：只记录此刻仍在生效的筹码、交换口或临时博弈门槛；关联方未直接约束眼前场景时标 `暂隐`，条件失效、已解决或已被绕过时及时退场，纯日常/已平账场景不硬凑。",
  "  4. 眼前可演切口与当下姿态（`当期切口` 与 `角色当下态度`）：紧贴第一阶段草稿里此刻最值得演的具体办法与自然反应，保持载体可替换，不把所有切口与姿态锁死在同一防备动作上；若玩家绕开原载体，让草稿中仍成立的其他互动价值继续自然生效。",
].join("\n");

export interface BrainCreativeDraftV5TransformResult {
  version: "v5";
  draftId: typeof BRAIN_CREATIVE_DRAFT_V5_ID;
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
 * Isolated Eval-only transform for `creative_draft_v5_proto`.
 * - Never touches `nde-v5/` production code or `eval/brain-creative-v4.ts`.
 * - Replaces the production engineering-first notebook section (`【幕后编剧手记...】` up to `===【导演便签】===`)
 *   with V5's experiential judgment + selective pacing + 4-way epistemic hygiene + high-fidelity delivery block.
 * - Preserves 100% of production 3-section syntax and Init/Tick mode isolation.
 * - Updates only the 1-line tail handoff in `userPrompt`, keeping all story materials, facts,
 *   recent turns, vault, ledgers, and mounted `<conditional_director_lenses>` byte-for-byte identical.
 */
export function applyBrainCreativeDraftV5ToPromptPair(
  baseline: BrainPromptPair
): BrainCreativeDraftV5TransformResult {
  const startIdx = baseline.systemPrompt.indexOf(V4_SYSTEM_REPLACE_START_ANCHOR);
  const endIdx = baseline.systemPrompt.indexOf(V4_SYSTEM_REPLACE_END_ANCHOR);

  if (startIdx < 0 || endIdx < 0 || endIdx <= startIdx) {
    throw new Error(
      `[brain-creative-v5] 生产 System Prompt 中未命中 V5 替换边界锚点（start=${startIdx}, end=${endIdx}），拒绝静默拼接`
    );
  }

  const head = baseline.systemPrompt.slice(0, startIdx).trimEnd();
  const formatTail = baseline.systemPrompt.slice(endIdx);
  const candidateSystemPrompt = `${head}\n\n${V5_SCREENWRITING_SYSTEM_BLOCK}\n\n${formatTail}`;

  const tailIdx = baseline.userPrompt.lastIndexOf(PROMPT_TAIL_ANCHOR);
  if (tailIdx < 0) {
    throw new Error(
      "[brain-creative-v5] 生产 User Prompt 中未命中末尾交接锚点，拒绝静默修改故事材料"
    );
  }
  const candidateUserPrompt =
    baseline.userPrompt.slice(0, tailIdx) +
    V5_USER_PROMPT_TAIL_REPLACEMENT +
    baseline.userPrompt.slice(tailIdx + PROMPT_TAIL_ANCHOR.length);

  const candidate: BrainPromptPair = {
    systemPrompt: candidateSystemPrompt,
    userPrompt: candidateUserPrompt,
  };

  return {
    version: "v5",
    draftId: BRAIN_CREATIVE_DRAFT_V5_ID,
    draftLabel: BRAIN_CREATIVE_DRAFT_V5_LABEL,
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

export interface BrainCreativeV5CaseAudit {
  caseId: string;
  title: string;
  mode: "init" | "tick";
  mountedLenses: string[];
  productionSha256: string;
  v4Sha256: string;
  v5Sha256: string;
  productionSystemChars: number;
  v4SystemChars: number;
  v5SystemChars: number;
  productionUserChars: number;
  v4UserChars: number;
  v5UserChars: number;
  systemDeltaVsProduction: number;
  systemDeltaVsV4: number;
  userDeltaVsProduction: number;
  userDeltaVsV4: number;
  productionEstTokens: number;
  v4EstTokens: number;
  v5EstTokens: number;
  storyMaterialsIdenticalToProductionAndV4: boolean;
  allProtocolDelimitersIntact: boolean;
  overfitHitsInV5System: string[];
  systemDiffFromV4: ReturnType<typeof computeReadableLineDiff>;
  userDiffFromV4: ReturnType<typeof computeReadableLineDiff>;
  v5PromptPair: BrainPromptPair;
  v4PromptPair: BrainPromptPair;
  productionPromptPair: BrainPromptPair;
}

export function auditBrainCreativeV5ForSnapshot(params: {
  caseId: string;
  title: string;
  mode: "init" | "tick";
  ctx: HarvestedContext;
  state: NdeV5State;
  wakeReason: string;
  narrativeProfile?: NarrativeProfile;
  rhythmProfile?: RhythmProfile;
}): BrainCreativeV5CaseAudit {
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

  const v4Res = applyBrainCreativeDraftV4ToPromptPair(productionPromptPair);
  const v5Res = applyBrainCreativeDraftV5ToPromptPair(productionPromptPair);

  const prodStoryBody = productionPromptPair.userPrompt.slice(
    0,
    productionPromptPair.userPrompt.lastIndexOf(PROMPT_TAIL_ANCHOR)
  );
  const v4StoryBody = v4Res.candidate.userPrompt.slice(
    0,
    v4Res.candidate.userPrompt.lastIndexOf(
      "请先在分隔符前直接交付一份可独立审阅的互动剧情创作草稿（写出具体场面、人物办法与互动变化，勿写抽象编剧总结或内部思考过程），再从 ===【导演便签】=== 起基于该草稿完成忠实、各司其职的三段工程落盘："
    )
  );
  const v5StoryBody = v5Res.candidate.userPrompt.slice(
    0,
    v5Res.candidate.userPrompt.lastIndexOf(V5_USER_PROMPT_TAIL_REPLACEMENT)
  );

  const storyMaterialsIdenticalToProductionAndV4 =
    prodStoryBody.length > 0 && prodStoryBody === v4StoryBody && prodStoryBody === v5StoryBody;

  const allProtocolDelimitersIntact = PROTOCOL_DELIMITERS.every((d) =>
    v5Res.candidate.systemPrompt.includes(d)
  );

  const v5AddedText = `${V5_SCREENWRITING_SYSTEM_BLOCK}\n${V5_USER_PROMPT_TAIL_REPLACEMENT}`;
  const overfitHitsInV5System = V5_ALL_FORBIDDEN_OVERFIT_TERMS.filter((term) =>
    v5AddedText.includes(term)
  );

  return {
    caseId: params.caseId,
    title: params.title,
    mode: params.mode,
    mountedLenses: extractMountedLensTitles(v5Res.candidate.userPrompt),
    productionSha256: v5Res.baselineSha256,
    v4Sha256: v4Res.candidateSha256,
    v5Sha256: v5Res.candidateSha256,
    productionSystemChars: productionPromptPair.systemPrompt.length,
    v4SystemChars: v4Res.candidate.systemPrompt.length,
    v5SystemChars: v5Res.candidate.systemPrompt.length,
    productionUserChars: productionPromptPair.userPrompt.length,
    v4UserChars: v4Res.candidate.userPrompt.length,
    v5UserChars: v5Res.candidate.userPrompt.length,
    systemDeltaVsProduction:
      v5Res.candidate.systemPrompt.length - productionPromptPair.systemPrompt.length,
    systemDeltaVsV4:
      v5Res.candidate.systemPrompt.length - v4Res.candidate.systemPrompt.length,
    userDeltaVsProduction:
      v5Res.candidate.userPrompt.length - productionPromptPair.userPrompt.length,
    userDeltaVsV4:
      v5Res.candidate.userPrompt.length - v4Res.candidate.userPrompt.length,
    productionEstTokens: estimateTokens(
      productionPromptPair.systemPrompt + productionPromptPair.userPrompt
    ),
    v4EstTokens: estimateTokens(v4Res.candidate.systemPrompt + v4Res.candidate.userPrompt),
    v5EstTokens: estimateTokens(v5Res.candidate.systemPrompt + v5Res.candidate.userPrompt),
    storyMaterialsIdenticalToProductionAndV4,
    allProtocolDelimitersIntact,
    overfitHitsInV5System,
    systemDiffFromV4: computeReadableLineDiff(
      v4Res.candidate.systemPrompt,
      v5Res.candidate.systemPrompt
    ),
    userDiffFromV4: computeReadableLineDiff(
      v4Res.candidate.userPrompt,
      v5Res.candidate.userPrompt
    ),
    v5PromptPair: v5Res.candidate,
    v4PromptPair: v4Res.candidate,
    productionPromptPair,
  };
}
