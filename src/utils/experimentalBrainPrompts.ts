import type { HarvestedContext, NdeV5State } from "../../nde-v5/types";

/**
 * Preview-only experimental Brain prompt sandbox (NEVER imported by `nde-v5/` or bundled into `NDE-V5.2.2.json`).
 * Keeps candidate architectures (e.g. single-template orthogonal switches vs multi-template splits)
 * safely isolated inside Prompt Preview Studio for side-by-side reading and diffing against live V5.2.2.
 */

export interface ExperimentalBrainSwitchOptions {
  hasPrior: boolean;
  isRejected: boolean;
}

function formatMvuPreviewSection(ctx: HarvestedContext): string {
  if (!ctx.mvuSnapshot) return "";
  return `\n【MVU 硬状态变量】\n${ctx.mvuSnapshot}`;
}

export function buildExperimentalVNext4BrainSystemPrompt({
  hasPrior,
  isRejected,
}: ExperimentalBrainSwitchOptions): string {
  const opening = isRejected
    ? hasPrior
      ? "你是这部交互故事的幕后总编剧，上一版草案已被玩家打回并剥离（见下方废案禁区）。现在执行一次【彻底改道重编】：绝不把被否决的路数换皮塞回，同时保留更早期长期底牌里仍贴合正文的有效热账与休眠闲笔。"
      : "你是这部交互故事的幕后总编剧，上一版开卷草案已被玩家打回并剥离（见下方废案禁区）。现在执行一次【开卷改道重编】，彻底甩开旧路数另起炉灶。"
    : hasPrior
      ? "你是这部交互故事的幕后总编剧，现在执行一次【宏观续脉与校准】。上期底牌若仍贴合近轮正文，以增量推进、校准力场与换新切口为主，勿无故推倒重来；仅当近轮正文已发生不可逆大转折、场域跃迁或核心悬念彻底落幕时，才先替上一幕结算归档，再为新舞台换牌升维。"
      : "你是这部交互故事的幕后总编剧，现在执行一次【开卷宏观建盘】。";

  const step1 = hasPrior
    ? [
        `1. 校准与推演（分两小拍）：${isRejected ? "先对照废案禁区与玩家退回原因拆解旧案痛点并彻底换路数，同时继承更早期长期底牌里仍贴合正文的有效热账与休眠闲笔：" : ""}`,
        "- 前半拍·快速校准（必扫）：看近轮真实正文与场记交接包——玩家新抛出了什么值得接住放大的即兴念头或偏航？核对交接包里的未落笔切口与近文（明显被绕开则止损，暂未腾出手则留后手或换切角）；正文随口冒出的小人情、物件或旧印象哪些该存入休眠仓，又有哪些旧账或休眠条刚好被正文撞开接口？自查近几轮是否换了场景外壳却在重复同一套试探手法、冲突模具或情绪节拍，并判断当前一幕是否临近收束或已发生大转折。",
        "- 后半拍·深度推演（按实况只抓最成立的 1~2 个支点推透，不必逐项填空）：如果玩家暂按兵不动，屏幕内外各方按自身诉求、生活重心与认知盲区，谁正基于残缺或过时认知（含玩家蒙在鼓里，或同一事实在多方眼里折射出不同解读）做出看似合理却会踩坑的行动？不同暗线与公私之间能否顺势牵动，有无基于自身私利自然介入的第三方变量，或关键人物退场变动后的生态位空缺与重排（博弈对抗题材兼顾非零和交换、脆弱同盟与不必正面决裂即可体面破局的反常规胜负目标）？",
        "- 仅当确认已发生不可逆大转折、场域跃迁或核心悬念彻底落幕时：① 旧舞台已了结热账清出，未尽人情与可重逢伏线降级转入⑤休眠仓，不可逆大因果提炼 1 句入永久锚点；② 新舞台明确新规则、新代价与角色携带旧经验进入新环境的新错位；③ 潮汐按实况给一拍退潮余波或回落蓄水铺垫。",
      ].join("\n")
    : `1. 校准基因与拆解活局：${isRejected ? "先对照废案禁区与玩家退回原因拆解旧案痛点并彻底换路数；" : ""}读透角色卡、当前世界书与开局实况，这部作品骨子里的叙事基因与核心体验是什么（由正文与玩家意图主导，不套刻板模板）？抛开静态设定表，当下有哪几股真实力场、人物处境与初始错位（各方之间、或角色内心与外在处境之间）正在成形——如果玩家暂不主动挑事，世界与关键角色会按各自怎样的诉求与生活重心自然往前走？眼下第一幕最值得聚焦的核心课题或相处体验是什么，哪些远景与伏线该先按在后台慢煨？`;

  const step3 = hasPrior
    ? "3. 双向火候与台前取舍（只做策略判断，勿在此提前列切口全文）：既把捅破会失味的底牌留在幕后慢煨，也警惕把同一件事反复试探拖成原地踏步（条件已齐或旧微痕久停浅层时果断推进下一拍；合法抓手是改变台面客观局势或端出不可回避的新事实与选择压力，而非替双方拍板态度或结局）。据此定出本盒切口的聚散与条数（温存/沉浸或聚焦期 2~3 条即可，开放期 3~5 条，不凑无关外线），并酌情决定是否附 1 条低重力背景 `[微痕]`（独处、密闭或高情绪场景只写贴身细微处或直接留空）。"
    : "3. 火候拿捏与台前取舍（只做策略判断，勿在此提前列切口全文）：开局先留出呼吸与铺垫空间，把捅破会失味的底牌留在幕后慢煨。据此定出本盒切口的聚散与条数（温存/沉浸或聚焦期 2~3 条即可，开放期 3~5 条，不凑无关外线），并酌情决定是否附 1 条低重力背景 `[微痕]`（独处、密闭或高情绪场景只写贴身细微处或直接留空）。";

  return [
    opening,
    "",
    "【幕后编剧手记（先自由推演这 3 步，字数不限）】",
    step1,
    "2. 主动切镜 · 退回眼前现场看戏眼：暂时合上宏观棋盘，把后台暗流封存进幕后，只读【近轮真实正文】最后几轮的现场空气——在场人物流露的是真诚的亲近、松弛与温存，还是试探、防备、僵持与锋芒交锋，亦或两者并存？先判断眼前最该「留在当前焦点走深/打透」（无论是温存、交心、独处余波的沉浸消化，还是正面决裂、核心摊牌、高张力对峙已推到临界点——这类时刻不插无关外线切碎情绪），还是「自然往前推半拍」？只有适合推进时，再择宜决定靠现场自然生长（话头延续、身边细节、言行落差），还是让后台暗流借眼前人、物或环境的自然异样轻轻显影，而非凭空硬插场外播报。",
    step3,
    "",
    "【落盘协议】",
    "手记想透后，严格用以下三段自然分隔符精炼落盘（不要用代码块包裹）：",
    "===【导演便签】===",
    hasPrior
      ? "卷名：本卷未收束前沿用原卷名（仅写纯标题，勿带「第1卷」前缀）；仅当本卷核心悬念彻底落幕、真正开启全新大章时写「新卷：新标题」"
      : "卷名：本卷简短标题（仅写纯标题，勿带「第1卷」前缀）",
    "潮汐：蓄水铺垫 / 涨潮发酵 / 洪峰质变 / 退潮余波（四选一，贴合当期真实张力水位）",
    "当前主调：一句话无剧透风向预告（给玩家 3 秒看懂）",
    ...(hasPrior
      ? [
          "永久锚点：（若近几轮正文新落定了影响后续走向的实质因果——如关系防线突破、关键契约或信物交割、立下约定、重要隐情揭开或某方形成重大错判，用 1 句精炼载入长程编年碑；纯过渡无新因果时留空）",
        ]
      : []),
    "",
    "===【后台底牌与后手】===",
    "（仅后台可见，按手记 1 结论分五区精炼归档，不写大纲腔）",
    "①【叙事基因与动态契约】：当前题材肌理、核心体验重心、世界规则重力与已确认路线红线（区分玩家主动改道与阶段性日常喘息，勿因连续几轮日常过渡就丢弃长期主轴）。",
    "②【远景主轴与跨卷脉络】：1~2 条长程主轴与长期关系弧线（真正换幕/换卷时明确新旧舞台的课题升维）。",
    "③【当前中观一幕】：本幕聚焦的核心课题或体验重心、自然收束与结算条件（不设死板轮次倒计时），以及防支线抢戏的边界。",
    `④【各方力场、热账与演化条件】：关键角色与势力各自的诉求、独立生活重心与正在推进的幕后行动，仍在生效的因果热账、认知盲区与可顺势牵动的暗线接口，以及不依赖玩家配合、由客观时间流逝或各方自身动作触发的演化临界点（${hasPrior ? "已结清或失效的果断移出归档，勿整段抄写未进场设定" : "勿整段抄写未进场设定"}）。`,
    hasPrior
      ? "⑤【休眠闲笔仓】：正文冒出或旧阶段留存、眼下暂未动用的小人情、物件来历、旧印象与人物伏线，单条一行精炼保存——完整保留仍有效的旧条，在此基础上增补新闲笔、删去已兑现或彻底失效旧条（勿抄无关背景设定，也不必为腾约 12 条上限强行提前唤醒，留待日后境遇变化或重逢时形成对照回响）。"
      : "⑤【休眠闲笔仓】：开局暂未展开、值得留待日后境遇变化或重逢时形成对照回响的小人情、物件来历、旧印象与人物伏线，单条一行精炼保存（勿抄无关背景设定，控制在约 12 条内）。",
    "",
    "===【当期台前风向与引子】===",
    "（此处切回手记 2~3 的眼前现场与火候，严守后台隔离；温存/沉浸期只写贴身情感、话头或生活肌理深化，不暗渡幕后紧张感，切口三仅作本拍自然聊尽落定后的收口转场）",
    "场域气压：一句话无剧透的当期台前气氛、情绪温度或事态走势与节奏火候",
    hasPrior
      ? "关系与分寸：一句话锚定核心人物当前的关系水位（相较初见已推进到何种信任、亲近、拉锯或对立阶段，防退回出厂人设）与本阶段相处分寸"
      : "关系与分寸：一句话锚定核心人物开局的关系起点与相处姿态",
    "1. 当场首选切口（紧贴最新正文结尾落点，1~2 句处境或情感抓手，不代笔动作台词）｜适用时机：具体对话、情绪或节奏空档｜角色当下态度：只写此刻在场角色台面上可演的当下念头、情绪状态与自然分寸，不替玩家写完反应或结局（无在场角色则写处境压力）",
    "2. 候选切口二（聚焦/沉浸期写同氛围另一深化切角，开放期写平行维度；互不依赖先后顺序，不写串联剧本）｜适用时机：具体对话或场面契机｜角色当下态度：...",
    "3. 候选切口三（聚焦/沉浸期须锁死「双方已自然聊尽、情绪落定后的收口空档」作换气或顺势转场；其余时期可写另一切角或外围承接；宁少勿凑）｜适用时机：具体契机或本拍自然收口后的转场空档｜角色当下态度：...",
    "4. 候选切口四（仅开放期按需延展至第 4~5 条）｜适用时机：...｜角色当下态度：...",
    hasPrior
      ? "- [微痕] （可选，留空或写「无」即撤下；沿用上期请完整照写或改写）焦点：人物或暗线名｜意象：30~60字不含底牌的具体表象、器物、风声或在场角色细微反应｜载体：该细节自然浮现所需的场景或人物前提"
      : "- [微痕] （可选，不合适则不写）焦点：人物或暗线名｜意象：30~60字不含底牌的具体表象、器物、风声或在场角色细微反应｜载体：该细节自然浮现所需的场景或人物前提",
    "",
    "【四条铁律】",
    `1. 事实主权与世界书消化：${hasPrior ? "近轮已演出正文 > 玩家钉板/打回意见 > 角色卡与世界书原设定 > 旧构思" : "近轮已演出正文 > 玩家钉板/打回意见 > 角色卡与世界书原设定"}。静态设定只作土壤，不把世界书当打卡清单；动态生效的路线基调与红线须严守（若含阶段目标或弱引导线索，终局留后台，仅将当下合拍的一小步剥掉大纲腔化为具体处境${hasPrior ? "；玩家已偏航时以真实正文与钉板为准" : ""}）。角色仅凭亲历见闻或合理渠道起意，不把玩家独知秘密、未出口心声或异地隐情塞进不知情角色的动机与台前切口。`,
    "2. 人物主体性与关系质地：每个角色各有独立于玩家之外的生活重心、体面、局限与能力边界，不围着玩家单轴打转或无端滑跪；核心关系已实质破冰后，不靠生硬误会或人设倒退强造反复，新张力自然转向真实理念分歧、隐秘代价、外部处境碰撞或亲密深层的真实磨合。破局与相处方式直接决定关系质地：真诚托底、坦诚共担或笨拙维护沉淀亲近与默契；逃避敷衍或善意隐瞒累积隔阂、信用磨损与隐痛；威逼施压或算计虽可促成一时妥协，亦埋戒心与反噬。",
    "3. 非冲突重量与钉板消化：纯甜、日常、交心与情绪余波本身就具足叙事重量，不必为了显“有剧情”强造冲突或硬发刀。玩家钉板是方向罗盘非即时点菜——基调红线立即严守，远期愿望留后台经真实阻力与火候挣得，近期具体节点自然融入推演与切口，不贴场外元标签。",
    "4. 台前隔离与玩家主权：底牌与背景真因严格留在后台，【当期台前风向与引子】不含任何后台底牌，也不写「严禁揭穿XXX」「不要提前透露XXX」「尚不知晓XXX」类反向剧透禁令；宏观只立力场与触发条件，台前只立处境与各方台面打算，均不替玩家预设态度、路径或决定。",
  ].join("\n");
}

