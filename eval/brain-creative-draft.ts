import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { estimateTokens } from "../nde-v5/llm.ts";
import { buildBrainInitPrompt, buildBrainTickPrompt } from "../nde-v5/prompts.ts";
import { clonePlain, sanitizeNarrativeProfile, sanitizeRhythmProfile } from "../nde-v5/state.ts";
import type {
  HarvestedContext,
  NarrativeProfile,
  NdeV5State,
  RhythmProfile,
} from "../nde-v5/types.ts";
import { L1_BRAIN_EVAL_CASES } from "./datasets/l1-brain-snapshots.ts";
import { resolveSnapshotContext } from "./runtime.ts";

export type BrainCreativeDraftVersion = "v1" | "v2";

export const BRAIN_CREATIVE_DRAFT_V1_ID = "task_a_brain_creative_draft_v1";
export const BRAIN_CREATIVE_DRAFT_V2_ID = "task_a_brain_creative_draft_v2";
/** Default active draft ID (v2) while keeping v1 explicitly exported for offline audit/回查. */
export const BRAIN_CREATIVE_DRAFT_ID = BRAIN_CREATIVE_DRAFT_V2_ID;

export const BRAIN_CREATIVE_DRAFT_V1_LABEL =
  "Build A · Brain 互动创作第一版草稿 v1（保留回查：发现机会 → 人物办法 → 次序连锁 → 台前取舍）";
export const BRAIN_CREATIVE_DRAFT_V2_LABEL =
  "Build A · Brain 互动创作第二版草稿 v2（双向体验互校 · 创作中间过程 · 玩家换路/世界计划分层 · 仅替换 System step2，不改 C04）";
export const BRAIN_CREATIVE_DRAFT_LABEL = BRAIN_CREATIVE_DRAFT_V2_LABEL;

export const DEFAULT_CREATIVE_DRAFT_CASE_IDS = ["BRAIN-10", "BRAIN-11", "BRAIN-12"] as const;

export const PROTOCOL_DELIMITERS = [
  "===【导演便签】===",
  "===【后台底牌与后手】===",
  "===【当期台前风向与引子】===",
] as const;

export const PROMPT_TAIL_ANCHOR = "请先写《幕后编剧手记》推演，再按三段自然分隔符精炼落盘：";

/**
 * Exact production anchor from `nde-v5/prompts.ts` (lines 336-342 inside `buildBrainSystemPrompt`).
 * Shared across Init and Tick (both standard and rejected-replan branches).
 */
export const SYSTEM_STEP2_TARGET_ANCHOR = [
  "- 双向发散、交叉核验与候选对比（当此刻存在主动编排空间时执行；若第 1 步已判宜安静留白或顺势续演，则直接说明留白依据，不必硬凑候选）：",
  "  · 双向互校与创意继承：主动编排不等于必须凭空原创——先鉴赏角色卡、世界书、近轮正文与玩家即兴里已有的好素材，再同时从「自上而下」（此刻最值得玩家亲身体验的感受、乐趣、悬念或关系变化，含明确授权、兴趣推测与原创机会）与「自下而上」（人物此刻的真实意愿、生活处境、能力制约与世界因果）双向构思、继承、深化或组合；让人物真实选择反哺出更好的桥段，也用人物逻辑与世界因果交叉检验每个构思——**防事后合理化：绝不先挑一个顺手的套路桥段再硬掰人物去配合；一旦发现人物按真实顾忌、认知或脾性其实不会这么走，立刻反过来重审甚至改写你原本的导演体验目标，而不是把人物拧变形。**",
  "  · 真比较、宏观连拍与取舍判断：按盘面需要提出若干本质不同的候选思路（变换发起方、互动方式、人物切面或留白与否，避开惯性套路，但不为凑数硬编陪跑选项），再用你的剧作审美与宏观节奏感做真实取舍：① 分别检视「人物可信度」与「互动趣味」——哪一个非眼前这群人物不可、靠真实选择把人立活，又留出宽阔的玩家参与、反制、接招或转向空间？清醒承认构思复杂度或逻辑自洽不等于玩家趣味，宁可果断放弃平庸点子或暂存休眠仓，也不硬塞上台；② 遵循「价值先于重量」与「当下可自足」——先让玩家切身体验到人物或相处的魅力，再考虑抬高分量与风险；纯然完整的日常与相处本身就可成立，绝不强加伏笔、转折或关系变故；③ 顺应玩家投入、不硬切节奏——玩家正兴致勃勃投入当前方向时，优先思考如何顺势深化，绝不只为“换换节奏”而强行打断；④ 允许自愿改弦与干脆退场——角色可随真实反馈与新认知自愿调整、软化、强化或放弃原先打算；若旧前提已失效或问题已提前解决，果断清退旧案与旧限制，绝不硬造替代触发或新阻力。",
  "  · 可选深思切角（全凭当前局面自取，合则用、不合则略，绝非必答清单）：① 时序与旧事增量——走过近轮共同经历后，此刻再面对同一人、同一物或同一局面，其意味、分寸或机会与上次已有何实质不同？② 人选与关系距离——眼前这一拍，由最亲近的人接手更有戏，还是让边界分明的熟人、同僚或旁观者介入反而更有化学反应？③ 当下完整 vs 前提失效——眼前这段相处是否本身已足够完整无需加戏，抑或某条旧计划的前提已经消失、该由角色自愿改弦更张或干脆作罢？",
  "- 选定持续局面、主动让位与披萨式演化：",
  "  · 明确拍板此刻最值得聚焦的主局面/桥段（若盘面确有互不抢戏的并行线也可并列，若判宜静处留白则直说留白重心），写清：① 为什么它胜过被放弃的候选（被放弃的候选即止于手记或仅留极轻的休眠闲笔，绝不硬塞上台）；② NPC 源于自身意愿与处境的主动动作、目标、现实制约与因果依据；③ 玩家接球后开放的多种走向，以及若玩家改换做法、提前解决或抽身转向，底层仍成立的诉求/约束与已失效载体如何分开处置。",
  "  · 持续投入、即兴吸收与转向让位：玩家持续投入某方向时，以玩家实际选择为新起点再展开横向/纵深可能性（挖掘更深的关系变化、新筹码、新侧面或意外后果，绝不只做同场景/同动作/同物件的表层换皮）；其余平行方向按新局面自然融合进主轴、暂时让步、潜伏入④⑤、独立演化或自然过期失效（未被选中的方向绝不自动等同于玩家拒绝，亦不强维持固定配比）。若玩家或正文临时生出比旧预案更有潜力的方向，主动让位、吸收、融合与重编，绝不因旧布局复杂或投入较多而执着维护旧案；若原局面背后的体验价值能顺新路径换载体承接则自然转译，否则干脆放手不拉轨。",
].join("\n");

