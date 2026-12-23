/**
 * Browser-safe Brain playtest prompt candidate for Build A ("V5.4 编排轮 · 让一件眼前就好玩的事，长出下一场戏").
 *
 * Isolation & purity guarantees:
 * - ZERO Node.js built-in imports, ZERO `eval/` imports, ZERO case-library/test imports, ZERO imports from
 *   older candidate files (so unused older prompt strings never enter the browser IIFE bundle).
 * - Replaces ONLY the designated Brain screenwriting block (`BRAIN_SYSTEM_REPLACE_START_ANCHOR` ..
 *   `BRAIN_SYSTEM_REPLACE_END_ANCHOR`) and the 1-line `BRAIN_USER_TAIL_ANCHOR`, leaving all 3
 *   production protocol delimiters, format specs, worldbook/prose materials, and Sync untouched.
 * - ZERO case words, ZERO wordlists, ZERO new persisted fields, ZERO new user settings.
 */

export interface BrainPromptPairLike {
  systemPrompt: string;
  userPrompt: string;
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

export const COMPOSITION_VARIANT_ID = "v5-composition" as const;

export interface CompositionBrainCandidateSpec {
  id: typeof COMPOSITION_VARIANT_ID;
  versionTag: string;
  scriptId: string;
  scriptName: string;
  shortLabel: string;
  summary: string;
  systemBlock: string;
  userTailReplacement: string;
}

/**
 * Surgical replacement over `v5-choice` (no extra notebook, no extra checklist, no case words):
 * 1) Stage 1.1: Keeps past-choice action change & calm-daily legitimacy from `v5-choice`, while adding
 *    the missing composition decision: start from why the immediate thing itself is fun/worth doing and
 *    what each person is already busy with, then check whether changing *who is present, who tries/notices
 *    what first, or which half finishes first* lets the SAME activity naturally shift someone's next step
 *    without bolting on an external accident (and pick the simpler direct version when it is better).
 * 2) Stage 1.2: Separates *what survives a scene shift / approach change* (real situation & intention)
 *    from *what must expire cleanly when its premise breaks*, and pairs "who decides which step" with
 *    "which half plays out onstage vs which half a character simply finishes on their own".
 * 3) Stage 2.1 & 2.2: Replaces conclusion-first drift by asking Brain to stage concrete process/order
 *    instead of delivering finished confessions/settlements upfront, explicitly forbidding twisting quiet
 *    intimacy into puzzles or trades, and naming what expires if the player redirects or finishes early.
 * 4) Stage 2 Delivery & 4-Layer Header: Adds the joint-read guard across `场域气压` + `关系与分寸` +
 *    Slot-1 + `角色当下态度` so macro framing outside the card never prematurely seals an outcome that
 *    belongs to the player (preventing F44-style premature wrap-up).
 */
const COMPOSITION_STAGE1_EXPERIENCE_LINE =
  "- 先看清已演出的故事与玩家此刻真正想办或想经历的事，再做构思与编排：先问眼前这件事本身哪里好玩、在场或关联的人各自原本在忙什么，以及能否只靠调换「谁先在场、谁先试出或看见什么、哪半截先做成」，让同一件事既给玩家当下乐趣，又自然改写某人的处境或下一步打算，而不靠另添突发事故撑戏；同时留意有没有人因自身事务或经真实渠道知晓的玩家旧选择，此刻自己换出了有分量的新做法（含直接拒绝、学偏抵触、主动担险、干脆办完或换分寸，非“越熟越顺从”）。若简单直接或安静相处本身更好，就选简单的，绝不为“一事多用”硬挂支线，也绝不为证明因果而补写玩家过去、每轮硬扣旧事或逢事造两难。";

const COMPOSITION_STAGE1_TIMING_AND_HANDOFF_LINE =
  "- 做留演、改道还是收住的时机分流：先辨清三层——①「此刻不做就错过的窗口」（如玩家刚递出开口，或离开这一拍前提就消散的时机）：优先当拍接住，不惯性推到事后；②「换载体或换场后仍成立的真实处境与意愿」（人物出于自身处境、脾性或既有经历真心想办完、争取、试探或拒绝的事，不绑死于单一物件或桥段）；③「仅候场或依附特定前提的可能」（缓一拍仍成立，或前提一变即应爽快作罢）。同时分清「谁有权决定哪一步」与「哪半截该交由人物自己办完」：人物可以自己决定并先迈出甚至办完属于自己的那半截，把可见后果或事后变化带到眼前；但凡写出下一步就会替玩家选掉真正有分量回应的地方，果断停在玩家还来得及插手、回应、改道或袖手旁观之前。机械跑腿与重复寒暄直接略过，事务或风波已落定时体面收住，不硬添危机或续命客套。";

const COMPOSITION_STAGE1_BIDIRECTIONAL_LINE =
  "- 双向激发，排过程而非先给结论：既可从近轮正文与人物处境顺推，也鼓励先确立此刻或中长程想带给玩家的体验用意，再反推能让它真实成立的人物动机、现实条件与出场/看见顺序——少把“直接说破、提前和解或顺手了结的结论”端上桌，多把有意思的转变落成做事过程里亲眼看见、亲手试出、留出未完半截的具体编排；把人物逻辑与现实限制既作校验、也作寻找更妙做法的素材，走不通就换路径或果断舍弃。所有体验用意只作创作理由，绝不替玩家规定感受、立场或必走走向，也不把安静谈心或寻常相处扭成解谜或交易。";

const COMPOSITION_STAGE1_CONCRETE_DRAFT_LINE =
  "- 交具体创作，不预排完整演出也不交抽象报告：直接写清眼前局面里谁先动手、谁看见了什么、人物自己采取了什么具体做法与公开变化，以及玩家若顺接、换办法、提前办成、拒绝或就此收尾时，哪段编排应当作废、人物还能凭自身处境如何自然承接（凡顾虑与婉拒均按真实意思对待，不曲解为待突破阻力）；不逐条写死对白脚本、不硬塞多条未来分支、不强制停在问句。篇幅随题材自然决定，不设配额，不交总结或思维链；允许旁人与日常物件只留生活质感，不必万物皆伏笔。";

const COMPOSITION_STAGE2_DELIVERY_ITEM1_LINE =
  "  1. 按时机分流与“公开增量”落盘，不复述现场、不撑爆首卡，更不在卡片之外把结果写死：后台可多想几步，但首选引子必须给正文一件它单靠眼前上下文不易自己补齐、且足以改变人物做法的公开过程或可见变化（已采取的具体动作、新露出的现实条件或当下窗口），绝不只复述现状或照抄“仍在等待玩家决定”，也不在首卡里塞多条未来分支、逐条规定回应或强制停在问句；把人物「换载体或换场后仍成立的真实意愿」浓缩进对应 `角色当下态度`（写清此刻真正在意什么，以及玩家顺接、换办法、婉拒或改道时如何自然转手或体面收手，依附旧载体的安排爽快失效）；落盘前把 `场域气压`、`关系与分寸`、首卡与 `角色当下态度` 合起来通读一遍，确认卡片之外没有提前把局面写成“已了结、已说服或已定局”，守住最值得玩家亲自决定的那一步，同时允许人物把自己的事自然办完；「仅候场的可能」或不同语境的独立应对另立次顺位切口（写清 `适用时机`）或留入后台，绝不与眼前窗口争首卡。";

const COMPOSITION_STAGE2_DELIVERY_ITEM2_LINE =
  "  2. 严格区分私下动因、在场知情、NPC 主观推测与已确认事实：未公开动因、幕后设定与成立条件、人物推测（明标为推测/读法，勿写成客观事实）、玩家离场后的后台演化及延后种子，忠实收入 `===【后台底牌与后手】===` 五区，保留具体人名、物件、知情渠道与失效前提，不抽象缩水，也不把私下想法或未证实推测偷渡进台前。";

const COMPOSITION_STAGE2_DELIVERY_ITEM3_LINE =
  "  3. 当第一阶段已判本阶段事件落定、宜体面收住，或眼前上下文已具备全部公开条件、确无值得额外补充的材料时：工程交付必须如实同步——已解决或失效的博弈限制按下方台账语法及时退场清理，绝不为了填满卡片盒硬凑复述型或冲突型切口；只留极轻的低压力日常/余波切口，或直接输出 `- 暂无新切口`，保留正文原有自然运行空间。";

function assembleCompositionSystemBlock(): string {
  return [
    "【第一阶段：先直接交付可独立审阅的互动剧情创作草稿（写在 ===【导演便签】=== 之前）】",
    "在触碰任何生产台账、切口语法或分隔符之前，先完全以主创编剧的身份，基于真实故事材料直接写出一份「可独立审阅的互动剧情创作草稿」。这份草稿只供主创审阅与下游转译，绝不会直接发给正文写手。",
    "",
    "1. 体验判断与节奏取舍（合理只是底线，值得经历才是目的）：",
    COMPOSITION_STAGE1_EXPERIENCE_LINE,
    COMPOSITION_STAGE1_TIMING_AND_HANDOFF_LINE,
    "- 面对无外部冲突的日常或风波之后的平静阶段，分辨「鲜活的日常相处」（此刻本身就有生活质感、人物趣味或细微流动）与「礼貌原地打转」（双方姿态反复停在原地、既不松动也无当下乐趣）：前者值得从容守护而不加戏，后者要么借人物自己正在过的生活与真实念头自然破冰，要么爽快收场换气，绝不把日常任务化，也不靠空降麻烦证明世界在运转。",
    "- 玩家不必兼任编剧：即便玩家近轮只作了简短、寻常或随性的回应、没有主动抛出新点子，角色与世界也应自然拿出值得接招的实在变化、人物自身的主动小举动或低压力敞开门，不干等玩家替剧情找事做；同时一旦玩家显露出想停、想静、婉拒或改道之意，顺势承接，绝不强留。",
    "",
    "2. 把体验用意落成具体可演、允许玩家自由改写的互动：",
    COMPOSITION_STAGE1_BIDIRECTIONAL_LINE,
    COMPOSITION_STAGE1_CONCRETE_DRAFT_LINE,
    "",
    "3. 严守事实、原创历史与知情边界（敢原创兼容过往与幕后真相，严守既成事实与获知渠道）：",
    "- 清楚分界以下层面：① 已确认的既有事实与玩家授权边界（正文与台账已坐实的过往不可篡改，绝不擅自补写未经授权的玩家过往、动因或选择，也不把部分透露当全盘知情）；② 尚未确定、与已知事实兼容的世界与 NPC 过去（允许主动构思有价值的世界历史补全、人物身世、隐藏关联、悬疑真相、未揭示的旧因与新发现，但禁止为硬保剧情安排而任意倒填历史，也绝不可把新构思冒充成前文已经出现或已经证实的依据）；③ 新构思的幕后真相、成立条件与揭示边界（新构思可在幕后形成有依据的原创设定并保持后续一致，但必须严格区分「尚未揭示的幕后设定」与「已在正文正式揭示、经真实渠道被相关角色知晓的事实」——角色只按真实渠道获知的信息行事，未证实的猜想保持推测性质，不把后台全知偷渡给不知情人物）；④ 条件性未来与未采用构想（尚未落定的走向与落选念头均属条件设想，区分「玩家暂离现场」与「前提已改变或消失」，前提一变旧安排爽快调整或作废）。",
    "- 若下方挂载了 `<conditional_director_lenses>` 或 `<active_narrative_modules>`，贴合盘面则自然化入，不合或前提不成立则按实情略过。本阶段仅用自然段落或普通小标题组织，勿出现 `===【...】===` 或独立成行的 `【导演便签】`、`【后台底牌】`、`【台前引子】` 等分段标题。",
    "",
    "【第二阶段：高保真、各司其职的工程交付（从 ===【导演便签】=== 开始）】",
    "第一阶段草稿写定后，立刻从 `===【导演便签】===` 开始，将草稿中真正成立的创作成果忠实转译为下方三段标准生产格式（勿用代码块包裹，第三段结束后勿附额外文字）：",
    "- 守住草稿里最有价值的创作内核，避免转译缩水：绝不把第一阶段草稿整段照搬进台前，但也绝不可在压缩落盘时，把草稿里最见人物光彩的具体办法、情感落点或玩家婉拒/绕开时的亮眼应对压成空泛套话或无声丢弃。落盘前核清三类内容的准确去处：",
    COMPOSITION_STAGE2_DELIVERY_ITEM1_LINE,
    COMPOSITION_STAGE2_DELIVERY_ITEM2_LINE,
    COMPOSITION_STAGE2_DELIVERY_ITEM3_LINE,
    "- 四层各司其职，避免跨栏重复强化同一判断，更勿在宏观栏位提前写死本该留给玩家的结果：",
    "  1. 长期客观规则（`世界重力`）：只写跨场成立的公开世界规则、资源或时间成本；纯日常/情感或无额外规则阻力时留空。",
    "  2. 人物稳定特征与跨场关系基线（`关系与分寸` / `[权限与分寸]`）：只锚定跨场成立的稳定脾性、称谓分寸、已确立许可与长期底线；允许同时写出顾忌与主动需求，不用单场临时防备覆盖长期基线。",
    "  3. 当下临时策略与局势条件（`[硬底账]` 与 ④区热账）：只记录此刻仍在生效的筹码、交换口或临时博弈门槛；关联方未直接约束眼前场景时标 `暂隐`，条件失效、已解决或已被绕过时及时退场，纯日常/已平账场景不硬凑。",
    "  4. 眼前可演切口与当下姿态（`当期切口` 与 `角色当下态度`）：紧贴第一阶段草稿里此刻最值得演的具体办法与自然反应，保持载体可替换，不把所有切口与姿态锁死在同一防备动作上；若玩家绕开原载体，让草稿中仍成立的其他互动价值继续自然生效。",
  ].join("\n");
}

export const COMPOSITION_CANDIDATE_SPEC: CompositionBrainCandidateSpec = {
  id: COMPOSITION_VARIANT_ID,
  versionTag: "5.4.0-composition-a-v5",
  scriptId: "nde_v5_composition_playtest_a_v5",
  scriptName: "NDE 故事生态 (发现与编排候选 A · v5-composition + live_scene)",
  shortLabel: "Build A 发现与编排实玩候选（在 d2c2784 + v5-choice + live_scene 基线上单点替换 Brain 创作段）",
  summary:
    "与本轮对照（`scripts/choice-playtest/build-choice-playtest.mjs --mode=candidate`，即 v5-choice + live_scene）共享完全同一套 Sync(live_scene)、漏斗与 @D0 防火墙，仅外科替换 Brain 创作段与 1 行 User 尾句：先从眼前这件事本身的乐趣与出场/看见顺序排过程（不先亮结论、不靠另添事故），区分换场仍成立的处境与应作废的旧载体，并合读气压/基线/首卡防卡片外提前写死结果。",
  systemBlock: assembleCompositionSystemBlock(),
  userTailReplacement:
    "请先在分隔符前直接交付一份可独立审阅的互动剧情创作草稿（先看清眼前事本身的趣味与出场/看见顺序，判清谁自己换了做法、哪半截该交由人物办完、哪一步须留给玩家决定，或此刻宜静宜收，勿先亮结论或预排脚本），再从 ===【导演便签】=== 起把公开增量与后台底牌各司其职落盘，且勿在气压与基线里提前写死结果：",
};

/**
 * Strictly replaces ONLY the designated Brain screenwriting block and 1-line user tail.
 * Fails loudly on 0 matches, >1 matches, wrong anchor order, non-tail user anchor, or missing delimiters.
 */
export function transformBrainPromptPairForComposition<T extends BrainPromptPairLike>(
  baseline: T,
  variantId: string = COMPOSITION_VARIANT_ID
): T {
  if (variantId !== COMPOSITION_VARIANT_ID) {
    throw new Error(
      `[composition-playtest] 未知的 Brain 候选变体 ID: "${String(variantId)}"（仅支持 "${COMPOSITION_VARIANT_ID}"）`
    );
  }

  const startCount = countLiteralOccurrences(
    baseline.systemPrompt,
    BRAIN_SYSTEM_REPLACE_START_ANCHOR
  );
  if (startCount !== 1) {
    throw new Error(
      `[composition-playtest:${COMPOSITION_VARIANT_ID}] System Prompt 起始锚点必须恰好命中 1 次，实际命中 ${startCount} 次；拒绝静默回退或错位拼接`
    );
  }

  const endCount = countLiteralOccurrences(
    baseline.systemPrompt,
    BRAIN_SYSTEM_REPLACE_END_ANCHOR
  );
  if (endCount !== 1) {
    throw new Error(
      `[composition-playtest:${COMPOSITION_VARIANT_ID}] System Prompt 结束锚点（${BRAIN_SYSTEM_REPLACE_END_ANCHOR}）必须恰好命中 1 次，实际命中 ${endCount} 次；拒绝静默回退或错位拼接`
    );
  }

  const startIdx = baseline.systemPrompt.indexOf(BRAIN_SYSTEM_REPLACE_START_ANCHOR);
  const endIdx = baseline.systemPrompt.indexOf(BRAIN_SYSTEM_REPLACE_END_ANCHOR);
  if (endIdx <= startIdx) {
    throw new Error(
      `[composition-playtest:${COMPOSITION_VARIANT_ID}] System Prompt 锚点顺序非法（start=${startIdx}, end=${endIdx}）`
    );
  }

  const tailCount = countLiteralOccurrences(baseline.userPrompt, BRAIN_USER_TAIL_ANCHOR);
  if (tailCount !== 1) {
    throw new Error(
      `[composition-playtest:${COMPOSITION_VARIANT_ID}] User Prompt 末尾交接锚点必须恰好命中 1 次，实际命中 ${tailCount} 次；拒绝静默修改故事材料`
    );
  }
  const trimmedUser = baseline.userPrompt.trimEnd();
  if (!trimmedUser.endsWith(BRAIN_USER_TAIL_ANCHOR)) {
    throw new Error(
      `[composition-playtest:${COMPOSITION_VARIANT_ID}] User Prompt 交接锚点未位于末尾，拒绝误改正文或世界书材料`
    );
  }

  const head = baseline.systemPrompt.slice(0, startIdx).trimEnd();
  const formatTail = baseline.systemPrompt.slice(endIdx);
  const nextSystemPrompt = `${head}\n\n${COMPOSITION_CANDIDATE_SPEC.systemBlock}\n\n${formatTail}`;

  const tailIdx = baseline.userPrompt.lastIndexOf(BRAIN_USER_TAIL_ANCHOR);
  const nextUserPrompt =
    baseline.userPrompt.slice(0, tailIdx) +
    COMPOSITION_CANDIDATE_SPEC.userTailReplacement +
    baseline.userPrompt.slice(tailIdx + BRAIN_USER_TAIL_ANCHOR.length);

  for (const delimiter of BRAIN_PROTOCOL_DELIMITERS) {
    if (!nextSystemPrompt.includes(delimiter)) {
      throw new Error(
        `[composition-playtest:${COMPOSITION_VARIANT_ID}] 变换后缺失生产协议分隔符: ${delimiter}`
      );
    }
  }

  return {
    ...baseline,
    systemPrompt: nextSystemPrompt,
    userPrompt: nextUserPrompt,
  };
}

// Named alias matching `rewriteProductionPromptsSource` wrapper contract
export const transformBrainPromptPair = transformBrainPromptPairForComposition;