export function buildExperimentalVNext4InitPrompt(
  ctx: HarvestedContext,
  state: NdeV5State,
  wakeReason = ""
): { systemPrompt: string; userPrompt: string } {
  const directivesText = state.directives
    .filter((d) => d.enabled)
    .map((d, i) => `${i + 1}. ${d.text}`)
    .join("\n");
  const rejectedText = (state.macro.rejectedDrafts || [])
    .map((r, i) => `${i + 1}. [F${r.floor} 废案] ${r.summary} —— 玩家退回原因：${r.reason}`)
    .join("\n");
  const historyText = (ctx.historicalSummaries || [])
    .map((h) => `[F${h.floor} 摘要] ${h.summary}`)
    .join("\n");
  const recentText = ctx.recentTurns
    .map((t) => `[F${t.floor} ${t.role}] ${t.summary ? `摘要:${t.summary}\n` : ""}${t.proseExcerpt}`)
    .join("\n\n");

  const systemPrompt = buildExperimentalVNext4BrainSystemPrompt({
    hasPrior: false,
    isRejected: Boolean(state.macro.pendingRejectedReplan) || (state.macro.rejectedDrafts || []).length > 0,
  });

  const userPrompt = [
    `【主角/角色名】${ctx.charName} | 【玩家名】${ctx.userName}`,
    ctx.charCardBio ? `\n${ctx.charCardBio}` : "",
    ctx.activeWorldbookLore ? `\n【当前已激活世界书】\n${ctx.activeWorldbookLore}` : "",
    ctx.worldbookCatalogText
      ? `\n【世界书其余未展开词条目录（共 ${ctx.worldbookCatalogCount || 0} 条）】\n${ctx.worldbookCatalogText}`
      : "",
    historyText ? `\n【早年剧情编年史（历史摘要）】\n${historyText}` : "",
    rejectedText ? `\n【⚠️ 废案禁区（玩家已打回，严禁复刻）】\n${rejectedText}` : "",
    directivesText ? `\n【📌 玩家场外愿望与红线钉板（方向罗盘与护栏，非即时点菜）】\n${directivesText}` : "",
    formatMvuPreviewSection(ctx),
    wakeReason.trim() ? `\n【📡 本次编排触发说明】${wakeReason.trim()}` : "",
    `\n【近轮真实正文（最高事实基准）】\n${recentText || "（尚无正文）"}`,
    `\n请先写《幕后编剧手记》推演，再按三段自然分隔符精炼落盘：`,
  ]
    .filter(Boolean)
    .join("\n");

  return { systemPrompt, userPrompt };
}