/**
 * Preserved Round-1 Draft (v1) for offline comparison & auditability.
 */
export const SYSTEM_STEP2_CANDIDATE_REPLACEMENT_V1 = [
  "- 发现机会、构思人物办法与连锁编排（若第 1 步已判宜安静继续或顺手把事办完，直接写清依据即可，绝不硬凑戏份；同样平等允许「直接把事情办好」与「安静继续」两条无算计路径）：",
  "  · ① 发现机会（先看现成零件，不空降新危机）：先扫手头已有的真实素材——谁手里现成的物什、本职权力、常规流程、未了旧账、日常小麻烦、刚说出口的话，或某人此刻想遮掩/护住/赶着办成的事——只要放进眼前处境，就会让某个角色「今天」的处境、成本或可用做法发生真实变化？若是平实日常或初遇，机会往往就在角色手头的本职习惯、顺手关照或一个带个人脾气的小提议里，不必强找阴谋或阻力；若是玩家已持续追进的场面，必须从上一轮已经问出口、摆上桌的新起点往深处走，绝不倒带重问已问过的问题。",
  "  · ② 想人物具体办法（禁空写“试探/施压/等待”）：确定最先动身的角色，用他自己真实拥有的身份、职责、规矩、资源、习惯或信息差，想出他具体打算怎么把事办成或把局撑住——可以是一步带代价的公开动作、换对象或换场合说话、亮一半真话留一半底牌、借现成规矩立一道门槛，也可以就是老老实实把眼前事办妥、干脆收手或暂时退一步。**防事后合理化：绝不先挑一个顺手桥段再硬掰人物配合；一旦按真实脾性、顾忌或认知他根本不会这么做，立刻换掉桥段或重审体验目标。**",
  "  · ③ 排次序与连锁反应（谁先动、谁看见、谁改做法）：如果场面牵动多方或旁人，顺着真实视野与时间先后推演一步——甲做出这个台面可见的举动后，乙或丙按各自真实能看见/听见的那部分（严禁把后台暗情当公开消息）会立刻看出什么，谁的成本、紧迫感或下一步打算因此被改写？反查一句：如果把先后次序调换、或去掉某个目击/经手人，局面还会不会有变化？若谁也没因别人的动作改做法，只是各自原地摆姿态等玩家逐一盘问，就重新找能产生真实传导的那一步。（纯双人相处或平静日常，只需看对方接住这一步后的真实分寸变化，不必硬拉第三方。）",
  "  · ④ 盖住解释做取舍（真比较，不凑陪跑选项）：只在盘面确有不同走向时列出 2~3 条本质不同的候选（含「直接办妥/安静继续」在内，不硬凑数）。**取舍检验：把后台设定和动机解释全盖住，只看玩家在台前实际碰到的人、事与能做的选择——各候选之间，发起方、具体做法和玩家手里的可做之事是不是真的不同，而不只是“换个地方问同一件事”？** 优先选最贴合眼前人物、当下本身就成立且给玩家留出宽阔接招/反制/绕开/抽身空间的方案；平庸点子或落选候选直接留在手记或极轻存入休眠闲笔，绝不塞上台前。",
  "- 拍板焦点与玩家改道弹性：",
  "  · 明确写清本轮拍板的焦点（或直接办妥/安静继续的重心）：为什么它胜过落选候选；谁先做什么具体动作、凭什么做、要承担什么代价或顾忌；台面将出现什么可见变化，把哪些不同的应对入口留给玩家。",
  "  · 改道与失效分账：提前拆清两件事——如果玩家临时改主意、直接顺手把事办成、绕过原切口或抽身离开，**哪些底层条件/人物诉求依然成立**（可换载体自然承接或在后台继续演化），**哪些具体安排/门槛已随前提消失而立刻作废**（果断清退，绝不硬造替代巧合或把旧案硬拉回轨）；玩家持续投入或即兴带出更有生命力的新方向时，立刻以玩家最新真实选择为新起点顺势深化或主动让位。",
].join("\n");

/**
 * Round-2 Draft (v2) — Active experimental candidate for single-brain live testing.
 * Revisions from Round-1 independent review:
 * 1) Removes fixed "2~3 candidates" quota (neither forced nor capped).
 * 2) Restores & deepens top-down experience ambition mutually checked against bottom-up character logic.
 * 3) Treats discovery / concrete moves / sequence & chain reaction as optional craft tools (not a mandatory pipeline),
 *    and explicitly affirms characters initiating calm, pleasant, or unexpected moments out of their own nature.
 * 4) Deepens intermediate craft: realistic info channels (never treating backstage vault/dormant facts as NPC-known),
 *    using real conditions without overriding player agency/belongings, willing NPC reciprocity when player already acted,
 *    why the opportunity clicks right now, and reasonable original invention.
 * 5) Separates "player pivots / leaves scene" from "world plan invalidation" into independent progression,
 *    voluntary adjustment, and genuine precondition invalidation.
 * 6) Preserves backstage-covered stage-value check focusing on genuinely new player experience & participation.
 */
