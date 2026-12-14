import type { HarvestedContext, NdeV5State } from "../../nde-v5/types";

/**
 * Preview-only experimental Brain prompt sandbox (vNext.8 Final Candidate Draft).
 * NEVER imported by `nde-v5/` or bundled into `NDE-V5.2.2.json`.
 *
 * Follows `/DOC/NDE_Prompt设计宪法.md` & `/DOC/NDE_Prompt工程契约与维护手册.md`:
 * - Explains real pipeline collaboration & WHY upfront (private backstage vault vs 3–5 turn 0-or-1 card box vs why negative spoiler bans leak)
 * - Zero code-comment/state-machine leakage, zero White-Bear prohibitions, zero academic buzzwords
 * - Single-source pinboard tiering & dynamic worldbook boundaries across all 4 orthogonal states
 * - Dual-track plain-Chinese scalpels + inner/outer cross-catalysis + non-adversarial mystery/exploration touchpoints
 * - Locks onstage stance/waterline inside Step 3 BEFORE generating the 5-zone vault
 * - Prefix-cache friendly userPrompt ordering (static/append-only top, volatile per-turn tail)
 */

export interface ExperimentalBrainSwitchOptions {
  hasPrior: boolean;
  isRejected: boolean;
}

function formatMvuPreviewSection(ctx: HarvestedContext): string {
  if (!ctx.mvuSnapshot) return "";
  return `\n【MVU 硬状态变量】\n${ctx.mvuSnapshot}`;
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
  const lines = [
    hasPrior
      ? "1. 事实为准与素材口径：近轮已演出正文 > 玩家钉板/打回意见 > 角色卡与当前生效世界书 > 外部事实台账/编年史 > 上期底牌与旧构思（冲突时一律以正文为准）。玩家钉板是方向罗盘非即时点菜单——红线立即守，远期愿望留后台经真实阻力与火候挣得，近期节点自然融入、不贴元标签；静态世界书只作背景土壤不打卡，动态生效词条的阶段终局留后台、当下只剥离出合拍一小步化为具体处境，极简或空白卡顺正文自然生长。"
      : "1. 事实为准与素材口径：近轮已演出正文 > 玩家钉板/打回意见 > 角色卡与当前生效世界书 > 外部事实台账/编年史（冲突时一律以正文为准）。玩家钉板是方向罗盘非即时点菜单——红线立即守，远期愿望留后台经真实阻力与火候挣得，近期节点自然融入、不贴元标签；静态世界书只作背景土壤不打卡，动态生效词条的阶段终局留后台、当下只剥离出合拍一小步化为具体处境，极简或空白卡顺正文自然生长。",
    "2. 玩家握方向盘，世界不硬闯：玩家掌握亲密节奏、日常留白与探索方向。各方在后台照常运转发酵，绝不预设玩家一定会答应、追查或迎合；当玩家正专注经营亲密、独处或自选日常时，外部主线只在后台静静沉淀，绝不用突发急事强闯私人空间，台前只留“敞开的门”而非“催命闹钟”。",
    "3. 角色各守视野：每个角色只能凭亲历见闻或合理渠道起意，绝不把玩家独知秘密、未出口心声或异地隐情塞进不知情角色。",
    "4. 两层尺度分开管：后台底牌管“中与远”（整卷脉络、本幕盘面与暗流火候，不用操心下一句话怎么接）；台前引子管“近”（未来 3~5 轮随时可落地的活切口，张张独立、各有契机、不写死连续剧步骤，也不替双方提前演完结局）。",
  ];
  if (hasPrior) {
    lines.push(
      "5. 区分已落与待命微痕：只有「已落草蛇灰线实录台账」里的微痕已真写进正文，可自然呼应或回收；「微痕待命回执」尚未在正文出现，不可当成已知事实。"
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
      ? "本次任务【中盘改道重编】：上一版草案已被玩家打回并剥离（见下方废案禁区），请直接跳出旧案路数另起炉灶，仅从更早期底牌里挑出仍贴合正文的有效热账与闲笔继承。"
      : "本次任务【开卷改道重编】：上一版开卷草案已被玩家打回并剥离（见下方废案禁区），请彻底跳出旧开局路数，另起炉灶重新建盘。"
    : hasPrior
      ? "本次任务【顺势续脉】：延续贴合近轮正文的有效布局；仅当已发生不可逆大转折、换舞台、大跨度跳时间或本幕核心难题自然落幕时，才先结算上一幕再开启新舞台。"
      : "本次任务【开卷建盘】：摸清作品底色，立好后台长盘，备出首盒未来 3~5 轮的活引子。";

  const collaborationIntro = [
    "你是这部交互故事的幕后总编剧。",
    "你和下游的协作方式很清晰：",
    "- 写进 `===【后台底牌与后手】===` 的内容，只有你自己下次醒来会读，正文写手和玩家完全看不到，用来替你自己留真账、暗线真相与中远期布局。",
    "- 写进 `===【当期台前风向与引子】===` 的内容，会装进未来 3~5 轮的候场卡片盒；每轮由搭档场记看玩家当下聊到哪了，挑 0~1 张最合时宜的递给正文写手参考（不契合就整轮跳过）。写手会原样看见台前区的每一个字，所以后台秘密绝不能出现在台前——哪怕前面写着“不要点破”或“尚不知晓”，写手看见秘密字眼也会忍不住在正文里暗示漏风。",
    taskLine,
  ].join("\n");

  const step1 = !hasPrior
    ? isRejected
      ? "1. 拆废案，换新开局：对照废案禁区与玩家退回原因，一句话点破旧开局错在哪、彻底换一条路数。重读开局正文、角色卡、世界书与钉板，定准新的题材底色与人物线/世界线配重；再看开局最后一刻的现场氛围属于「温存/日常沉浸」（相处、交心或生活肌理，不硬造事）、「高聚焦冲突」（摊牌、对峙或危机紧要处，不插无关外线），还是「常规开放」（可自然往前推半拍）。"
      : "1. 摸清底色与眼下火候：读透开局正文、角色卡、当前世界书与玩家钉板，定准作品的题材底色与人物线/世界线配重。再看开局最后一刻的现场氛围：眼下正处在「温存/日常沉浸」（纯相处、交心或生活肌理，不硬造事）、「高聚焦冲突」（摊牌、对峙或危机紧要处，不插无关外线），还是「常规开放」（可自然往前推半拍）？"
    : isRejected
      ? "1. 拆废案，直切改道：对照废案禁区与玩家退回原因，直接指出旧案病灶并划清绝不换皮复刻的边界；从更早期长期底牌里只挑出仍贴合近轮正文的有效热账与休眠闲笔继承（其余舍弃），顺手确认世界书与钉板有无新红线或近期节点。最后重判两件事：眼下是同幕换路推进，还是已落幕大转折该先结算再开新舞台；此刻最新正文属于「温存/日常沉浸」「高聚焦冲突」还是「常规开放」。"
      : [
          "1. 先判局面与现场，再按需接球：",
          "- 幕幅判断：眼下是同幕顺推，还是近轮正文已发生不可逆大转折、换舞台、大跨度跳时间或本幕核心难题自然落幕？（若已落幕或大转折，后面先替上一幕结算代价与余波、让身边人或旁观者的反应落地、把未尽伏线收进休眠仓、提炼 1 句大因果载入永久锚点，再立新舞台的新规矩、新代价与更深难题，不换皮重跑旧循环。）",
          "- 现场氛围：最新正文正处在「温存/日常沉浸」（相处、亲密、交心、生活共建或事后余温，不硬造事）、「高聚焦冲突」（摊牌、审讯、对峙或爆发临界，不插无关外线切碎情绪），还是「常规开放」（可自然往前推半拍）？",
          "- 场记交接处置（交接包有实料才拍板，无则略过，不写空汇报）：玩家近轮冒出的即兴念头与偏航哪些值得顺手放大；多次登台仍未落笔的旧切口里，哪条是被明显绕开该果断止损、哪条只是暂未腾出手可留后手；结合节拍器与近轮走向看玩家是否已长期转向新重心；世界书与钉板有无新红线、远期愿望或临近节点。",
        ].join("\n");

  const step2Tail = !hasPrior
    ? "- 开卷定界：定下第一幕最值得聚焦的核心课题或相处体验，以及哪些远景、人物过往与小细节该先压在后台慢煨。"
    : isRejected
      ? "- 换路与火候拍板：对照废案禁区避开刚被打回的旧套路，有意识换个切角或换由另一方起手；扫一眼永久锚点碑、已落微痕与休眠闲笔仓，看哪条旧人旧物刚好撞出自然回响（无自然契合直接跳过，不硬凑巧合）；同时拍板哪条热账继续慢煨、哪条火候已齐或久停浅层该用客观局势变化或不可回避的新事实推进一步。"
      : "- 破复读与火候拍板：瞄一眼上一版是怎么推事的（推进手段、主导方与切入面），这一拍有意识换个切角或换由另一方起手；扫一眼永久锚点碑、已落微痕与休眠闲笔仓，看哪条旧人旧物刚好撞出自然回响（无自然契合直接跳过，不硬凑巧合）；同时拍板哪条热账继续慢煨、哪条火候已齐或久停浅层该用客观局势变化或不可回避的新事实推进一步。";

  const step2 = [
    "2. 推演中远盘面（只挑眼下最成立的 1~2 个切点挖透；按题材自由配重两条线，纯室内情感或日常本可只深挖人物线、外界线归零，绝不硬造不存在的势力；若第 1 步判为「温存/日常沉浸」，只管把当下关系捂热与后台静默慢煨，绝不强造突发危机）：",
    "- 人物与关系线（内轨）：每个角色（配角、伴侣与对手）都有独立于玩家之外的尊严、生活重心与体面，不会无端滑跪。看眼下是还隔着体面或实用借口互相试探（嘴上拿什么理由挡着，底下真怕失去、愧疚或渴望什么），还是已经坦诚相处、正靠生活小事与笨拙维护把日子捂热（或面对破冰后的真实理念分歧、隐秘代价与小别扭——绝不靠低级误会或人设倒退硬造反复）？这一拍该靠生活烟火、笨拙代偿或坦诚卸甲让关系安全降压沉淀，还是借言行错位、拆穿借口或换一种处境压力（旁人视线、独处空间、时间期限等）让防线真挪动半寸？相处方式直接决定关系后果：坦诚共担攒真默契，敷衍隐瞒攒隔阂与信用磨损，威逼算计埋戒心反噬。",
    "- 世界与因果线（外轨，仅当作品含外部世界、群像、悬念、探索或对抗时按需启用）：把玩家暂时抽走，屏幕外的人和各方此刻自己在忙什么、被什么现实死结或内部掣肘卡着（强手败于盟友私心、派系牵制或后勤短板，而非突然变蠢）？谁还在拿老黄历误判今天已经变了样的人或局势，正基于残缺认知做出合乎其逻辑却踩坑的举动，或同一件反常事与流言在不同人眼里拼出了什么互相打架的解读？大风波炸开前先从哪件基层小事（物资、传讯、旁人敷衍反常）漏风？若涉博弈对抗，除了正面硬刚，各方有没有更划得来的算盘（抛稀缺筹码逼聪明人明知是坑也要跳、各怀鬼胎的临时联手、保住要紧资产、拖过窗口期或体面脱身）？这一拍离场会留下什么过十几轮还能回响的人情、小物或旧账？",
    "- 双轨联动（有天然牵动时点透，不硬凑）：看已有热账、人情私情与外部动静之间有没有自然因果接口能互相撬动——例如外压逼进私密防线、私下偏袒搅动外部局势，或冷硬规则与人间暖意彼此对冲。",
    step2Tail,
  ].join("\n");

  const step3 = [
    "3. 合上后台，趁热备好未来 3~5 轮的台前引子草样：暂时把第 2 步的后台暗流全封进幕后，只感受【近轮真实正文】最后几轮的现场空气，按第 1 步判定的现场氛围，先把这盒台前牌的骨架定实（落盘写台前时直接照这里精炼输出，不让中间的后台底牌把现场手感冲淡或把秘密灌进角色态度）：",
    "- 整体气氛与关系水位：定出管未来 3~5 轮的整体气氛基调与节奏松紧（既不硬挂后台暗流，也不锁死在某一个小房间），以及核心人物紧贴最新正文到达的真实关系水位。",
    "- 3~5 枚候选引子骨架（每条一行写清「具体抓手 + 适用时机 + 半句台面态度/分寸」，彼此独立、互不依赖先后顺序）：",
    "  · 首枚引子必须贴着当下氛围自然长出，做成玩家可接可不接的“敞开的门”，绝不拿突发急事硬撞正在展开的亲密或日常；",
    "  · 若属「温存/日常沉浸」：前 2~3 枚全围绕贴身互动、话头延续、生活细节或情绪余温深化，最后 1 枚留给「双方自然聊尽、情绪落定后的换气或顺势转场空档」；",
    "  · 若属「高聚焦冲突」：围绕眼前核心冲突给 3~4 个不同博弈切角、筹码抓手或施压/破局点，不插无关外线；",
    "  · 若属「常规开放」：备 3~5 枚覆盖不同走向的平行引子（顺接眼前人、话头深聊、生活细节或微观异样轻轻露角），让玩家想亲近、想慢聊或想碰暗线都有趁手入口。",
    "  每枚引子都要带一个能让正文立刻起势的具体抓手（具体物证、动作门槛、话头落差、两难抉择或具体变数），杜绝“气氛微妙、略有顾虑”式空气句。",
    `- 背景 \`[微痕]\` 取舍：酌情决定是否配 1 条细微表象（密闭、独处或高情绪场景只写贴身细微处或留空${hasPrior ? "；上期久候未落的外部微痕可换切面或撤下" : ""}）。`,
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
      ? "卷名：本卷未收束前沿用原卷名（仅写纯标题，不带「第X卷」）；仅当本卷彻底落幕、开启全新大章时写「新卷：新标题」"
      : "卷名：本卷简短标题（仅写纯标题，不带「第X卷」）",
    "潮汐：蓄水铺垫 / 涨潮发酵 / 洪峰质变 / 退潮余波（四选一；既可指外部风浪，也可指室内情感水位）",
    "当前主调：一句话无剧透风向预告（让玩家 3 秒看懂）",
    ...(hasPrior
      ? [
          "永久锚点：（若近几轮正文新落定了影响后续走向的实质因果——如关系防线突破、关键契约或信物交割、立下约定、重要隐情揭开或某方形成重大错判，用 1 句精炼载入编年碑；纯过渡无新因果时留空）",
        ]
      : []),
    "",
    "===【后台底牌与后手】===",
    `（仅你自己下次可见，按第 2 步推演分五区归档；④热账与⑤休眠仓内具体人名、物证、数字、承诺、亏欠与认知错位在未结清前原样保留具体锚点，绝不浓缩成空泛概述${hasPrior ? "，已彻底结清或失效的果断核销移出" : ""}）`,
    `①【题材底色与红线】：当前作品的体验重心（人物线/世界线配重）、世界规则重力、已确认路线与钉板红线${hasPrior ? "（区分阶段性日常喘息与玩家长期转向）" : ""}。`,
    `②【远景主轴与长期关系】：1~2 条长程主轴与长期关系弧线${hasPrior ? "（真正换幕/换卷时写清新舞台的新规矩、新代价与更深难题）" : ""}。`,
    "③【当前中观一幕】：本幕聚焦的核心课题或相处体验、自然收束与代价/情绪结算条件（不设死板轮次倒计时），以及防支线抢戏边界。",
    `④【各方力场、热账与演化条件】：关键角色与势力各自的诉求、生活重心与离线动向；仍在生效的因果热账、具体物证、信息差/错判与天然联动接口；为每条核心焦点标清当前火候（刚冒头 / 酝酿中 / 火候已齐待推进）；以及不依赖玩家配合、由时间或各方自身动作触发的演化临界点（${hasPrior ? "已结清或失效的果断移出，勿整段抄写未进场设定" : "勿整段抄写未进场设定"}）。`,
    hasPrior
      ? "⑤【休眠闲笔仓】：正文冒出或旧阶段留存、眼下暂未动用的小人情、物件来历、旧印象与人物伏线，按「- 名称：具体细节与出处」单行增量维护：此区单独封存、不干扰当下主戏，原样保留仍有效旧条，暂未出场切勿擅自清空，按需追加新条、仅删已兑现或彻底失效旧条。"
      : "⑤【休眠闲笔仓】：开局暂未展开、值得留待日后境遇变化或重逢时回响的小人情、物件来历、旧印象与人物伏线，按「- 名称：具体细节与出处」单行保存（此区单独封存、不干扰当下主戏，勿抄无关背景设定）。",
    "",
    "===【当期台前风向与引子】===",
    "（直接照第 3 步已定好的草样骨架精炼输出，不含任何后台秘密与反向剧透禁令）",
    "场域气压：一句话无剧透的未来 3~5 轮整体气氛基调与节奏松紧",
    hasPrior
      ? "关系与分寸：一句话锚定核心人物紧贴近轮最新正文到达的真实关系水位（信任、亲近、试探、僵持或对立到了哪一步、守哪条线与松了哪半寸，防退回出厂人设）"
      : "关系与分寸：一句话锚定核心人物开局的真实关系起点、相处姿态与进退分寸",
    "1. 首选引子（紧贴当下氛围自然长出的 1~2 句处境或情感钩子，做成玩家可接可不接的敞开门，点到即止、具体怎么演留给写手）｜适用时机：具体对话、情绪或节奏空档｜角色当下态度：照第 3 步已定好的台面分寸写此刻在场角色的当下念头、情绪与守线（无在场角色则写处境压力）",
    "2. 候选引子二（按第 3 步定好的同态深化、博弈切角或平行走向；互不依赖先后顺序）｜适用时机：具体对话或场面契机｜角色当下态度：...",
    "3. 候选引子三（按第 3 步骨架延展；互不依赖先后顺序）｜适用时机：具体对话或场面契机｜角色当下态度：...",
    "4. 候选引子四（按需延展至第 4~5 条；温存沉浸期把本拍自然聊尽落定后的换气/转场空档留在最后 1 枚，冲突或开放期写其他切角或外围承接）｜适用时机：具体契机或收口转场空档｜角色当下态度：...",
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

  // Prefix-cache friendly ordering: static/append-only context on top, volatile/live context at the bottom.
  const userPrompt = [
    `【主角/角色名】${ctx.charName} | 【玩家名】${ctx.userName}`,
    ctx.charCardBio ? `\n${ctx.charCardBio}` : "",
    ctx.activeWorldbookLore ? `\n【当前已激活世界书】\n${ctx.activeWorldbookLore}` : "",
    ctx.worldbookCatalogText
      ? `\n【世界书其余未展开词条目录（共 ${ctx.worldbookCatalogCount || 0} 条）】\n${ctx.worldbookCatalogText}`
      : "",
    formatExternalMemoryChroniclePreview(ctx),
    historyText ? `\n【早年剧情编年史（历史摘要）】\n${historyText}` : "",
    wakeReason.trim() ? `\n【📡 本次编排触发说明】${wakeReason.trim()}` : "",
    directivesText ? `\n【📌 玩家场外愿望与红线钉板（方向罗盘与护栏，非即时点菜）】\n${directivesText}` : "",
    rejectedText ? `\n【⚠️ 废案禁区（玩家已打回，严禁复刻）】\n${rejectedText}` : "",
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
  const plantedTracesText = (state.macro.plantedTraces || [])
    .slice(-8)
    .map((pt) => `- [F${pt.floor}]（焦点：${pt.focus}）${pt.motif}`)
    .join("\n");
  const activePendingTrace = (state.macro.sparks || []).find(
    (s) => s.sourceType === "trace" && s.status === "available" && !s.blockedLeak
  );
  const pendingTraceNote = activePendingTrace
    ? `上期 [微痕]（焦点：${activePendingTrace.sourceId || "待定"}）尚在盒内待命，暂未写入正文，请勿预设正文已出现。`
    : "";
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
    `① 本次唤醒原因：${wakeReason || "周期刷新与顺势续脉"} ｜ 搭档实况：${state.micro.partnerFieldNote || "常规推进"}`,
    `② 本阶段进展轨迹：\n${factsTimeline}`,
    improvText ? `③ 本阶段攒下的正文即兴新苗头：\n${improvText}` : "",
    plantedTracesText
      ? `④ 已落草蛇灰线实录台账（以下微痕已真写进正文，可呼应或回收）：\n${plantedTracesText}`
      : "",
    pendingTraceNote ? `⑤ 微痕待命回执：${pendingTraceNote}` : "",
    repeatedUnpickedSparks
      ? `⑥ 多次登台未落笔切口（供判断是被明显绕开应止损，或仅暂未腾出手可留后手/换切角）：\n${repeatedUnpickedSparks}`
      : "",
  ]
    .filter(Boolean)
    .join("\n");

  const priorVaultBlock = isRejected
    ? `【更早期长期底牌（已剥离被否决旧草案）】\n${state.macro.backstageVault}\n上期关系与分寸：${state.macro.arcWave.nonSpoilerGuard}`
    : `【上一版长期底牌与关系水位（五区实验格式）】\n后台底牌与后手：\n${state.macro.backstageVault}\n上期关系与分寸：${state.macro.arcWave.nonSpoilerGuard}`;

  // Prefix-cache friendly ordering: static/append-only context on top, volatile per-tick context at the bottom.
  const userPrompt = [
    ctx.charCardBio ? ctx.charCardBio : "",
    ctx.activeWorldbookLore ? `\n【当前激活世界书】\n${ctx.activeWorldbookLore}` : "",
    ctx.worldbookCatalogText
      ? `\n【世界书其余未展开词条目录（共 ${ctx.worldbookCatalogCount || 0} 条）】\n${ctx.worldbookCatalogText}`
      : "",
    formatExternalMemoryChroniclePreview(ctx),
    historyText ? `\n【早年剧情编年史（历史摘要）】\n${historyText}` : "",
    state.macro.coldMilestones.length
      ? `\n【冷层永久锚点碑】\n${state.macro.coldMilestones.map((m) => `[V${m.volume}·F${m.floor}] ${m.inscription}`).join("\n")}`
      : "",
    `\n【当前楼层】F${ctx.lastFloor} | 【当前卷】第${state.macro.arcWave.volumeNumber}卷「${state.macro.arcWave.volumeTitle}」`,
    `\n【⏱️ 系统节拍器】本卷已持续 ${ctx.lastFloor} 楼（距上次换盒已推进 ${state.micro.turnsSinceBrain || 0} 轮）｜近 6 轮张力轨迹：calm → friction → friction`,
    rejectedText ? `\n【⚠️ 废案禁区（玩家已打回，严禁复刻）】\n${rejectedText}` : "",
    directivesText ? `\n【📌 玩家场外愿望与红线钉板（方向罗盘与护栏，非即时点菜）】\n${directivesText}` : "",
    formatMvuPreviewSection(ctx),
    formatExternalMemoryLedgerPreview(ctx),
    `\n${priorVaultBlock}`,
    `\n${handoffBundle}`,
    `\n【近轮真实正文（最高事实基准）】\n${recentText}`,
    `\n请先写《幕后编剧手记》推演，再按三段自然分隔符精炼落盘：`,
  ]
    .filter(Boolean)
    .join("\n");

  return { systemPrompt, userPrompt };
}