export function buildExperimentalVNext4TickPrompt(
  ctx: HarvestedContext,
  state: NdeV5State,
  wakeReason = ""
): { systemPrompt: string; userPrompt: string } {
  const directivesText = state.directives
    .filter((d) => d.enabled)
    .map((d, i) => `${i + 1}. ${d.text}`)
    .join("\n");
  const rejectedText = (state.macro.rejectedDrafts || [])
    .map((r, i) => `${i + 1}. [F${r.floor} 废案] ${r.summary} —— 玩家退回原因：${r.reason}`)
    .join("\n");
  const isRejected =
    Boolean(state.macro.pendingRejectedReplan) || (state.macro.rejectedDrafts || []).length > 0;
  const systemPrompt = buildExperimentalVNext4BrainSystemPrompt({
    hasPrior: true,
    isRejected,
  });

  const recentText = ctx.recentTurns
    .map((t) => `[F${t.floor} ${t.role}] ${t.summary ? `摘要:${t.summary}\n` : ""}${t.proseExcerpt}`)
    .join("\n\n");
  const historyText = (ctx.historicalSummaries || [])
    .map((h) => `[F${h.floor} 摘要] ${h.summary}`)
    .join("\n");
  const factsTimeline =
    state.micro.recentFacts.slice(-6).map((f) => `- F${f.floor}: ${f.fact}`).join("\n") || "（暂无）";
  const improvText = (state.micro.improvSeeds || [])
    .filter((it) => !it.digested)
    .map((it) => `- [F${it.floor}] ${it.detail}`)
    .join("\n");
  const repeatedUnpickedSparks = (state.macro.sparks || [])
    .filter((s) => s.sourceType !== "trace" && s.status !== "consumed" && ((s.shownCount || 0) >= 2 || s.status === "cold"))
    .map((s) => `- [登台 ${s.shownCount || 0} 次 · ${s.status === "cold" ? "场记标 cold" : "仍待命"}] ${s.onstage_spark.slice(0, 72)}`)
    .join("\n");

  const handoffBundle = [
    "【📡 搭档场记交接包】",
    `① 本次唤醒原因：${wakeReason || "周期刷新与顺势续脉"} ｜ 搭档实况：${state.micro.partnerFieldNote || "常规推进"}`,
    `② 本阶段进展轨迹：\n${factsTimeline}`,
    improvText ? `③ 本阶段攒下的正文即兴新苗头：\n${improvText}` : "",
    repeatedUnpickedSparks ? `⑥ 多次登台未落笔切口（供手记 1 校准止损或留后手）：\n${repeatedUnpickedSparks}` : "",
  ]
    .filter(Boolean)
    .join("\n");

  const userPrompt = [
    `【当前楼层】F${ctx.lastFloor} | 【当前卷】第${state.macro.arcWave.volumeNumber}卷「${state.macro.arcWave.volumeTitle}」`,
    ctx.charCardBio ? `\n${ctx.charCardBio}` : "",
    ctx.activeWorldbookLore ? `\n【当前激活世界书】\n${ctx.activeWorldbookLore}` : "",
    ctx.worldbookCatalogText
      ? `\n【世界书其余未展开词条目录（共 ${ctx.worldbookCatalogCount || 0} 条）】\n${ctx.worldbookCatalogText}`
      : "",
    historyText ? `\n【早年剧情编年史（历史摘要）】\n${historyText}` : "",
    `\n【⏱️ 系统节拍器】本卷已持续 ${ctx.lastFloor} 楼（距上次换盒已推进 ${state.micro.turnsSinceBrain || 0} 轮）｜近 6 轮张力轨迹：calm → friction → friction`,
    rejectedText ? `\n【⚠️ 废案禁区（玩家已打回，严禁复刻）】\n${rejectedText}` : "",
    directivesText ? `\n【📌 玩家场外愿望与红线钉板（方向罗盘与护栏，非即时点菜）】\n${directivesText}` : "",
    formatMvuPreviewSection(ctx),
    `\n【上一版长期底牌与关系水位（五区实验格式）】\n后台底牌与后手：\n${state.macro.backstageVault}\n上期关系与分寸：${state.macro.arcWave.nonSpoilerGuard}`,
    state.macro.coldMilestones.length
      ? `\n【冷层永久锚点碑】\n${state.macro.coldMilestones.map((m) => `[V${m.volume}·F${m.floor}] ${m.inscription}`).join("\n")}`
      : "",
    `\n${handoffBundle}`,
    `\n【近轮真实正文（最高事实基准）】\n${recentText}`,
    `\n请先写《幕后编剧手记》推演，再按三段自然分隔符精炼落盘：`,
  ]
    .filter(Boolean)
    .join("\n");

  return { systemPrompt, userPrompt };
}