export const SYSTEM_STEP2_CANDIDATE_REPLACEMENT_V2 = [
  "- 双向构思与创作推演（先立体验想象，再用人物逻辑与世界因果反校；以下方法按盘面需要自取，绝非所有场景必须打卡的流水线）：",
  "  · 自上而下定体验野心，与自下而上互相校验：先问自己——眼下这一拍，最值得让玩家亲身经历什么、为什么好玩或动人、可以通过怎样的具体互动让它成立？不必局限于只复述台账里的现成字面，允许贴合世界常识与人物逻辑的合理原创；同时也平等认可「直接把事情办好」「安静继续」以及人物出于自身兴致、善意或品味主动创造一次平静、愉快、出人意料的相处。随后立刻拿人物真实处境、性格脾气、手头条件与世界因果反校——**防事后合理化：绝不先挑顺手桥段再硬掰人物配合；一旦发现人物按真实顾忌、认知或习惯其实不会这么走，立刻由人物逻辑反过来修正甚至改写原定体验目标。**",
  "  · 推清创作中间过程（信息渠道、条件借用、真实传导与此刻成立）：当局面适合主动生戏或推进时，按需要选用这些创作抓手，把中间环节想实而非跳过——① 机会为什么恰好在此刻成立（刚说出口的话、刚发生的动作、现成物件/职权/常规流程、未了旧账或日常小麻烦，为何偏偏让某人「今天」有了新想法或新成本）；② 人物具体打算怎么做（禁空写“试探/施压/等待”，也别把旧盘问换个壳再考一遍；若玩家已经付出行动或亮出实据，考虑人物自己是否也愿意迈出承担代价或松动的一步；涉及玩家自身物品、行程或决定时绝不默认玩家已同意）；③ 人物凭什么知道、这一步又会怎样实际影响另一个人——严格区分后台已有信息与角色真实已知，角色若要得知某事必须经过合理可见的现实渠道（绝不把后台底牌或闲笔直接当人物已知）；如果甲的台面可见举动落进乙的真实视野，会如何改写乙的判断、成本或下一步做法？纯双人相处或平静日常，只需看两人之间的自然分寸与互动化学反应，不必硬拉第三方。",
  "  · 按需展开候选与台前价值检验：根据盘面复杂度与创作需要自行决定是否展开多条候选、展开几条（不硬凑陪跑选项，也不设死板条数上限；盘面天然只成立一条好路或宜安静继续时直接拍板即可）。**盖住幕后解释检台前：把后台设定和动机解释全盖住，只看台前玩家实际碰到的人、事与当下场面——玩家究竟获得了什么原本没有的新体验、新局势变化或不同参与方式？** 优先保留非眼前这群人不可、当下本身就成立且给玩家留出宽阔接招/反制/绕开/抽身空间的方案；落选点子止于手记或极轻存入休眠闲笔，绝不塞上台前。",
  "- 拍板焦点与世界/玩家双轨演化：",
  "  · 明确写清本轮拍板的焦点（或直接办妥/安静继续的重心）：它给玩家带来的独特台前价值是什么；核心角色凭什么条件、经过什么合理信息渠道做出哪一步具体行动或主动提议；台面会出现什么可见变化，把哪些开放应对空间留给玩家。",
  "  · 区分「玩家换路」与「世界计划失效」：玩家离开现场、暂不接招或转向别处，**并不自动取消 NPC 按自身处境正在推进的安排**；只有当该计划依赖的实际前提发生变化（关键条件改变、隐情被点破、事项已提前办成或窗口已过）时，相应计划才会变化。提前分清三类走向：① 独立发展（玩家换路后前提仍在，NPC 安排继续在后台按条件推进）；② 主动调整（NPC 随新见闻、玩家反馈或真实结果自愿修正、软化或放弃原打算）；③ 真正失效（前提消失时果断清退旧安排与旧门槛，绝不硬造替代巧合把旧案拉回轨）。玩家持续投入或即兴带出更有生命力的新方向时，立刻以玩家最新真实选择为新起点顺势深化或主动让位，绝不倒带重演已发生的节点。",
].join("\n");

/** Default active System replacement points to v2. */
export const SYSTEM_STEP2_CANDIDATE_REPLACEMENT = SYSTEM_STEP2_CANDIDATE_REPLACEMENT_V2;

/**
 * Preserved Round-1 conditional anchor for `C04_MULTIPARTY_STAKES` from `nde-v5/funnel.ts` (lines 1779-1781).
 * NOTE: v2 intentionally does NOT modify C04; retained strictly for v1 offline comparison.
 */
export const C04_LENS_HEADER_ANCHOR = "- 【多方利益与筹码纵深】";

export const C04_LENS_TARGET_ANCHOR =
  "- 【多方利益与筹码纵深】先核对眼下是否真存在多方利益拉扯、职责碰撞或信息差博弈（若其实只是立场一致的顺畅合作、单纯善意或平静日常，按原样展开即可，绝不硬造阴谋或反派）；若确有多方牵动，再追问：各方哪怕并无敌意，各自合理的行动、信息盲区与现实掣肘会共同造成怎样的合作、摩擦或无一方完整策划过的局势？除了正面对峙，有没有更贴合各方处境的局部交换口、次生后果或信息落差，把真正的取舍权交到玩家手里？";

export const C04_LENS_CANDIDATE_REPLACEMENT =
  "- 【多方利益与筹码纵深】先核对眼下是否真存在多方利益拉扯、职责碰撞或信息差博弈（若其实只是顺畅合作、单纯善意或平静日常，直接把事办好或安静继续即可，绝不硬造阴谋或反派）；若确有多方牵动，别把各方写成彼此孤立、原地等玩家逐一盘问的静态摆设——追问：哪一方会先动用自己现成的职权、规矩、筹码或手头资源走出一步台面可见的实招？这一步落进另一方真实视野后，会怎样改写对方的顾忌、紧迫感或下一步做法，从而把可借势、可插手、可撮合、可反制或干脆抽身的活局交到玩家手里？";

