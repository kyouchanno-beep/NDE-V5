/**
 * Browser-safe Brain playtest prompt candidate definitions & strict anchor transform.
 *
 * Isolation guarantees:
 * - ZERO Node.js built-in imports, ZERO `eval/` imports, ZERO case-library/test imports.
 * - Safe to bundle directly into the standalone SillyTavern browser IIFE alongside unmodified `nde-v5/*`.
 * - Strictly fails loudly if any replacement anchor is missing OR matches more than once.
 */

export type BrainPlaytestVariantId = "v5-timing" | "v5";

export interface BrainPromptPairLike {
  systemPrompt: string;
  userPrompt: string;
}

export interface BrainPlaytestVariantSpec {
  id: BrainPlaytestVariantId;
  versionTag: string;
  scriptId: string;
  scriptName: string;
  shortLabel: string;
  summary: string;
  systemBlock: string;
  userTailReplacement: string;
}

export const BRAIN_SYSTEM_REPLACE_START_ANCHOR =
  "【幕后编剧手记（在落盘前完成真正的创作思考，字数不限）】";

export const BRAIN_SYSTEM_REPLACE_END_ANCHOR = "===【导演便签】===";

export const BRAIN_USER_TAIL_ANCHOR =
  "请先写《幕后编剧手记》推演，再按三段自然分隔符精炼落盘：";

export const BRAIN_PROTOCOL_DELIMITERS = [
  "===【导演便签】===",
  "===【后台底牌与后手】===",
  "===【当期台前风向与引子】===",
] as const;

/**
 * Exact verbatim V5 Stage-1/Stage-2 screenwriting lines (matching `eval/brain-creative-v5.ts`).
 * Split cleanly so the surgical diff between `v5` and `v5-timing` is 100% transparent.
 */
const V5_STAGE1_PACING_LINE =
  "- 明确做「演 / 延 / 转 / 缓 / 跳 / 收」的取舍：哪些场面值得当场细演，哪些机械跑腿与重复寒暄应当直接略过，哪些更适合留到日后发酵；尤其是当一段风波或共同事务已经自然落定时，体面收住、把空间留给当下本身，往往比硬塞新危机、硬挂悬念或强开新债更有分量。";

const V5_STAGE2_DELIVERY_ITEM1_LINE =
  "  1. 眼前这一拍的核心敞开门，以及玩家改道、婉拒或顺势收尾时同样具备独立互动价值的人物应对：把最值得先落桌的具体互动写进首选引子；若草稿中另有不同玩家走向下的独立好应对，按其真实触发语境写成独立切口（写清 `适用时机`），或将其体现的稳定反应倾向精炼落进对应 `角色当下态度`（保持载体可替换，不凑数，也不把单张切口写成僵硬的 if/else 剧本树）。";

/**
 * Build A single surgical replacement (timing-window & replaceable-carrier triage):
 * 1) Stage 1: distinguishes now-or-never windows vs replaceable-carrier character intent vs waiting possibilities.
 * 2) Stage 2: maps those three classes directly to Turn-0 Slot-1 Spark vs `角色当下态度` vs secondary Spark / backstage,
 *    preventing missed live windows while explicitly refusing to stuff future branches & actor moves into Card 1.
 */
const A_TIMING_STAGE1_PACING_LINE =
  "- 明确做「演 / 延 / 转 / 缓 / 跳 / 收」与时机分流：先辨清三层——①「此刻不做就错过的窗口」（如玩家刚递出开口、或离开这一拍前提就消散的时机）：优先当拍接住，别惯性推到事后再谈；即便人物当下确有顾忌、忙务或不愿明答，也要把这份真实回避、停顿或两难立在眼前这一拍；②「可换载体继续成立的意愿」（人物出于自身处境、兴致或默契真心想主动争取、试探、关照或办完的事，不绑死于单一物件或固定桥段）；③「仅候场的可能」（缓一拍仍成立，或前提一变即应爽快作罢）。机械跑腿与重复寒暄直接略过；事务或风波既已落定，体面收住往往胜过硬添风波。";

const A_TIMING_STAGE2_DELIVERY_ITEM1_LINE =
  "  1. 按时机分流落盘，不丢窗口也不撑爆首卡：把「此刻不做就错过的窗口」或眼前最值得先落桌的一步具体互动放进首选引子（首卡只写当下这一拍最核心的局面与人物举动，绝不把所有将来分支和演员动作塞进首卡）；把人物「可换载体的真实意愿」浓缩进对应 `角色当下态度`（写清他此刻真心在意什么、顺接或被婉拒/绕开时会如何自然转手，而不锁死单一动作）；「仅候场的可能」或明确属于不同后续语境的独立应对，另立次顺位切口（写清 `适用时机`）或留入后台，绝不与眼前窗口争首卡，也不凑数。";

