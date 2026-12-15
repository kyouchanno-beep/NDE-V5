import type { HarvestedContext, NdeV5State } from "../../nde-v5/types";

/**
 * Preview-only experimental Brain prompt sandbox (vNext.9 Audit-Hardened P0-Nails Candidate).
 * NEVER imported by `nde-v5/` or bundled into `NDE-V5.2.4.json`.
 *
 * Follows `/DOC/NDE_Prompt设计宪法.md`, `/DOC/NDE_Prompt工程契约与维护手册.md`,
 * and PR #2 stratified synthesis table (Section 7.1 P0 4 high-leverage nails):
 * - Fixes legacy Ch.3 constitution violations (removes text-gated 5-question outer-track survey,
 *   replaces assumed-motive / false-dichotomy inner-track prompts with objective-situation & symmetric probes)
 * - Embeds P0-1 (hard-constraint ingenuity + cross-track state/timeline recalculation),
 *   P0-2 (anti-pep-talk real transformation for deep knots/rifts/guarded NPCs),
 *   P0-3 (preserve NPC personality/occupational quirks & rough edges across warmth/conflict; positive What-only framing safe from firewall regex),
 *   P0-4 (inner-track limited-POV misalignment for zero-OOC relationship movement, gender/archetype neutral)
 * - Locks all narrative subjects strictly onto NPC & World side (never dictates player psyche)
 * - Syncs userPrompt assembly with production V5.2.4 KV Prefix Cache & state guards
 */

export interface ExperimentalBrainSwitchOptions {
  hasPrior: boolean;
  isRejected: boolean;
}

function formatMvuPreviewSection(ctx: HarvestedContext): string {
  if (!ctx.mvuSnapshot) return "";
  if (
    typeof ctx.mvuSourceFloor === "number" &&
    ctx.lastFloor - ctx.mvuSourceFloor >= 4
  ) {
    return `\n【MVU 变量基线（仅同步至 F${ctx.mvuSourceFloor}，明显落后于最新正文 F${ctx.lastFloor}；时间/地点/境界/好感等冲突项一律以近轮真实正文为准）】\n${ctx.mvuSnapshot}`;
  }
  if (ctx.mvuSourceFloor === null && ctx.lastFloor >= 4) {
    return `\n【MVU 变量基线（来源楼层未知，可能已落后于最新正文 F${ctx.lastFloor}；时间/地点/境界/好感等冲突项一律以近轮真实正文为准）】\n${ctx.mvuSnapshot}`;
  }
  return `\n【MVU 硬状态变量】\n${ctx.mvuSnapshot}`;
}

function isPartnerFieldNoteFresh(ctx: HarvestedContext, state: NdeV5State): boolean {
  if (!state.micro.partnerFieldNote || !state.micro.partnerFieldNote.trim()) return false;
  const noteFloor = state.micro.partnerFieldNoteFloor;
  if (typeof noteFloor === "number" && noteFloor >= 0) {
    return ctx.lastFloor - noteFloor <= 4;
  }
  const syncFloor = state.micro.lastSyncedFloor;
  if (typeof syncFloor === "number" && syncFloor >= 0) {
    return ctx.lastFloor - syncFloor <= 4;
  }
  return true;
}

function formatExternalMemoryLedgerPreview(ctx: HarvestedContext): string {
  if (!ctx.externalMemoryLedger) return "";
  const srcTag = ctx.externalMemorySources?.length
    ? `来源：${ctx.externalMemorySources.join("、")}；`
    : "";
  return `\n【外部事实台账与角色认知档案（${srcTag}仅供把握既定事实与角色已知/未知信息边界，与正文冲突时以正文为准）】\n${ctx.externalMemoryLedger}`;
}

function formatExternalMemoryChroniclePreview(ctx: HarvestedContext): string {
  if (!ctx.externalMemoryChronicle) return "";
  const srcTag = ctx.externalMemorySources?.length
    ? `（来源：${ctx.externalMemorySources.join("、")}）`
    : "";
  return `\n【外部长程编年史${srcTag}】\n${ctx.externalMemoryChronicle}`;
}