/**
 * Terms that must never leak into general Brain creative prompt text (case names, proper nouns,
 * specific case props, or case answers).
 */
export const ANTI_OVERFIT_FORBIDDEN_TERMS = [
  "灵矿",
  "青崖",
  "沈执事",
  "老赵",
  "周长老",
  "陆明",
  "丹阁",
  "阵器铺",
  "东街",
  "复验",
  "修缮费",
  "修缮单",
  "陈墨",
  "周明川",
  "顾沉",
  "天文钟",
  "铁盒",
  "雾港",
  "老贺",
  "潮汐",
  "林知秋",
  "许言",
  "绿植铺",
  "绿萝",
  "虎皮兰",
  "换盆",
  "窗户朝向",
  "虚天殿",
  "韩立",
  "极阴",
  "蛮胡子",
  "老梁",
  "许岚",
  "茶室",
] as const;

export interface BrainPromptPair {
  systemPrompt: string;
  userPrompt: string;
}

export interface AnchorPatchRecord {
  anchorName: string;
  targetChannel: "system" | "user";
  mode: "required" | "conditional";
  status: "applied" | "not_mounted";
  beforeChars: number;
  afterChars: number;
  charDelta: number;
}

export interface BrainCreativeDraftPatchApplication {
  version: BrainCreativeDraftVersion;
  draftId: string;
  candidate: BrainPromptPair;
  patches: AnchorPatchRecord[];
  combinedReplacementText: string;
}

export interface DiffHunk {
  beforeStart: number;
  beforeCount: number;
  afterStart: number;
  afterCount: number;
  lines: string[];
}

export interface ReadableLineDiff {
  changed: boolean;
  addedLines: number;
  removedLines: number;
  hunks: DiffHunk[];
  unifiedText: string;
}

export interface BrainCreativeDraftInvariantReport {
  allPassed: boolean;
  checks: Array<{
    name: string;
    passed: boolean;
    detail: string;
  }>;
}

export interface BrainCreativeDraftCaseComparison {
  version: BrainCreativeDraftVersion;
  draftId: string;
  caseId: string;
  title: string;
  genre: string;
  mode: "init" | "tick";
  baseFloor: number;
  wakeReason: string;
  mountedLenses: string[];
  baseline: BrainPromptPair;
  candidate: BrainPromptPair;
  baselineSha256: string;
  candidateSha256: string;
  patches: AnchorPatchRecord[];
  metrics: {
    baselineSystemChars: number;
    candidateSystemChars: number;
    systemCharDelta: number;
    baselineUserChars: number;
    candidateUserChars: number;
    userCharDelta: number;
    baselineTotalChars: number;
    candidateTotalChars: number;
    totalCharDelta: number;
    baselineEstTokens: number;
    candidateEstTokens: number;
    estTokenDelta: number;
  };
  systemDiff: ReadableLineDiff;
  userDiff: ReadableLineDiff;
  invariants: BrainCreativeDraftInvariantReport;
}

export function computePromptPairSha256(pair: BrainPromptPair): string {
  return createHash("sha256")
    .update(`${pair.systemPrompt}\n<<<NDE_USER_PROMPT_BOUNDARY>>>\n${pair.userPrompt}`, "utf8")
    .digest("hex")
    .slice(0, 16);
}

export function countExactOccurrences(haystack: string, needle: string): number {
  if (!needle) return 0;
  let count = 0;
  let fromIndex = 0;
  while (true) {
    const idx = haystack.indexOf(needle, fromIndex);
    if (idx === -1) break;
    count += 1;
    fromIndex = idx + 1;
  }
  return count;
}

/**
 * Strictly replaces an exact unique anchor inside an isolated string copy.
 * Throws explicitly if the anchor is missing (0 matches) or ambiguous (>1 matches).
 */
export function replaceUniqueAnchor(
  source: string,
  target: string,
  replacement: string,
  anchorName: string
): string {
  if (!target) {
    throw new Error(`[brain-creative-draft] Target anchor is empty: ${anchorName}`);
  }
  const matches = countExactOccurrences(source, target);
  if (matches === 0) {
    throw new Error(
      `[brain-creative-draft] Required anchor missing (${anchorName}): production prompt no longer matches expected substring.`
    );
  }
  if (matches > 1) {
    throw new Error(
      `[brain-creative-draft] Anchor match is ambiguous (${anchorName}): expected 1 occurrence, found ${matches}.`
    );
  }
  const idx = source.indexOf(target);
  return source.slice(0, idx) + replacement + source.slice(idx + target.length);
}

/**
 * Applies Round-2 candidate (v2) to an isolated copy of a production Brain prompt pair.
 * Strictly replaces ONLY `system_step2_creative_core` — `userPrompt` and C04 lens are untouched.
 */
export function applyBrainCreativeDraftV2ToPromptPair(
  baseline: BrainPromptPair
): BrainCreativeDraftPatchApplication {
  return applyBrainCreativeDraftToPromptPair(baseline, {
    version: "v2",
    includeC04LensPatch: false,
  });
}