function assembleScreenwritingSystemBlock(
  stage1PacingLine: string,
  stage2DeliveryItem1Line: string
): string {
  return [
    "【第一阶段：先直接交付可独立审阅的互动剧情创作草稿（写在 ===【导演便签】=== 之前）】",
    "在触碰任何生产台账、切口语法或分隔符之前，先完全以主创编剧的身份，基于真实故事材料直接写出一份「可独立审阅的互动剧情创作草稿」。这份草稿只供主创审阅与下游转译，绝不会直接发给正文写手。",
    "",
    "1. 体验判断与节奏取舍（合理只是底线，值得经历才是目的）：",
    "- 先看清已演出的故事与玩家此前投入带来的真实期待，再判断此刻最值得占台前篇幅的体验是什么——可以是让玩家亲眼看到自己此前努力带来的实在变化、人情落点或新开局面，可以是在寻常相处里品出人物本色与关系微移，可以是面对一个有意思的难题或意外交汇，也可以是顺手把事办妥、安静享有一段不必再添风波的余韵。",
    stage1PacingLine,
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
    stage2DeliveryItem1Line,
    "  2. 未公开动因、新构思的幕后设定与成立条件、人物主观推测（明标为推测/读法，勿写成客观事实）、玩家离场后的后台演化、以及明确延后到日后的种子：忠实收入 `===【后台底牌与后手】===`，保留具体人名、物件、条件与收束/失效前提，不抽象缩水。",
    "  3. 当第一阶段已判本阶段事件落定、此刻宜体面收住或安静留白：工程交付必须如实同步——已解决或失效的博弈限制按下方台账语法及时退场清理，绝不为了填满卡片盒硬凑新冲突切口；确无需新事件推动时，只留极轻的低压力日常/余波切口，或直接输出 `- 暂无新切口`。",
    "- 四层各司其职，避免跨栏重复强化同一判断：切勿把当前场景里的同一个判断或单一防备同时塞进多层栏位导致下游推力失衡：",
    "  1. 长期客观规则（`世界重力`）：只写跨场成立的公开世界规则、资源或时间成本；纯日常/情感或无额外规则阻力时留空。",
    "  2. 人物稳定特征与跨场关系基线（`关系与分寸` / `[权限与分寸]`）：只锚定跨场成立的稳定脾性、称谓分寸、已确立许可与长期底线；允许同时写出顾忌与主动需求，不用单场临时防备覆盖长期基线。",
    "  3. 当下临时策略与局势条件（`[硬底账]` 与 ④区热账）：只记录此刻仍在生效的筹码、交换口或临时博弈门槛；关联方未直接约束眼前场景时标 `暂隐`，条件失效、已解决或已被绕过时及时退场，纯日常/已平账场景不硬凑。",
    "  4. 眼前可演切口与当下姿态（`当期切口` 与 `角色当下态度`）：紧贴第一阶段草稿里此刻最值得演的具体办法与自然反应，保持载体可替换，不把所有切口与姿态锁死在同一防备动作上；若玩家绕开原载体，让草稿中仍成立的其他互动价值继续自然生效。",
  ].join("\n");
}

export const PLAYTEST_CANDIDATE_VARIANTS: Record<BrainPlaytestVariantId, BrainPlaytestVariantSpec> = {
  "v5-timing": {
    id: "v5-timing",
    versionTag: "5.4.0-brain-a-v5-timing",
    scriptId: "nde_v5_brain_playtest_a_v5_timing",
    scriptName: "NDE 故事生态 (Brain 候选 A · v5-timing)",
    shortLabel: "Build A 实玩候选 v5-timing（V5 核心 + 时机分流与首卡/载体落盘单点替换）",
    summary:
      "在 creative_draft_v5_proto 基线上，仅对第一阶段节奏取舍与第二阶段首卡/载体落盘做单点外科替换：辨清「此刻不做就错过的窗口」「可换载体继续成立的意愿」「仅候场的可能」，并分别对应到首卡、角色当下态度与次顺位切口/后台，不撑爆首卡、不增常驻提问包。",
    systemBlock: assembleScreenwritingSystemBlock(
      A_TIMING_STAGE1_PACING_LINE,
      A_TIMING_STAGE2_DELIVERY_ITEM1_LINE
    ),
    userTailReplacement:
      "请先在分隔符前直接交付一份可独立审阅的互动剧情创作草稿（先判清此刻值得给玩家什么体验、演/缓/跳/收与时机分流，再写出具体可演的场面、人物办法与开放应对，勿写抽象总结或思维链），再从 ===【导演便签】=== 起把草稿中最具价值的互动构想高保真、各司其职地转译为三段工程落盘：",
  },
  v5: {
    id: "v5",
    versionTag: "5.4.0-brain-a-v5-raw",
    scriptId: "nde_v5_brain_playtest_a_v5_raw",
    scriptName: "NDE 故事生态 (Brain 候选 A · v5 原样对照)",
    shortLabel: "creative_draft_v5_proto 原样试玩对照版（零改写直接接入生产入口）",
    summary:
      "将现有隔离原型 creative_draft_v5_proto 逐字原样接入生产 Init / Tick 构造器，作为实玩基线对照或零改动回退候选。",
    systemBlock: assembleScreenwritingSystemBlock(
      V5_STAGE1_PACING_LINE,
      V5_STAGE2_DELIVERY_ITEM1_LINE
    ),
    userTailReplacement:
      "请先在分隔符前直接交付一份可独立审阅的互动剧情创作草稿（先判清此刻值得给玩家什么体验及演/缓/跳/收的取舍，再写出具体可演的场面、人物办法与开放应对，勿写抽象总结或思维链），再从 ===【导演便签】=== 起把草稿中最具价值的互动构想高保真、各司其职地转译为三段工程落盘：",
  },
};