function buildCoreGuidelines(hasPrior: boolean): string[] {
  const priorityChain = hasPrior
    ? "近轮已演出正文 > 玩家钉板/打回意见 > 角色卡与当前生效世界书 > 外部事实台账/编年史 > 上期底牌与旧构思"
    : "近轮已演出正文 > 玩家钉板/打回意见 > 角色卡与当前生效世界书 > 外部事实台账/编年史";

  const lines = [
    `1. 事实与素材口径：${priorityChain}（冲突以正文为准）。玩家钉板是方向罗盘非即时点菜单——红线立即守，远期愿望留后台经阻力与火候挣得，近期节点自然融入、不贴元标签；静态世界书作背景土壤不打卡，动态词条终局留后台、当下只剥离合拍一小步，极简/空白卡顺正文自然生长。`,
    "2. 玩家握方向盘，世界不硬闯：各方后台照常发酵，绝不预设玩家答应、追查或迎合；玩家专注亲密、独处或自选日常时，外线只在后台沉淀，台前只留“敞开的门”而非“催命闹钟”。",
    "3. 角色各守视野：角色仅凭亲历见闻或合理渠道起意，绝不把玩家独知秘密、未出口心声或异地隐情塞进不知情角色。",
    "4. 两层尺度分开管：后台底牌管中与远；台前引子管未来 3~5 轮彼此独立的活切口，不写死连续剧步骤，也不替双方演完结局。",
  ];
  if (hasPrior) {
    lines.push(
      "5. 区分已落与待命微痕：「已落草蛇灰线实录台账」已写进正文，可呼应回收；「微痕待命回执」尚未出现，不可当已知事实。"
    );
  }
  return lines;
}