export function applyBrainCreativeDraftToPromptPair(
  baseline: BrainPromptPair,
  opts?: {
    version?: BrainCreativeDraftVersion;
    includeC04LensPatch?: boolean;
    systemTarget?: string;
    systemReplacement?: string;
    c04HeaderAnchor?: string;
    c04Target?: string;
    c04Replacement?: string;
  }
): BrainCreativeDraftPatchApplication {
  const version: BrainCreativeDraftVersion = opts?.version ?? "v2";
  const draftId =
    version === "v1" ? BRAIN_CREATIVE_DRAFT_V1_ID : BRAIN_CREATIVE_DRAFT_V2_ID;
  // v2 explicitly leaves C04 production lens untouched unless caller explicitly opts in for offline experiment.
  const includeC04 =
    opts?.includeC04LensPatch !== undefined ? opts.includeC04LensPatch : version === "v1";
  const sysTarget = opts?.systemTarget ?? SYSTEM_STEP2_TARGET_ANCHOR;
  const sysReplacement =
    opts?.systemReplacement ??
    (version === "v1"
      ? SYSTEM_STEP2_CANDIDATE_REPLACEMENT_V1
      : SYSTEM_STEP2_CANDIDATE_REPLACEMENT_V2);
  const c04Header = opts?.c04HeaderAnchor ?? C04_LENS_HEADER_ANCHOR;
  const c04Target = opts?.c04Target ?? C04_LENS_TARGET_ANCHOR;
  const c04Replacement = opts?.c04Replacement ?? C04_LENS_CANDIDATE_REPLACEMENT;

  const patches: AnchorPatchRecord[] = [];
  const appliedTexts: string[] = [];

  const nextSystem = replaceUniqueAnchor(
    baseline.systemPrompt,
    sysTarget,
    sysReplacement,
    "system_step2_creative_core"
  );
  patches.push({
    anchorName: "system_step2_creative_core",
    targetChannel: "system",
    mode: "required",
    status: "applied",
    beforeChars: sysTarget.length,
    afterChars: sysReplacement.length,
    charDelta: sysReplacement.length - sysTarget.length,
  });
  appliedTexts.push(sysReplacement);

  let nextUser = baseline.userPrompt;
  if (includeC04) {
    const headerCount = countExactOccurrences(baseline.userPrompt, c04Header);
    if (headerCount === 0) {
      patches.push({
        anchorName: "user_lens_c04_multiparty_stakes",
        targetChannel: "user",
        mode: "conditional",
        status: "not_mounted",
        beforeChars: 0,
        afterChars: 0,
        charDelta: 0,
      });
    } else if (headerCount > 1) {
      throw new Error(
        `[brain-creative-draft] Conditional lens header ambiguous (user_lens_c04_multiparty_stakes): found ${headerCount} occurrences.`
      );
    } else {
      nextUser = replaceUniqueAnchor(
        baseline.userPrompt,
        c04Target,
        c04Replacement,
        "user_lens_c04_multiparty_stakes"
      );
      patches.push({
        anchorName: "user_lens_c04_multiparty_stakes",
        targetChannel: "user",
        mode: "conditional",
        status: "applied",
        beforeChars: c04Target.length,
        afterChars: c04Replacement.length,
        charDelta: c04Replacement.length - c04Target.length,
      });
      appliedTexts.push(c04Replacement);
    }
  }

  return {
    version,
    draftId,
    candidate: {
      systemPrompt: nextSystem,
      userPrompt: nextUser,
    },
    patches,
    combinedReplacementText: appliedTexts.join("\n"),
  };
}

export function extractMountedLensTitles(userPrompt: string): string[] {
  const blockMatch = userPrompt.match(
    /<conditional_director_lenses>([\s\S]*?)<\/conditional_director_lenses>/
  );
  if (!blockMatch) return [];
  const titles: string[] = [];
  for (const line of blockMatch[1].split("\n")) {
    const m = line.match(/^- 【([^】]+)】/);
    if (m) titles.push(m[1]);
  }
  return titles;
}

/**
 * Computes a clean, readable line-level unified diff with 2 lines of surrounding context.
 */
export function computeReadableLineDiff(before: string, after: string): ReadableLineDiff {
  if (before === after) {
    return {
      changed: false,
      addedLines: 0,
      removedLines: 0,
      hunks: [],
      unifiedText: "（无改动）",
    };
  }

  const a = before.split("\n");
  const b = after.split("\n");
  const m = a.length;
  const n = b.length;

  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));
  for (let i = m - 1; i >= 0; i -= 1) {
    for (let j = n - 1; j >= 0; j -= 1) {
      if (a[i] === b[j]) {
        dp[i][j] = dp[i + 1][j + 1] + 1;
      } else {
        dp[i][j] = dp[i + 1][j] >= dp[i][j + 1] ? dp[i + 1][j] : dp[i][j + 1];
      }
    }
  }

  type Op = { kind: "eq" | "del" | "add"; text: string; aLine: number; bLine: number };
  const ops: Op[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      ops.push({ kind: "eq", text: a[i], aLine: i + 1, bLine: j + 1 });
      i += 1;
      j += 1;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      ops.push({ kind: "del", text: a[i], aLine: i + 1, bLine: j + 1 });
      i += 1;
    } else {
      ops.push({ kind: "add", text: b[j], aLine: i + 1, bLine: j + 1 });
      j += 1;
    }
  }
  while (i < m) {
    ops.push({ kind: "del", text: a[i], aLine: i + 1, bLine: j + 1 });
    i += 1;
  }
  while (j < n) {
    ops.push({ kind: "add", text: b[j], aLine: i + 1, bLine: j + 1 });
    j += 1;
  }

  let addedLines = 0;
  let removedLines = 0;
  for (const op of ops) {
    if (op.kind === "add") addedLines += 1;
    if (op.kind === "del") removedLines += 1;
  }

  const contextRadius = 2;
  const changedIndices = ops
    .map((op, idx) => (op.kind !== "eq" ? idx : -1))
    .filter((idx) => idx >= 0);

  const ranges: Array<[number, number]> = [];
  for (const idx of changedIndices) {
    const start = Math.max(0, idx - contextRadius);
    const end = Math.min(ops.length - 1, idx + contextRadius);
    if (ranges.length === 0 || start > ranges[ranges.length - 1][1] + 1) {
      ranges.push([start, end]);
    } else {
      ranges[ranges.length - 1][1] = Math.max(ranges[ranges.length - 1][1], end);
    }
  }

  const hunks: DiffHunk[] = [];
  const unifiedChunks: string[] = [];
  for (const [start, end] of ranges) {
    const slice = ops.slice(start, end + 1);
    const beforeStart = slice[0].aLine;
    const afterStart = slice[0].bLine;
    const beforeCount = slice.filter((s) => s.kind !== "add").length;
    const afterCount = slice.filter((s) => s.kind !== "del").length;
    const lines = slice.map((s) => {
      if (s.kind === "eq") return `  ${s.text}`;
      if (s.kind === "del") return `- ${s.text}`;
      return `+ ${s.text}`;
    });
    hunks.push({ beforeStart, beforeCount, afterStart, afterCount, lines });
    unifiedChunks.push(
      `@@ -${beforeStart},${beforeCount} +${afterStart},${afterCount} @@\n${lines.join("\n")}`
    );
  }

  return {
    changed: true,
    addedLines,
    removedLines,
    hunks,
    unifiedText: unifiedChunks.join("\n\n"),
  };
}