export const DEFAULT_PLAYTEST_VARIANT_ID: BrainPlaytestVariantId = "v5-timing";

export function isValidPlaytestVariantId(value: string): value is BrainPlaytestVariantId {
  return value === "v5-timing" || value === "v5";
}

export function countLiteralOccurrences(haystack: string, needle: string): number {
  if (!needle) return 0;
  let count = 0;
  let pos = 0;
  while (true) {
    const idx = haystack.indexOf(needle, pos);
    if (idx === -1) break;
    count += 1;
    pos = idx + needle.length;
  }
  return count;
}

/**
 * Strictly replaces ONLY the designated Brain screenwriting system block and 1-line user tail.
 *
 * Fail-loudly invariants:
 * - Throws if `BRAIN_SYSTEM_REPLACE_START_ANCHOR` occurs 0 times OR >1 times.
 * - Throws if `BRAIN_SYSTEM_REPLACE_END_ANCHOR` occurs 0 times OR >1 times.
 * - Throws if end anchor does not strictly follow start anchor.
 * - Throws if `BRAIN_USER_TAIL_ANCHOR` occurs 0 times OR >1 times, or is not at the tail of `userPrompt`.
 * - Throws if any production 3-section protocol delimiter is missing after transform.
 */
export function transformBrainPromptPair<T extends BrainPromptPairLike>(
  baseline: T,
  variantId: BrainPlaytestVariantId = DEFAULT_PLAYTEST_VARIANT_ID
): T {
  const spec = PLAYTEST_CANDIDATE_VARIANTS[variantId];
  if (!spec) {
    throw new Error(`[brain-playtest] 未知的候选变体 ID: "${String(variantId)}"`);
  }

  const startCount = countLiteralOccurrences(
    baseline.systemPrompt,
    BRAIN_SYSTEM_REPLACE_START_ANCHOR
  );
  if (startCount !== 1) {
    throw new Error(
      `[brain-playtest:${spec.id}] System Prompt 起始锚点必须恰好命中 1 次，实际命中 ${startCount} 次；拒绝静默回退或错位拼接`
    );
  }

  const endCount = countLiteralOccurrences(
    baseline.systemPrompt,
    BRAIN_SYSTEM_REPLACE_END_ANCHOR
  );
  if (endCount !== 1) {
    throw new Error(
      `[brain-playtest:${spec.id}] System Prompt 结束锚点（${BRAIN_SYSTEM_REPLACE_END_ANCHOR}）必须恰好命中 1 次，实际命中 ${endCount} 次；拒绝静默回退或错位拼接`
    );
  }

  const startIdx = baseline.systemPrompt.indexOf(BRAIN_SYSTEM_REPLACE_START_ANCHOR);
  const endIdx = baseline.systemPrompt.indexOf(BRAIN_SYSTEM_REPLACE_END_ANCHOR);
  if (endIdx <= startIdx) {
    throw new Error(
      `[brain-playtest:${spec.id}] System Prompt 锚点顺序非法（start=${startIdx}, end=${endIdx}）`
    );
  }

  const tailCount = countLiteralOccurrences(baseline.userPrompt, BRAIN_USER_TAIL_ANCHOR);
  if (tailCount !== 1) {
    throw new Error(
      `[brain-playtest:${spec.id}] User Prompt 末尾交接锚点必须恰好命中 1 次，实际命中 ${tailCount} 次；拒绝静默修改故事材料`
    );
  }
  const trimmedUser = baseline.userPrompt.trimEnd();
  if (!trimmedUser.endsWith(BRAIN_USER_TAIL_ANCHOR)) {
    throw new Error(
      `[brain-playtest:${spec.id}] User Prompt 交接锚点未位于末尾，拒绝误改正文或世界书材料`
    );
  }

  const head = baseline.systemPrompt.slice(0, startIdx).trimEnd();
  const formatTail = baseline.systemPrompt.slice(endIdx);
  const nextSystemPrompt = `${head}\n\n${spec.systemBlock}\n\n${formatTail}`;

  const tailIdx = baseline.userPrompt.lastIndexOf(BRAIN_USER_TAIL_ANCHOR);
  const nextUserPrompt =
    baseline.userPrompt.slice(0, tailIdx) +
    spec.userTailReplacement +
    baseline.userPrompt.slice(tailIdx + BRAIN_USER_TAIL_ANCHOR.length);

  for (const delimiter of BRAIN_PROTOCOL_DELIMITERS) {
    if (!nextSystemPrompt.includes(delimiter)) {
      throw new Error(
        `[brain-playtest:${spec.id}] 变换后缺失生产协议分隔符: ${delimiter}`
      );
    }
  }

  return {
    ...baseline,
    systemPrompt: nextSystemPrompt,
    userPrompt: nextUserPrompt,
  };
}