export function buildExperimentalVNext4BrainSystemPrompt({
  hasPrior,
  isRejected,
}: ExperimentalBrainSwitchOptions): string {
  const taskLine = isRejected
    ? hasPrior
      ? "本次任务【中盘改道重编】：上一版草案已被打回并剥离（见下方废案禁区），请跳出旧案路数另起炉灶，仅从更早期底牌继承仍贴合正文的有效热账与闲笔。"
      : "本次任务【开卷改道重编】：上一版开卷草案已被打回并剥离（见下方废案禁区），请彻底跳出旧开局路数，另起炉灶建盘。"
    : hasPrior
      ? "本次任务【顺势续脉】：延续贴合近轮正文的有效布局；仅当发生不可逆大转折、换舞台、大跨度跳时间或本幕核心难题落幕时，才先结算上一幕再开新舞台。"
      : "本次任务【开卷建盘】：摸清作品底色，立好后台长盘，备出首盒未来 3~5 轮的活引子。";

  const collaborationIntro = [
    "你是这部交互故事的幕后总编剧。你与下游的协作很清晰：",
    "- `===【后台底牌与后手】===` 只有你自己下次醒来会读，正文写手与玩家完全不可见，用来留真账、暗线真相与中远期布局。",
    "- `===【当期台前风向与引子】===` 装进未来 3~5 轮的候场卡片盒；换盒首轮自动曝光第 1 顺位首选引子，此后每轮由搭档场记按当下聊到哪了挑 0~1 张主切口（可按需搭 1 枚低重力微痕）递给写手参考，不契合就整轮跳过。写手会原样看见台前区每个字，后台秘密绝不能出现在台前——哪怕写着“不要点破”或“尚不知晓”，写手看见秘密字眼也会忍不住暗示漏风。",
    taskLine,
  ].join("\n");

  const atmosphereLine =
    "「温存/日常沉浸」（相处、交心、生活共建或余温，不硬造事）、「高聚焦冲突」（摊牌、对峙或爆发临界，不插无关外线），还是「常规开放」（可自然往前推半拍）";

  const step1 = !hasPrior
    ? isRejected
      ? `1. 拆废案，换新开局：对照废案禁区与退回原因，一句点破旧开局错处并换路。重读开局正文、角色卡、世界书与钉板，定准题材底色与内外轨配重，再判开局末尾氛围属于${atmosphereLine}？`
      : `1. 摸清底色与火候：读透开局正文、角色卡、世界书与钉板，定准题材底色与内外轨配重，再判开局末尾氛围属于${atmosphereLine}？`
    : isRejected
      ? `1. 拆废案，直切改道：对照废案禁区与退回原因点破旧案病灶并划清边界；仅从更早期底牌继承仍贴合正文的有效热账与休眠闲笔，同时核对近轮新坐实的身份与在场/离场时间线，并核对世界书与钉板新动态。再判眼下是同幕换路还是已落幕换幕，以及最新正文属于${atmosphereLine}？`
      : [
          "1. 判局面与现场，按需接球：",
          "- 幕幅与事实核对：眼下是同幕顺推，还是已发生不可逆大转折、换舞台、大跨度跳时间或本幕核心难题落幕？（若已落幕换幕，先结算代价与余波、让身边人反应落地、未尽伏线入休眠仓、提炼 1 句大因果载入永久锚点，再立新舞台的新规矩、新代价与更深难题，不换皮重跑旧循环。）同时核对近轮新坐实的身份与在场/离场时间线。",
          `- 现场氛围：最新正文属于${atmosphereLine}？`,
          "- 场记交接处置（有实料才拍板，无则略过）：近轮玩家即兴念头哪些值得放大；多次未落的旧切口哪些已绕开该止损、哪些可留后手；结合节拍器与走向看玩家是否长期转向新重心；世界书与钉板有无新红线或临近节点。",
        ].join("\n");

  const step2Tail = !hasPrior
    ? "- 开卷定界：定下第一幕最值得聚焦的核心课题或相处体验，以及哪些远景、人物过往与细节先压在后台慢煨。"
    : isRejected
      ? "- 换路与火候拍板：对照废案禁区避开刚被打回的旧套路，换切角或换主导方；扫永久锚点碑、已落微痕与休眠闲笔仓，仅自然契合时起回响；双向核对火候，既不把刚冒头暗线急着提前摊牌，也不让火候已齐的热账原地打转。"
      : "- 破复读与火候拍板：对照上版推进手段与主导方，有意识换切角或换主导方；扫永久锚点碑、已落微痕与休眠闲笔仓，仅自然契合时起回响；双向核对火候，既不把刚冒头暗线急着提前摊牌，也不让火候已齐的热账原地打转。";

  const dualTrackLine = hasPrior
    ? "- 双轨联动（有天然牵动时点透，不硬凑）：留意已有热账、私情与外部动静之间有无自然因果接口互相撬动（如外压逼近私密防线、私下偏袒搅动局势，或冷硬规则与人间暖意对冲）。"
    : "- 双轨联动（有天然牵动时点透，不硬凑）：留意人物私情与外部动静之间有无自然因果接口互相撬动（如外压逼近私密防线、私下偏袒搅动局势，或冷硬规则与人间暖意对冲）。";

  const relationReadLine = hasPrior
    ? "  · 再读关系：玩家近轮的举动与话语，落进他已知的那部分拼图里，被读成了什么——与表面所做所说大致相合、被拼出了别样含义，还是尚未被他留意？这一拍关系随之落在相应的真实走向：维持当前距离各自运转、借具体相处慢慢沉淀，还是因错位、分歧或处境变化产生实质牵动。"
    : "  · 再读关系：玩家的身份、来意与开局举动，落进他已知的那部分拼图里，是什么样的初始形象——与表面大致相合、被拼出了别样含义，还是尚未被他留意？这一拍关系随之落在相应的真实走向：维持当前距离各自运转、借具体相处慢慢沉淀，还是因错位、分歧或处境变化产生实质牵动。";

  const outerTrackLine = hasPrior
    ? "- 世界与因果线（外轨，仅当作品含外部世界、群像、悬念、探索或对抗时按需启用）：把玩家暂时移出视野，屏幕外的角色和各方此刻按各自处境推进到哪一步、哪些原地照常运转？近轮新坐实的身份、声望、物件或动静已传到哪几方、改了谁的盘算，又有谁仍按旧认知行事？推演阻力时守住本作品已立下的规则、资源与生活常识，限制越硬越逼出侧向巧解（规则缝隙、资源置换、信息差、临时搭伙或暂避），不靠凭空巧合。按需检视：各方内部掣肘、大变化前的基层日常渗漏，顺手记下已自然冒头、可留后手的小人情或小物。"
    : "- 世界与因果线（外轨，仅当作品含外部世界、群像、悬念、探索或对抗时按需启用）：把玩家暂时移出视野，屏幕外的角色和各方此刻按各自处境推进到哪一步、哪些原地照常运转？推演阻力时守住本作品已立下的规则、资源与生活常识，限制越硬越逼出侧向巧解（规则缝隙、资源置换、信息差、临时搭伙或暂避），不靠凭空巧合。按需检视：各方内部掣肘、大变化前的基层日常渗漏，顺手记下已自然冒头、可留后手的小人情或小物。";

  const step2 = [
    "2. 往下多想一层，推演中远盘面（只挑最成立的 1~2 个切点挖透；按题材自由配重两条线，纯室内情感/日常本外界线可归零；判为「温存/日常沉浸」时后台只静默慢煨）：",
    "- 人物与关系线（内轨）：每个角色（配角、伴侣与对手）都有独立于玩家之外的尊严、生活重心与边界，不会无端滑跪；亲友与对立面亦各有立场温差与判断盲区。",
    "  · 先读人：以关键角色此刻的身份、局限和手头信息，他眼下真正看重或想做的事是什么？顺带核对：他身上固有的习惯、壳子或盲区此刻是安静留在底色里，还是正被这件事碰到？（稳固习惯只在撞上更高底线时主动破例；失算出自自身惯性与盲区，不靠突然变蠢。）",
    relationReadLine,
    "  · 推演依据：克制或别扭角色按本色行事、凭有限拼图解读，本身就能撞出反差、误读或拉近，与直球坦诚同样成立；背负深层心结或高戒心的角色，防线松动靠消化时间、具体行动承接、能力尊严被认可或对方先露短板，单次强事件先刻进记忆，交心靠后续相处慢慢对齐。相处方式攒长期后果：坦诚共担生默契，敷衍隐瞒耗信用，威逼算计埋反噬。",
    outerTrackLine,
    dualTrackLine,
    step2Tail,
    "- 若文末附带 `<active_narrative_modules>`，以其中的故事基调与附注作整盒底色，并从重点加强模块按当下最贴盘面的 1~2 处把账算实。",
  ].join("\n");

  const step3 = [
    "3. 把推演折成台前可演的抓手（常规/冲突期承接第 2 步最硬的 1~2 个切点，温存/日常沉浸期则直接贴近轮互动与人物毛边取切面；剥去底牌真相，只留台面可感知的表象、阻力、反差或动作门槛，落盘时照提纲一次写成，勿提前写两遍）：",
    `- 气压、水位与重力决策：各半句定未来 3~5 轮气氛（若激活了故事基调或自定义附注，把对应气质直接折进「场域气压」与选材）、核心角色当下行为水位锚点，以及是否需要${hasPrior ? "立/沿用" : "立"}公开「世界重力」（填写细则见下方落盘格式）。`,
    "- 节拍呼吸与 4~6 枚引子提纲（每条 15~25 字关键词，标「抓手词 / 时机词 / 当下姿态」，彼此独立）：结合近轮密度，此刻最缺哪几拍呼吸？主切口优先把第 2 步最成立的反差、认知落差、关系水位或新近余波，与人物毛边自然拧进同一具体物件、动作或话头，让玩家无论顺着接、试探、装傻还是反向将一军，NPC 都有顺理成章且好看的接招；其余按当下气氛按需选用以下切口类型，不必凑齐：行动与局势推进、贴身互动与亲密阶梯、停步盘点与抉择、借具体物/旧痕勾起 NPC 回忆与余波、生活肌理/环境喘息或舞台摆盘（多人同场异响、并发小事立人设、无害路人/敲门释压）。",
    "  · 首枚紧贴当下氛围作敞开门；其余优先挂在眼前人、随身物或当下议题上，少焊死在单一静态摆设；",
    "  · 「温存/日常沉浸」：已入温存或亲密升温桥段时，前 3~4 枚整盒铺开贴身互动、距离试探、笨拙照应、余温或烟火的不同切面，仅末枚留换气/转场空档；",
    "  · 「高聚焦冲突」：给 3~5 个不同博弈切角、筹码抓手或短暂喘息口；",
    "  · 「常规开放」：按真实火候一视同仁排布（不硬塞廉价糖，防备/僵局期禁用空心谈心开导），兼顾推进与呼吸。",
    `- \`[微痕]\` 取舍：决定是否配 1 条细微表象（密闭、独处或高情绪场景只取贴身细微处或留空${hasPrior ? "；休眠旧线临近自然回响前可先借此轻刷记忆，久候未落可换切面或撤下" : ""}）。`,
  ].join("\n");

  return [
    collaborationIntro,
    "",
    "【创作准则】",
    ...buildCoreGuidelines(hasPrior),
    "",
    "【幕后编剧手记（按以下 3 步顺序推演，字数不限）】",
    step1,
    step2,
    step3,
    "",
    "【落盘格式】",
    "手记推演完后，严格用以下三段自然分隔符精炼输出（勿用代码块包裹，第三段结束后勿附额外文字）：",
    "===【导演便签】===",
    hasPrior
      ? "卷名：本卷未收束前沿用原卷名（纯标题，不带「第X卷」）；仅当本卷彻底落幕开新大章时写「新卷：新标题」"
      : "卷名：本卷简短标题（纯标题，不带「第X卷」）",
    "潮汐：蓄水铺垫 / 涨潮发酵 / 洪峰质变 / 退潮余波（四选一；可指外部风浪或室内情感水位）",
    "当前主调：一句话无剧透风向预告（让玩家 3 秒看懂）",
    ...(hasPrior
      ? [
          "永久锚点：（近几轮正文若新落定了影响后续走向的实质因果，用 1 句精炼载入编年碑；纯过渡无新因果时留空）",
        ]
      : []),
    "",
    "===【后台底牌与后手】===",
    `（仅你自己下次可见，分五区归档；④热账与⑤休眠仓内具体人名、物件、数字、承诺、时间线与认知错位未结清前原样保留，绝不为赶写台前而概括缩水${hasPrior ? "，已结清或失效的果断核销移出" : ""}）`,
    `①【题材底色与红线】：体验重心（人物线/世界线配重）、世界规则重力、已确认路线与钉板红线${hasPrior ? "（区分阶段性日常喘息与玩家长期转向）" : ""}。`,
    `②【远景主轴与长期关系】：1~2 条长程主轴与长期关系弧线${hasPrior ? "（换幕/换卷时写清新舞台的新规矩、新代价与更深难题）" : ""}。`,
    "③【当前中观一幕】：本幕核心课题或相处体验、自然收束与代价/情绪结算条件（不设死板轮次倒计时），以及防支线抢戏边界。",
    `④【各方力场、热账与演化条件】：关键角色与势力此刻看重的事、连带的惯性/盲区与${hasPrior ? "对玩家近来举动的现行读法" : "对玩家的初始印象"}、深层松口前提（若有心结/戒心）、生活重心与离线动向；仍在生效的因果热账、具体物证、在场/状态锚点、信息差与联动接口；标清各焦点当前火候（刚冒头 / 酝酿中 / 火候已齐待推进）及不依赖玩家配合的演化临界点（${hasPrior ? "已结清或失效的果断移出，勿抄未进场设定" : "勿抄未进场设定"}）。`,
    hasPrior
      ? "⑤【休眠闲笔仓】：暂未动用的小人情、物件来历、旧印象与人物伏线，按「- 名称：具体细节与出处」单行增量维护；穿当下自洽的日常外壳、只作高弹性隐患绝不暗中拉轨，原样保留有效旧条、按需追加新条、仅删已兑现或彻底失效旧条。"
      : "⑤【休眠闲笔仓】：开局暂未展开、日后境遇变化时可自然回响的小人情、物件来历、旧印象与人物伏线，按「- 名称：具体细节与出处」单行保存（穿日常自洽外壳、只作高弹性隐患，勿抄无关背景设定）。",
    "",
    "===【当期台前风向与引子】===",
    "（照第 3 步提纲骨架一次写成完整精炼句，不含任何后台秘密与反向剧透禁令）",
    "场域气压：一句话无剧透的未来 3~5 轮整体气氛基调与节奏松紧（若激活了故事基调或风味附注，将对应气质自然折入此句）",
    hasPrior
      ? "关系与分寸：一句话正向锚定核心角色紧贴最新正文的具象行为水位——守哪条线、刚松哪半寸（或改了哪个旧习惯/称谓），以及升温或转折后仍保留的性格、职业惯性与生活毛边"
      : "关系与分寸：一句话正向锚定核心角色开局的具象行为起点、原有性格或职业习惯毛边与进退分寸",
    hasPrior
      ? "世界重力：（可选，沿用上期请照写或改写，无需或纯日常/情感本直接留空即撤下；含修炼进阶、资源消耗、硬核规则或钉板成长红线时，用 1 句公开常识标明阻力与时间成本，零剧透）"
      : "世界重力：（可选，纯日常/情感本直接留空不写；含修炼进阶、资源消耗、硬核规则或钉板成长红线时，用 1 句公开常识标明阻力与时间成本，零剧透）",
    "1. 首选引子（照第 3 步写成 1~2 句实心敞开门：落到具体物件、动作、对话落差、盘点契机、NPC 旧忆触发物或氛围切口，点到玩家接球前即止，禁空气句，不替玩家写决定或心理）｜适用时机：具体对话、情绪或节奏空档｜角色当下态度：写此刻可见习惯壳/毛边、外显的态度倾向、主动念头或顾忌表现（真实私心、误读原因与深层松口前提全留④区），以及被触碰底线时的具体动作反应（禁抽象心理八股；无在场角色则写处境压力）",
    "2. 候选引子二（按第 3 步提纲展开，互不依赖先后顺序）｜适用时机：具体对话或场面契机｜角色当下态度：...",
    "3. 候选引子三（按第 3 步提纲展开，互不依赖先后顺序）｜适用时机：具体对话或场面契机｜角色当下态度：...",
    "4. 候选引子四（按需延展至第 4~6 条；按第 3 步节拍配牌收口）｜适用时机：具体契机或换气空档｜角色当下态度：...",
    hasPrior
      ? "- [微痕] （可选，留空或写「无」即撤下；沿用上期请完整照写或改写）焦点：人物或暗线名｜意象：30~60字不含底牌的具体表象、器物、风声或在场角色细微反应｜载体：该细节自然浮现所需的场景或人物前提"
      : "- [微痕] （可选，不合适则不写）焦点：人物或暗线名｜意象：30~60字不含底牌的具体表象、器物、风声或在场角色细微反应｜载体：该细节自然浮现所需的场景或人物前提",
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

  const hasSplitWorldbook =
    ctx.staticWorldbookLore !== undefined || ctx.dynamicWorldbookLore !== undefined;
  const staticWbText = hasSplitWorldbook ? String(ctx.staticWorldbookLore || "").trim() : "";
  const dynamicWbText = hasSplitWorldbook
    ? String(ctx.dynamicWorldbookLore || "").trim()
    : String(ctx.activeWorldbookLore || "").trim();
  const hasAnyWb = Boolean(staticWbText || dynamicWbText);

  const blankCardHint = !ctx.charCardBio && !hasAnyWb
    ? "（无角色卡设定：若正文或玩家钉板另有明确主角名，以正文/钉板为准，勿强套占位卡名）"
    : "";

  // Prefix-cache friendly ordering aligned with production V5.2.4 & engineering handbook Section 2.
  const userPrompt = [
    `【主角/角色名】${ctx.charName} | 【玩家名】${ctx.userName}${blankCardHint}`,
    ctx.charCardBio ? `\n${ctx.charCardBio}` : "",
    staticWbText
      ? `\n【常驻世界观设定（蓝灯静态·已过滤第三方自动总结）】\n${staticWbText}`
      : !hasAnyWb
        ? "\n【世界书】无已激活词条（按极简设定处理，贴近正文自然展开）"
        : "",
    formatExternalMemoryChroniclePreview(ctx),
    historyText ? `\n【早年剧情编年史（历史摘要）】\n${historyText}` : "",
    wakeReason.trim() ? `\n【📡 本次编排触发说明】${wakeReason.trim()}` : "",
    directivesText ? `\n【📌 玩家场外愿望与红线钉板（方向罗盘与护栏，非即时点菜）】\n${directivesText}` : "",
    rejectedText ? `\n【⚠️ 废案禁区（玩家已打回，严禁换汤不换药复刻）】\n${rejectedText}` : "",
    dynamicWbText
      ? `\n【当前动态触发世界书${ctx.controllerActiveTitles?.length ? `（含动态生效：${ctx.controllerActiveTitles.join("、")}）` : "（绿灯触发/动态控制器）"}】\n${dynamicWbText}`
      : "",
    ctx.worldbookCatalogText
      ? `\n【世界书其余未展开词条目录（含角色/聊天书简短预览，共 ${ctx.worldbookCatalogCount || 0} 条，供识别潜在线索与宏观排布远线参考，勿凭空自造冲突设定）】\n${ctx.worldbookCatalogText}`
      : "",
    formatMvuPreviewSection(ctx),
    formatExternalMemoryLedgerPreview(ctx),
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

  const hasPriorDraft = Boolean(
    state.macro.latestBrainNotes.trim() ||
      state.macro.backstageVault.trim() ||
      state.macro.directorPitch.trim() ||
      state.macro.arcWave.nonSpoilerGuard.trim()
  );
  const isRejected =
    Boolean(state.macro.pendingRejectedReplan) ||
    (!hasPriorDraft && (state.macro.rejectedDrafts || []).length > 0);

  const systemPrompt = buildExperimentalVNext4BrainSystemPrompt({
    hasPrior: true,
    isRejected,
  });

  const earliestRecentFloor =
    ctx.recentTurns.length > 0 ? ctx.recentTurns[0].floor : Number.POSITIVE_INFINITY;
  const extCoveredBefore = ctx.externalMemoryReplacesSummaries
    ? typeof ctx.externalMemoryBeforeFloor === "number"
      ? ctx.externalMemoryBeforeFloor
      : earliestRecentFloor
    : 0;
  const summaryFloorSet = new Set((ctx.historicalSummaries || []).map((h) => h.floor));
  const chronicleItems: Array<{ floor: number; text: string }> = [
    ...(ctx.historicalSummaries || []).map((h) => ({
      floor: h.floor,
      text: `[F${h.floor} 摘要] ${h.summary}`,
    })),
    ...(state.micro.recentFacts || [])
      .filter(
        (f) =>
          f.floor >= extCoveredBefore &&
          f.floor < earliestRecentFloor &&
          !summaryFloorSet.has(f.floor)
      )
      .map((f) => ({
        floor: f.floor,
        text: `[F${f.floor} 场记归档] ${f.fact}`,
      })),
  ].sort((a, b) => a.floor - b.floor);
  const historyText = chronicleItems.map((c) => c.text).join("\n");

  const recentText = ctx.recentTurns
    .map((t) => `[F${t.floor} ${t.role}] ${t.summary ? `摘要:${t.summary}\n` : ""}${t.proseExcerpt}`)
    .join("\n\n");

  const priorSection = isRejected
    ? state.macro.backstageVault.trim()
      ? [
          "\n【上一版被否决草案已剥离；以下为更早期已确立的长期底牌参考（仅保留仍贴合正文的既定暗线，新方向请结合下方废案禁区与近轮正文另起炉灶）】",
          `更早期长期底牌：\n${state.macro.backstageVault}`,
        ].join("\n")
      : "\n【上一版草案已按玩家要求清空剥离（破除锚定惯性，请结合下方废案禁区与近轮正文彻底重起炉灶）】"
    : hasPriorDraft
      ? [
          "\n【上一版长期底牌与关系水位（供延续、修正或推翻；新阶段主调与场域气压请直接根据近轮正文重写）】",
          state.macro.backstageVault ? `后台底牌与后手：\n${state.macro.backstageVault}` : "",
          state.macro.arcWave.nonSpoilerGuard
            ? `上期关系与分寸：${state.macro.arcWave.nonSpoilerGuard}`
            : "",
          state.macro.arcWave.worldGravity
            ? `上期世界重力：${state.macro.arcWave.worldGravity}`
            : "",
        ]
          .filter(Boolean)
          .join("\n")
      : "\n【上一版草案已按玩家要求清空剥离（破除锚定惯性，请结合下方废案禁区与近轮正文彻底重起炉灶）】";

  const freshPartnerNote = isPartnerFieldNoteFresh(ctx, state) ? state.micro.partnerFieldNote : "";
  const wakeReasonLine =
    [
      wakeReason.trim(),
      state.micro.pendingTopologyChange && state.micro.topologyChangeReason
        ? `重大转折：${state.micro.topologyChangeReason}`
        : "",
      freshPartnerNote ? `搭档实况：${freshPartnerNote}` : "",
    ]
      .filter(Boolean)
      .join(" ｜ ") || "周期刷新与顺势续脉";

  const factsTimeline =
    state.micro.recentFacts
      .slice(-6)
      .map((f) => `- F${f.floor}: ${f.fact}`)
      .join("\n") || "（本阶段暂无场记流水，请直接以近轮正文为准）";

  const improvText = (state.micro.improvSeeds || [])
    .filter((it) => !it.digested || (isRejected && it.digestedAtFloor === state.macro.lastBrainFloor))
    .slice(-6)
    .map((it) => `- [F${it.floor}] ${it.detail}`)
    .join("\n");

  const plantedTracesText = (state.macro.plantedTraces || [])
    .slice(-24)
    .map((pt) => `- [F${pt.floor} · 焦点：${pt.focus}] 已落笔微痕：${pt.echo || pt.motif}`)
    .join("\n");

  const pendingTraceSpark = (state.macro.sparks || []).find(
    (s) => s.sourceType === "trace" && (s.status === "available" || s.status === "expired")
  );
  const pendingTraceNote = pendingTraceSpark
    ? `上期微痕卡「焦点：${pendingTraceSpark.sourceId || "暗线微痕"}｜意象：${pendingTraceSpark.onstage_spark}｜载体：${pendingTraceSpark.trigger_hint}」尚未在正文落笔${
        pendingTraceSpark.status === "expired"
          ? "（场记已标该载体因场景转换过时）"
          : (pendingTraceSpark.shownCount || 0) > 0
            ? `（本周期曾登台 ${pendingTraceSpark.shownCount} 次但正文暂未采用）`
            : ""
      } —— 若仍契合后续风向，请在下方再次输出该行 - [微痕]（可原样保留或改换载体/切面）；若本次留空不写则自动撤下`
    : "";

  const volStartFloor =
    typeof state.macro.volumeStartFloor === "number" && state.macro.volumeStartFloor >= 0
      ? state.macro.volumeStartFloor
      : Math.max(0, state.macro.initializedAtFloor);
  const volElapsedFloors = Math.max(0, ctx.lastFloor - volStartFloor);
  const recentEcg =
    (state.micro.tensionHistory || [])
      .slice(-6)
      .map((x) => x.level)
      .join(" → ") || "calm";
  const metronomeLine = `【⏱️ 系统节拍器】本卷已持续 ${volElapsedFloors} 楼（距上次换盒已推进 ${state.micro.turnsSinceBrain || 0} 轮）｜近 6 轮张力轨迹：${recentEcg}`;

  const repeatedUnpickedSparks = (state.macro.sparks || [])
    .filter((s) => s.sourceType !== "trace" && s.status === "available" && !s.blockedLeak && (s.shownCount || 0) >= 2)
    .slice(0, 4)
    .map(
      (s) =>
        `- ${s.onstage_spark.slice(0, 60)}（已登台 ${s.shownCount} 轮未落笔${s.engagement === "cold" ? "·场记标冷" : ""}）`
    )
    .join("\n");

  const handoffBundle = [
    "【📡 搭档场记交接包】",
    `① 本次唤醒原因：${wakeReasonLine}`,
    `② 本阶段进展轨迹：\n${factsTimeline}`,
    improvText ? `③ 本阶段攒下的正文即兴新苗头：\n${improvText}` : "",
    plantedTracesText
      ? `④ 已落草蛇灰线实录台账（以下微痕经场记确认已在对应楼层真写进正文，后续呼应或回收须贴合实录；尚处⑤待命回执中未落地的当期微痕则不可预设正文已写）：\n${plantedTracesText}`
      : "",
    pendingTraceNote ? `⑤ 微痕待命回执：${pendingTraceNote}` : "",
    repeatedUnpickedSparks
      ? `⑥ 多次登台未落笔切口（供判断是被明显绕开应止损，或仅暂未腾出手可留后手/换切角）：\n${repeatedUnpickedSparks}`
      : "",
  ]
    .filter(Boolean)
    .join("\n");

  const hasSplitWorldbook =
    ctx.staticWorldbookLore !== undefined || ctx.dynamicWorldbookLore !== undefined;
  const staticWbText = hasSplitWorldbook ? String(ctx.staticWorldbookLore || "").trim() : "";
  const dynamicWbText = hasSplitWorldbook
    ? String(ctx.dynamicWorldbookLore || "").trim()
    : String(ctx.activeWorldbookLore || "").trim();

  // Prefix-cache friendly ordering aligned with engineering contract handbook Section 2.1.
  const userPrompt = [
    ctx.charCardBio ? ctx.charCardBio : "",
    staticWbText
      ? `\n【常驻世界观设定（蓝灯静态·已过滤第三方总结）】\n${staticWbText}`
      : "",
    formatExternalMemoryChroniclePreview(ctx),
    historyText ? `\n【早年剧情编年史（历史摘要）】\n${historyText}` : "",
    state.macro.coldMilestones.length
      ? `\n【冷层永久锚点碑】\n${state.macro.coldMilestones.map((m) => `[V${m.volume}·F${m.floor}] ${m.inscription}`).join("\n")}`
      : "",
    rejectedText ? `\n【⚠️ 废案禁区（玩家已打回，严禁复刻）】\n${rejectedText}` : "",
    directivesText ? `\n【📌 玩家场外愿望与红线钉板（方向罗盘与护栏，非即时点菜）】\n${directivesText}` : "",
    `\n【当前楼层】F${ctx.lastFloor} | 【当前卷】第${state.macro.arcWave.volumeNumber}卷「${state.macro.arcWave.volumeTitle}」`,
    metronomeLine,
    priorSection,
    dynamicWbText
      ? `\n【当前动态触发世界书${ctx.controllerActiveTitles?.length ? `（含动态生效：${ctx.controllerActiveTitles.join("、")}）` : "（绿灯触发/动态控制器）"}】\n${dynamicWbText}`
      : "",
    ctx.worldbookCatalogText
      ? `\n【世界书其余未展开词条目录（含角色/聊天书简短预览，共 ${ctx.worldbookCatalogCount || 0} 条，供识别潜在线索与宏观排布远线参考，勿凭空自造冲突设定）】\n${ctx.worldbookCatalogText}`
      : "",
    formatMvuPreviewSection(ctx),
    formatExternalMemoryLedgerPreview(ctx),
    `\n${handoffBundle}`,
    `\n【近轮真实正文（最高事实基准）】\n${recentText}`,
    `\n请先写《幕后编剧手记》推演，再按三段自然分隔符精炼落盘：`,
  ]
    .filter(Boolean)
    .join("\n");

  return { systemPrompt, userPrompt };
}