export function auditCreativeDraftInvariants(
  baseline: BrainPromptPair,
  candidate: BrainPromptPair,
  replacementText: string,
  version: BrainCreativeDraftVersion = "v2"
): BrainCreativeDraftInvariantReport {
  const checks: Array<{ name: string; passed: boolean; detail: string }> = [];

  const missingDelimiters = PROTOCOL_DELIMITERS.filter((d) => !candidate.systemPrompt.includes(d));
  checks.push({
    name: "protocol_delimiters_intact",
    passed: missingDelimiters.length === 0,
    detail:
      missingDelimiters.length === 0
        ? "三段协议分隔符全部保留"
        : `缺失分隔符: ${missingDelimiters.join(", ")}`,
  });

  const schemaMarker = "【落盘格式】";
  const baseSchemaIdx = baseline.systemPrompt.indexOf(schemaMarker);
  const candSchemaIdx = candidate.systemPrompt.indexOf(schemaMarker);
  const schemaByteIdentical =
    baseSchemaIdx >= 0 &&
    candSchemaIdx >= 0 &&
    baseline.systemPrompt.slice(baseSchemaIdx) === candidate.systemPrompt.slice(candSchemaIdx);
  checks.push({
    name: "output_schema_byte_identical",
    passed: schemaByteIdentical,
    detail: schemaByteIdentical
      ? "【落盘格式】至文末逐字节不变（兼容 parser 与 tool_armor）"
      : "【落盘格式】段发生意外改动",
  });

  const tailIntact = candidate.userPrompt.trimEnd().endsWith(PROMPT_TAIL_ANCHOR);
  checks.push({
    name: "user_tail_anchor_intact",
    passed: tailIntact,
    detail: tailIntact ? "User Prompt 尾部落盘指令锚点完整保留" : "User Prompt 尾部锚点被破坏",
  });

  const sovereigntyIntact =
    candidate.systemPrompt.includes("绝不预设玩家答应、追查、站队、情绪反应或情感归宿") &&
    candidate.systemPrompt.includes("后台秘密绝不能出现在台前");
  checks.push({
    name: "sovereignty_and_secret_firewall_intact",
    passed: sovereigntyIntact,
    detail: sovereigntyIntact
      ? "玩家主权与后台秘密防火墙铁律完整保留"
      : "玩家主权或后台秘密防火墙条款受损",
  });

  const nonSchemingAllowed =
    replacementText.includes("直接把事情办好") && replacementText.includes("安静继续");
  checks.push({
    name: "non_scheming_escape_valves_present",
    passed: nonSchemingAllowed,
    detail: nonSchemingAllowed
      ? "明确允许「直接把事情办好」与「安静继续」无算计路径"
      : "缺少直接办妥或安静继续的显式放行语句",
  });

  const leakedTerms = ANTI_OVERFIT_FORBIDDEN_TERMS.filter((term) => replacementText.includes(term));
  checks.push({
    name: "zero_case_overfit_terms",
    passed: leakedTerms.length === 0,
    detail:
      leakedTerms.length === 0
        ? "替换文本零案例专有名词、零具体道具、零案例答案"
        : `检测到案例特化词: ${leakedTerms.join("、")}`,
  });

  if (version === "v2") {
    const noFixedQuota = !/2[~～-]3/.test(replacementText);
    checks.push({
      name: "v2_no_fixed_candidate_quota",
      passed: noFixedQuota,
      detail: noFixedQuota
        ? "已取消固定 2~3 条候选配额，不硬凑也不封顶"
        : "仍残留固定 2~3 条候选配额措辞",
    });

    const hasDualRecheck =
      replacementText.includes("自上而下") &&
      replacementText.includes("自下而上") &&
      replacementText.includes("改写原定体验目标");
    checks.push({
      name: "v2_top_down_bottom_up_mutual_check",
      passed: hasDualRecheck,
      detail: hasDualRecheck
        ? "已恢复并深化自上而下体验构思与自下而上人物逻辑互校"
        : "缺少自上而下/自下而上双向互校表述",
    });

    const hasPivotVsInvalidation =
      replacementText.includes("独立发展") &&
      replacementText.includes("主动调整") &&
      replacementText.includes("真正失效") &&
      replacementText.includes("并不自动取消");
    checks.push({
      name: "v2_pivot_vs_world_invalidation_split",
      passed: hasPivotVsInvalidation,
      detail: hasPivotVsInvalidation
        ? "已明确区分玩家换路与世界计划前提失效（独立发展/主动调整/真正失效）"
        : "缺少玩家换路与世界计划失效的分层表述",
    });

    const userUntouched = candidate.userPrompt === baseline.userPrompt;
    checks.push({
      name: "v2_user_prompt_and_c04_untouched",
      passed: userUntouched,
      detail: userUntouched
        ? "v2 仅替换 System step2，User Prompt 与 C04 生产透镜逐字节不变"
        : "v2 意外改动了 User Prompt / C04 透镜",
    });
  }

  return {
    allPassed: checks.every((c) => c.passed),
    checks,
  };
}

export function buildBrainCreativeDraftComparisonFromInputs(input: {
  id: string;
  title: string;
  genre: string;
  mode: "init" | "tick";
  baseFloor: number;
  ctx: HarvestedContext;
  state: NdeV5State;
  wakeReason: string;
  options?: { narrativeProfile?: NarrativeProfile; rhythmProfile?: RhythmProfile };
  version?: BrainCreativeDraftVersion;
  includeC04LensPatch?: boolean;
}): BrainCreativeDraftCaseComparison {
  const version: BrainCreativeDraftVersion = input.version ?? "v2";
  const ctxCopy = clonePlain(input.ctx);
  const stateCopy = clonePlain(input.state);
  const baseline =
    input.mode === "init"
      ? buildBrainInitPrompt(ctxCopy, stateCopy, input.wakeReason, input.options)
      : buildBrainTickPrompt(ctxCopy, stateCopy, input.wakeReason, input.options);

  const applied = applyBrainCreativeDraftToPromptPair(baseline, {
    version,
    includeC04LensPatch: input.includeC04LensPatch,
  });

  const baselineTotalChars = baseline.systemPrompt.length + baseline.userPrompt.length;
  const candidateTotalChars =
    applied.candidate.systemPrompt.length + applied.candidate.userPrompt.length;
  const baselineEstTokens = estimateTokens(baseline.systemPrompt + baseline.userPrompt);
  const candidateEstTokens = estimateTokens(
    applied.candidate.systemPrompt + applied.candidate.userPrompt
  );

  return {
    version,
    draftId: applied.draftId,
    caseId: input.id,
    title: input.title,
    genre: input.genre,
    mode: input.mode,
    baseFloor: input.baseFloor,
    wakeReason: input.wakeReason,
    mountedLenses: extractMountedLensTitles(baseline.userPrompt),
    baseline,
    candidate: applied.candidate,
    baselineSha256: computePromptPairSha256(baseline),
    candidateSha256: computePromptPairSha256(applied.candidate),
    patches: applied.patches,
    metrics: {
      baselineSystemChars: baseline.systemPrompt.length,
      candidateSystemChars: applied.candidate.systemPrompt.length,
      systemCharDelta: applied.candidate.systemPrompt.length - baseline.systemPrompt.length,
      baselineUserChars: baseline.userPrompt.length,
      candidateUserChars: applied.candidate.userPrompt.length,
      userCharDelta: applied.candidate.userPrompt.length - baseline.userPrompt.length,
      baselineTotalChars,
      candidateTotalChars,
      totalCharDelta: candidateTotalChars - baselineTotalChars,
      baselineEstTokens,
      candidateEstTokens,
      estTokenDelta: candidateEstTokens - baselineEstTokens,
    },
    systemDiff: computeReadableLineDiff(baseline.systemPrompt, applied.candidate.systemPrompt),
    userDiff: computeReadableLineDiff(baseline.userPrompt, applied.candidate.userPrompt),
    invariants: auditCreativeDraftInvariants(
      baseline,
      applied.candidate,
      applied.combinedReplacementText,
      version
    ),
  };
}

export function buildBrainCreativeDraftComparisonForCase(
  caseId: string,
  opts?: { version?: BrainCreativeDraftVersion; includeC04LensPatch?: boolean }
): BrainCreativeDraftCaseComparison {
  const builtin = L1_BRAIN_EVAL_CASES.find((c) => c.id === caseId);
  if (!builtin) {
    throw new Error(`[brain-creative-draft] Failed to load daily builtin case ${caseId}.`);
  }
  const ctx = resolveSnapshotContext(builtin.snapshot);
  const state = clonePlain(builtin.snapshot.state);
  const wakeReason = builtin.snapshot.options?.wakeReason || "离线评测快照回放";
  const narrativeProfile = sanitizeNarrativeProfile(builtin.snapshot.options?.narrativeProfile);
  const rhythmProfile = sanitizeRhythmProfile(builtin.snapshot.options?.rhythmProfile);
  return buildBrainCreativeDraftComparisonFromInputs({
    id: builtin.id,
    title: `${builtin.id} · ${builtin.title}`,
    genre: builtin.snapshot.genre,
    mode: builtin.mode,
    baseFloor: Math.max(0, Math.round(ctx.lastFloor || 0)),
    ctx,
    state,
    wakeReason,
    options: {
      narrativeProfile,
      rhythmProfile,
    },
    version: opts?.version,
    includeC04LensPatch: opts?.includeC04LensPatch,
  });
}

export function runBuiltinCreativeDraftSuite(
  caseIds: readonly string[] = DEFAULT_CREATIVE_DRAFT_CASE_IDS,
  opts?: { version?: BrainCreativeDraftVersion; includeC04LensPatch?: boolean }
): BrainCreativeDraftCaseComparison[] {
  return caseIds.map((id) => buildBrainCreativeDraftComparisonForCase(id, opts));
}

function formatSigned(n: number): string {
  return n > 0 ? `+${n}` : String(n);
}

export function formatCaseComparisonReport(
  item: BrainCreativeDraftCaseComparison,
  opts?: { includeFullPrompts?: boolean }
): string {
  const patchLines = item.patches.map(
    (p) =>
      `  - ${p.anchorName} [${p.targetChannel}/${p.mode}]: ${p.status} (${p.beforeChars} -> ${p.afterChars} chars, ${formatSigned(p.charDelta)})`
  );
  const invariantLines = item.invariants.checks.map(
    (c) => `  - [${c.passed ? "PASS" : "FAIL"}] ${c.name}: ${c.detail}`
  );

  const sections = [
    `## ${item.title} (${item.mode.toUpperCase()}, F${item.baseFloor} · ${item.version})`,
    `- 题材：${item.genre}`,
    `- 唤醒原因：${item.wakeReason}`,
    `- 生产自动挂载透镜：${item.mountedLenses.length > 0 ? item.mountedLenses.join("、") : "（无）"}`,
    `- Prompt 指纹：baseline=\`${item.baselineSha256}\` -> candidate=\`${item.candidateSha256}\``,
    `- 长度变化：System ${item.metrics.baselineSystemChars} -> ${item.metrics.candidateSystemChars} (${formatSigned(item.metrics.systemCharDelta)} chars)｜User ${item.metrics.baselineUserChars} -> ${item.metrics.candidateUserChars} (${formatSigned(item.metrics.userCharDelta)} chars)｜总计 ${item.metrics.baselineTotalChars} -> ${item.metrics.candidateTotalChars} (${formatSigned(item.metrics.totalCharDelta)} chars，约 ${formatSigned(item.metrics.estTokenDelta)} tok)`,
    `- 锚点替换明细：\n${patchLines.join("\n")}`,
    `- 协议与边界不变量（${item.invariants.allPassed ? "ALL PASS" : "HAS FAIL"}）：\n${invariantLines.join("\n")}`,
    `### System Prompt Diff (${item.systemDiff.changed ? `-${item.systemDiff.removedLines}/+${item.systemDiff.addedLines} lines` : "无改动"})`,
    "```diff",
    item.systemDiff.unifiedText,
    "```",
    `### User Prompt Diff (${item.userDiff.changed ? `-${item.userDiff.removedLines}/+${item.userDiff.addedLines} lines` : "无改动"})`,
    "```diff",
    item.userDiff.unifiedText,
    "```",
  ];

  if (opts?.includeFullPrompts) {
    sections.push(
      `### [FULL] Baseline System Prompt (${item.metrics.baselineSystemChars} chars)\n${item.baseline.systemPrompt}`,
      `### [FULL] Candidate System Prompt (${item.metrics.candidateSystemChars} chars)\n${item.candidate.systemPrompt}`,
      `### [FULL] Baseline User Prompt (${item.metrics.baselineUserChars} chars)\n${item.baseline.userPrompt}`,
      `### [FULL] Candidate User Prompt (${item.metrics.candidateUserChars} chars)\n${item.candidate.userPrompt}`
    );
  }

  return sections.join("\n\n");
}

export function formatSuiteSummaryReport(
  items: BrainCreativeDraftCaseComparison[],
  opts?: { fullCaseIds?: string[] }
): string {
  const fullSet = new Set(opts?.fullCaseIds || []);
  const includeAllFull = fullSet.has("all") || fullSet.has("ALL");
  const version = items[0]?.version ?? "v2";
  const label =
    version === "v1" ? BRAIN_CREATIVE_DRAFT_V1_LABEL : BRAIN_CREATIVE_DRAFT_V2_LABEL;
  const header = [
    `# ${label}`,
    `> 离线纯本地 Prompt 对照工具（零实时模型请求；基于生产 \`buildBrainInitPrompt\` / \`buildBrainTickPrompt\` 隔离副本局部替换）`,
    "",
    "| Case | Version | Mode | Floor | Mounted Lenses | System Delta | User Delta | Total Delta | Invariants |",
    "| --- | --- | --- | --- | --- | --- | --- | --- | --- |",
    ...items.map(
      (it) =>
        `| ${it.caseId} | ${it.version} | ${it.mode} | F${it.baseFloor} | ${it.mountedLenses.join(" + ") || "无"} | ${formatSigned(it.metrics.systemCharDelta)} | ${formatSigned(it.metrics.userCharDelta)} | ${formatSigned(it.metrics.totalCharDelta)} (${formatSigned(it.metrics.estTokenDelta)} tok) | ${it.invariants.allPassed ? "PASS" : "FAIL"} |`
    ),
  ].join("\n");

  const body = items
    .map((it) =>
      formatCaseComparisonReport(it, {
        includeFullPrompts: includeAllFull || fullSet.has(it.caseId),
      })
    )
    .join("\n\n---\n\n");

  return `${header}\n\n${body}\n`;
}

function parseCliArgs(argv: string[]): {
  version: BrainCreativeDraftVersion;
  caseIds: string[];
  fullCaseIds: string[];
  includeC04LensPatch?: boolean;
} {
  let version: BrainCreativeDraftVersion = "v2";
  let caseIds: string[] = [...DEFAULT_CREATIVE_DRAFT_CASE_IDS];
  const fullCaseIds: string[] = [];
  let includeC04LensPatch: boolean | undefined;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--version" && (argv[i + 1] === "v1" || argv[i + 1] === "v2")) {
      version = argv[i + 1] as BrainCreativeDraftVersion;
      i += 1;
    } else if (arg === "--system-only") {
      includeC04LensPatch = false;
    } else if (arg === "--cases" && argv[i + 1]) {
      caseIds = argv[i + 1]
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      i += 1;
    } else if (arg === "--full" && argv[i + 1]) {
      fullCaseIds.push(
        ...argv[i + 1]
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean)
      );
      i += 1;
    }
  }

  return { version, caseIds, fullCaseIds, includeC04LensPatch };
}

const isDirectExecution =
  typeof process !== "undefined" &&
  Array.isArray(process.argv) &&
  Boolean(process.argv[1]) &&
  resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));

if (isDirectExecution) {
  const parsed = parseCliArgs(process.argv.slice(2));
  const results = runBuiltinCreativeDraftSuite(parsed.caseIds, {
    version: parsed.version,
    includeC04LensPatch: parsed.includeC04LensPatch,
  });
  process.stdout.write(formatSuiteSummaryReport(results, { fullCaseIds: parsed.fullCaseIds }));
}
