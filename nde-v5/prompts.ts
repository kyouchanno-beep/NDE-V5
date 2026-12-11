import { selectWritersRoomWorldbookFunnel } from "./harvester";
import type { HarvestedContext, NdeV5State } from "./types";

/**
 * Finalized Phase 2 Production Prompts (V5.2):
 * - Brain (Init / Mid-story Tick / Player-Rejected Replan):
 *   Zero dev jargon, zero disguised closed choices, zero loaded premises, zero [NO-OP] deadlock,
 *   full rolling update on `===【后台底牌与后手】===`, and 4-part structured Partner handoff bundle.
 * - Partner (Cheap Model Floor Report):
 *   Lean 16-field orthogonal JSON (incl. portable ambient-trace fit/landing echo), zero backstage exposure,
 *   previous-turn raw prose comparison for objective stagnation detection, and unexposed-spark protection.
 */

function formatMvuPromptSection(ctx: HarvestedContext): string {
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

function formatExternalMemoryLedgerSection(ctx: HarvestedContext): string {
  if (!ctx.externalMemoryLedger) return "";
  const srcTag = ctx.externalMemorySources?.length
    ? `来源：${ctx.externalMemorySources.join("、")}；`
    : "";
  return `\n【外部事实台账与角色认知档案（${srcTag}仅供把握既定事实与角色已知/未知信息边界，严禁让不知情角色全知穿帮）】\n${ctx.externalMemoryLedger}`;
}

function formatExternalMemoryChronicleSection(ctx: HarvestedContext): string {
  if (!ctx.externalMemoryChronicle) return "";
  const srcTag = ctx.externalMemorySources?.length
    ? `（来源：${ctx.externalMemorySources.join("、")}）`
    : "";
  return `\n【外部长程编年史${srcTag}】\n${ctx.externalMemoryChronicle}`;
}

export function buildBrainInitPrompt(
  ctx: HarvestedContext,
  state: NdeV5State,
  wakeReason = ""
): {
  systemPrompt: string;
  userPrompt: string;
} {
  const directivesText = state.directives
    .filter((d) => d.enabled)
    .map((d, i) => `${i + 1}. ${d.text}`)
    .join("\n");

  const rejectedText = (state.macro.rejectedDrafts || [])
    .map((r, i) => `${i + 1}. [F${r.floor} 废案] ${r.summary} —— 玩家退回原因：${r.reason}`)
    .join("\n");

  const systemPrompt = [
    "你是这部交互故事的幕后总编剧。你的职责不是替正文代笔微操，也不是填表打卡，而是基于眼前材料，为本卷理出有活气、有后劲的宏观脉络与台前切口。",
    "",
    "【创作准星】",
    "1. 事实优先、双引擎因果与设定重力：近轮已演出的真实正文 > 玩家场外钉板/打回意见 > 角色卡与世界书原设定。角色保持真实立场、脾性与能力边界，世界按自身秩序运转——既承接玩家行动的因果，也允许角色与外部世界按自身时间线主动推进；破局依靠具体处境、信息差或资源代价，避免无代价越级捷径。破局手段直接决定关系与因果质地：坦诚共担或务实履约可沉淀实质信任；借威逼、把柄或算计成事虽能达成绑定，亦会埋下戒心反噬或孤立代价；若多方瞒骗或回避抉择，则转化为知情者看破不说破的微妙包庇、信用磨损或持续累积的破绽挤压。角色仅按亲历见闻或合理渠道获知的事实起意，绝不把玩家独知秘密、未出口心声或异地隐情塞进不知情角色的切口、动机与姿态指向里。",
    "2. 去说明书化，分清静态设定、路线契约与剧情引导：静态设定与百科词条只作背景，严禁机械打卡或硬凑拼盘；角色卡或世界书（含动态生效词条）若给出明确路线基调或硬性禁忌，严守其红线；若给出主线脉络、阶段目标或弱引导方向，将其终局与远景底牌纳进后台，把贴合当下进度的一小步剥掉大纲腔，自然化为具体处境、风声或细微伏笔（不抢跑剧透，亦不强推流程）。",
    "3. 候选切口池与按势选弹，绝不写同幕串联剧本：台前备足 4~6 条候选切口（宁缺毋滥）——兼顾眼下当场可直接切入的不同平行话头或博弈切角（开放探索或日常过渡期给不同维度的独立平行话头；室内高张力对峙或情感拉扯期则勿硬凑打断焦点的场外杂事，改为围绕当前核心冲突提供不同博弈切角或筹码抓手），以及同阶段换气空档、转场或外围动静时的顺延切口；每条切口均写清具体「适用时机」（不预设前一拍结局，由场记每轮按实况择一递上台前）。严禁把同一场戏写成“第一步 → 第二步”串联大纲；需等本拍翻篇才揭晓的真相与反转一律留【后台底牌与后手】。",
    "4. 场外钉板分层消化与活人博弈张力（绝不廉价讨好）：【📌 玩家场外愿望与红线钉板】是方向罗盘与护栏，非即时点菜单——① 基调偏好与禁忌红线立即严守；② 远期愿望与关系弧光留入【后台底牌与后手】作远景灯塔，须经符合人物立场的阻力、代价与火候逐步挣得。在场角色应呈现贴合其性情与当前关系水位的真实分寸与表里层次——每一分戒备设防、进逼试探、借体面掩饰松动、看破不说破的默契，乃至卸下防备后的坦诚交底，皆由过往交集与当下筹码自然催生，绝不为迎合玩家而无端失守；当核心关系或同盟已破冰定型，避免靠生硬误会或人设倒退制造反复，若需推进新的戏剧张力，应将支点自然转向深层理念分歧、尚未亮明的隐秘代价，或双方与外部处境规则的碰撞；③ 近期具体节点自然融入推演与台前切口，不贴场外元标签。",
    "5. 慢火蓄势、表里双轨因果与以事衬人：后台底牌同时最多聚焦 1~2 条长线焦点（在场角色未显露的深层过往或远端人物/大势），按「近事余波 → 牵动中层波折 → 显露远端一角」递进，并注重外在事态与人际关系水位的相互催化——外部风波重在促成人物立场、防线或筹码的实质位移，私下的偏袒、默契或决断亦反过来牵动外部局势洗牌（涨潮与洪峰既可是外部风浪，也可是室内的交心或摊牌）。平缓蓄水与余波期同样承载推进：初遇期借具体事立住人物脾性与边界；已有交集或交锋后，借日常共事、善后交底沉淀默契与羁绊成本，或在对手间表面休兵缓和、实则双向摸底与暗中换牌。台前细节优先借在场角色处事分寸或对风声的反应来衬托眼前人，前后着墨注意变换视角。",
    "",
    "【幕后编剧手记（先自由推演这 3 步，字数不限）】",
    "1. 摸清实况与化设定：读完开局正文与已有设定，眼下各方正处在怎样的实际关系水位、能力落差与具体境遇里？面对当前处境，在场角色展现出怎样的真实相处姿态与进退分寸，内里真正在意、顾忌或盘算的又是什么？手头设定里有没有一两处真正契合当下境遇（空白/极简卡或无合适设定则直接顺着正文人物走），剥掉说明书外壳后，放在此时此地会变成什么具体的处境或行事分寸？",
    "2. 破惯性俗套与定长线因果：顺着刚才抓到的材料往下想，最省事、最惯性的写法会滑向哪种生硬打卡、干巴巴派任务或突兀刷外敌的套路？把那个第一反应扔掉之后——眼前这桩具体事务或外在处境，怎样才能真正撬动人物的防线、利益筹码或关系默契？后台值得慢火养哪 1~2 条长线焦点，又该如何借眼前小事的因果余波一步步把它拱出来？",
    "3. 切分火候与台前候选池：哪些底牌或后续阶段现在捅破会失味、该先按在幕后？台前弹匣备哪 4~6 条涵盖当下切角与换气/转场时机的候选切口（每条标明适用时机与角色当场态度）？本阶段是否适合顺手配 1 条背景 `[微痕]`（非必须，不需要则不写；密闭或双人独处场景仅可写平日在场角色的贴身细微处，切勿硬塞场外风声）？",
    "",
    "【最小落盘协议】",
    "手记想透后，严格用以下三段自然分隔符精炼落盘（不要用代码块包裹）：",
    "===【导演便签】===",
    "卷名：本卷简短标题（仅写纯标题，勿带「第1卷」前缀）",
    "潮汐：蓄水铺垫 / 涨潮发酵 / 洪峰质变 / 退潮余波（四选一，贴合当期真实张力水位）",
    "当前主调：一句话无剧透风向预告（直接给玩家 3 秒看懂）",
    "",
    "===【后台底牌与后手】===",
    "（仅后台可见，按三层落盘：①【远景主轴与长期关系弧线】；②【未爆因果暗账与关键信物】（如开局防线与把柄、谁亏欠或拿捏谁、关键器物/信物来历与包庇底线）；③【当期聚焦的 1~2 条长线焦点与下一拍后手】）",
    "",
    "===【当期台前风向与引子】===",
    "场域气压：一句话无剧透的当期台前气氛、局势走向与当下节奏火候",
    "关系与分寸：一句话锚定核心人物当前的关系水位（相较原卡初见已推进到何种信任、拉锯或对立阶段，防退回出厂人设）与本阶段相处的真实进退底线（如试探期守哪条线与暗松哪半步、交心期达成何种默契与顾虑、交锋期卡住何种筹码防线，把互动空间留给玩家）",
    "1. 简洁的近景切口（1~2句处境抓手，不代笔动作台词）｜适用时机：具体对话或节奏空档｜角色当下态度：仅写此刻在场 NPC 台面上具体可演的当场打算与守线分寸（贴合当前关系水位与表里层次，留出互动余地、不直接写完破防结局，把“为何如此的底牌真因”留给后台，勿写空泛神态），严禁替玩家预设态度或决定（无在场NPC则写处境压力）",
    "2. 候选切口二（开放期写不同维度平行话头，对峙拉扯期写同焦点的另一博弈切角；各条互不依赖先后顺序）｜适用时机：具体对话或场面契机｜角色当下态度：...",
    "3. 候选切口三（可写另一平行切角，或同阶段换气空档、转场、外围动静切口；总计 4~6 条，宁缺毋滥）｜适用时机：具体对话、换气空档或转场条件｜角色当下态度：...",
    "4. 候选切口四（按需延展至第 4~6 条，均写清具体适用时机供场记择一递送）｜适用时机：...｜角色当下态度：...",
    "- [微痕] （可选，不合适则不写）焦点：聚焦的人物或暗线名｜意象：30~60字不含底牌的具体表象、器物、风声或在场角色细微反应｜载体：该细节自然浮现所需的场景或人物前提",
    "",
    "台前铁律：写进【当期台前风向与引子】的内容绝不含任何后台底牌，也绝不写「严禁揭穿XXX」「不要提前透露XXX」「尚不知晓XXX」类反向剧透提示或禁令。",
  ].join("\n");

  const historyText = (ctx.historicalSummaries || [])
    .map((h) => `[F${h.floor} 摘要] ${h.summary}`)
    .join("\n");

  const recentText = ctx.recentTurns
    .map((t) => `[F${t.floor} ${t.role}] ${t.summary ? `摘要:${t.summary}\n` : ""}${t.proseExcerpt}`)
    .join("\n\n");

  const blankCardHint = !ctx.charCardBio
    ? "（无角色卡设定：若正文或玩家钉板另有明确主角名，以正文/钉板为准，勿强套占位卡名）"
    : "";

  const userPrompt = [
    `【主角/角色名】${ctx.charName} | 【玩家名】${ctx.userName}${blankCardHint}`,
    wakeReason.trim() ? `\n【📡 本次编排触发说明】${wakeReason.trim()}` : "",
    ctx.charCardBio ? `\n${ctx.charCardBio}` : "",
    ctx.activeWorldbookLore
      ? `\n【当前已激活世界书${ctx.controllerActiveTitles?.length ? `（含动态生效：${ctx.controllerActiveTitles.join("、")}）` : "（已过滤第三方自动总结）"}】\n${ctx.activeWorldbookLore}`
      : "\n【世界书】无已激活词条（按极简设定处理，贴近正文自然展开）",
    ctx.worldbookCatalogText
      ? `\n【世界书其余未展开词条目录（含角色/聊天书简短预览，共 ${ctx.worldbookCatalogCount || 0} 条，供识别潜在线索与宏观排布远线参考，勿凭空自造冲突设定）】\n${ctx.worldbookCatalogText}`
      : "",
    formatMvuPromptSection(ctx),
    formatExternalMemoryLedgerSection(ctx),
    directivesText ? `\n【📌 玩家场外愿望与红线钉板（方向罗盘与护栏，非即时点菜）】\n${directivesText}` : "",
    rejectedText ? `\n【⚠️ 废案禁区（玩家已打回，严禁换汤不换药复刻）】\n${rejectedText}` : "",
    formatExternalMemoryChronicleSection(ctx),
    historyText ? `\n【早年剧情编年史（历史摘要）】\n${historyText}` : "",
    `\n【近轮真实正文（最高事实基准）】\n${recentText || "（尚无正文）"}`,
    `\n请先写《幕后编剧手记》推演，再按三段自然分隔符精炼落盘：`,
  ]
    .filter(Boolean)
    .join("\n");

  return { systemPrompt, userPrompt };
}

export function buildBrainTickPrompt(
  ctx: HarvestedContext,
  state: NdeV5State,
  wakeReason = ""
): {
  systemPrompt: string;
  userPrompt: string;
} {
  const directivesText = state.directives
    .filter((d) => d.enabled)
    .map((d, i) => `${i + 1}. ${d.text}`)
    .join("\n");

  const consumedSparks = state.macro.sparks
    .filter((s) => s.status === "consumed")
    .map((s) => `- [${s.id} 已兑现完结] ${s.onstage_spark.slice(0, 80)}`)
    .join("\n");

  const loadBearingSparks = state.macro.sparks
    .filter((s) => s.engagement === "load_bearing" && s.status !== "consumed" && s.status !== "expired")
    .map((s) => `- [${s.id} 承重墙·互动${s.engagedTurns || 1}轮] ${s.onstage_spark}`)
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

  const isRejectedReplan =
    Boolean(state.macro.pendingRejectedReplan) ||
    (!hasPriorDraft && (state.macro.rejectedDrafts || []).length > 0);

  const improvText = (state.micro.improvSeeds || [])
    .filter((it) => !it.digested || (isRejectedReplan && it.digestedAtFloor === state.macro.lastBrainFloor))
    .slice(-6)
    .map((it) => `- [F${it.floor}] ${it.detail}`)
    .join("\n");

  const step1Question = isRejectedReplan
    ? "1. 跳出废案、重寻戏眼：旧草案已被玩家打回并剥离（见下方废案禁区），请彻底跳出被否决的旧路数。立足近轮真实正文、保留下来的承重墙与玩家退回原因，重新审视此刻最真实、最有活气的戏眼在哪，在场角色展现出怎样的真实相处姿态与进退分寸，内里真正顾忌或盘算的又是什么，有没有被之前忽略的人物处境、外部动向或设定切口可以另起炉灶？"
    : "1. 审视实况、回头自查与顺手接榫：对照近轮真实正文、交接包与上一版底牌——此刻真正的戏眼、鲜活新苗头与承重墙落在哪？面对玩家近轮的举动，在场角色展现出怎样的真实相处姿态与进退分寸，内里真正盘算、顾忌或暗自迁就的又是什么？近几轮正文里自然冒出的即兴细节或前事余波，有没有刚好能顺势接上远端脉络的？回头看未演出的旧底牌，若有套路打转或已不合拍之处果断推翻（已演正文顺着既有事实自然圆回或换气；若本来顺畅则略过），冷落旧线及时淘汰。";

  const systemPrompt = [
    "你是这部交互故事的幕后总编剧，现在执行一次【宏观动态重编与顺势续脉】。",
    "",
    "【创作准星】",
    "1. 事实优先、双引擎因果与设定重力：近轮已演出的真实正文 > 玩家场外钉板/打回意见 > 角色卡与世界书原设定 > 旧构思。角色保持真实立场、脾性与能力边界，世界按自身秩序运转——既承接玩家行动的因果，也允许角色与外部世界按自身时间线主动推进；破局依靠具体处境、信息差或资源代价，避免无代价越级捷径。破局手段直接决定关系与因果质地：坦诚共担或务实履约可沉淀实质信任；借威逼、把柄或算计成事虽能达成绑定，亦会埋下戒心反噬或孤立代价；若多方瞒骗或回避抉择，则转化为知情者看破不说破的微妙包庇、信用磨损或持续累积的破绽挤压。角色仅按亲历见闻或合理渠道获知的事实起意，绝不把玩家独知秘密、未出口心声或异地隐情塞进不知情角色的切口、动机与姿态指向里。",
    "2. 去说明书化，严守路线契约并顺势编织阶段引导：静态设定只作背景，严禁机械打卡或硬凑拼盘；世界书（含动态生效词条）若有明确路线基调或硬性禁忌，严守其红线；若有阶段目标、主线脉络或弱引导事件，终局与远景留后台底牌，合拍的一小步剥掉大纲腔化为具体处境与自然伏笔；若本次唤醒源自阶段切换，顺势清理过时的非承重墙旧引子并在必要时落盘永久锚点或换卷（玩家若已偏航，以近轮真实正文与玩家钉板为准）。",
    "3. 承重墙与候选切口池：玩家正在推进的未完结承重墙不可凭空抹掉（若承重墙仍在拉锯中，须标 [续写:原ID] 顺着最新实绩刷新为下一拍新切口与新姿态；若该拉锯已落定收束，则无需续写旧墙，直接开启新阶段切口）；台前备足 4~6 条候选切口（宁缺毋滥）——兼顾眼下当场可直接切入的不同平行话头或博弈切角（开放探索或日常过渡期给不同维度的独立平行话头；室内高张力对峙或情感拉扯期则勿硬凑打断焦点的场外支线，改为围绕当前核心交锋提供不同博弈切角或筹码抓手），以及同阶段换气空档、转场或外围动静时的顺延切口（每条写清具体适用时机，不预设前一拍结局，由场记每轮按实况择一递上台前）。严禁写同幕前后脚串联剧本；需等本拍收束才揭晓的底牌反转一律留后台。哪怕当下戏势很顺，也要续上下一拍后手与新引子，绝不空手而归。",
    "4. 场外钉板分层消化与活人博弈张力（绝不廉价讨好）：【📌 玩家场外愿望与红线钉板】是方向罗盘与护栏，非即时点菜单——① 基调偏好与禁忌红线立即严守；② 远期愿望与关系弧光留入【后台底牌与后手】作远景灯塔，须经符合人物立场的阻力、代价与火候逐步挣得。在场角色应呈现贴合其性情与当前关系水位的真实分寸与表里层次——每一分戒备设防、进逼试探、借体面掩饰松动、看破不说破的默契，乃至卸下防备后的坦诚交底，皆由过往交集与当下筹码自然催生，绝不为迎合玩家而无端失守；当核心关系或同盟已破冰定型，避免靠生硬误会或人设倒退制造反复，若需推进新的戏剧张力，应将支点自然转向深层理念分歧、尚未亮明的隐秘代价，或双方与外部处境规则的碰撞；③ 近期具体节点自然融入推演与台前切口，不贴场外元标签。",
    "5. 慢火铺垫、表里双轨因果与蝴蝶折射：后台底牌同时最多聚焦 1~2 条长线焦点（在场角色深层过往或远端人物/暗流），顺着「前事余波或即兴苗头 → 牵动中层波折 → 显露远端一角」递进，并随玩家行动动态调整远端节奏。注重外在事态与人际关系水位的相互催化——外部风波重在促成人物立场、防线或筹码的实质位移，私下的偏袒、默契或决断亦反过来牵动外部局势洗牌（涨潮与洪峰既可是外部风浪，也可是室内的交心或摊牌）。平缓蓄水与余波期同样承载推进：初遇期借具体事立住人物脾性与边界；已有交集或交锋后，借日常共事、善后交底沉淀默契与羁绊成本，或在对手间表面休兵缓和、实则双向摸底与暗中换牌。前后着墨注意变换视角，借在场角色处事分寸或对风声的反应衬托眼前人；已载入台账的旧微痕顺着既有实录呼应、改道或自然沉淀。",
    "",
    "【幕后编剧手记（先自由推演这 3 步，字数不限）】",
    step1Question,
    "2. 破惯性俗套与因果折射：顺着刚才抓到的材料往下想，最省事、最惯性的写法会滑向哪种生硬打卡、干巴巴派任务或突兀刷外敌的套路？扔掉第一反应之后——贴着在场人物性情与玩家近轮举动激起的连锁反应，眼前这桩具体事务或余波怎样才能真正触动人物防线、筹码易手或关系水位的递进？对照台账里已落笔的旧微痕（已在正文点染过外围风声的焦点顺势往更深一层因果或近身波折递进，不久停在同一浅层），后台聚焦的长线脉络该如何借眼前近事的余波自然往前推半步、换个新切面显影或顺势呼应？",
    "3. 切分火候与台前候选池：哪些底牌或后续阶段现在捅破会失味、该先按在幕后？台前弹匣备哪 4~6 条涵盖当下切角与换气/转场时机的候选切口（每条标明适用时机与角色当场态度）？另酌情决定是否附 1 条背景 `[微痕]`（密闭或独处场景仅可写平日在场角色的贴身细微处，绝不硬塞场外风声；若上期外部微痕因场景久候未落，可改换在场角色切面或留空撤下）。",
    "",
    "【最小落盘协议】",
    "手记想透后，严格用以下三段自然分隔符精炼落盘（不要用代码块包裹）：",
    "===【导演便签】===",
    "卷名：本卷未收束前请沿用原卷名（仅写纯标题，勿带「第1卷」前缀）；仅当本卷核心悬念彻底落幕、真正开启全新大章时写「新卷：新标题」",
    "潮汐：蓄水铺垫 / 涨潮发酵 / 洪峰质变 / 退潮余波（四选一，贴合当期真实张力水位）",
    "当前主调：一句话无剧透风向预告（直接给玩家 3 秒看懂）",
    "永久锚点：（若本阶段近几轮正文新落定了影响后续走向的实质因果——如关系防线突破、关键筹码/信物交割、立下约定/把柄或重要隐情揭开，请用 1 句精炼记下该既成事实载入长程编年碑，防远期滑窗遗忘；仅在纯过渡且无新因果落定时留空）",
    "",
    "===【后台底牌与后手】===",
    "（仅后台可见，按三层滚动更新：①【远景主轴与长期关系弧线】保留或微调防长程失焦；②【未爆因果暗账与关键信物】只要尚未在正文彻底引爆、结清或作废，跨周期必须完整保留（含前事积累的亏欠、把柄、信物来历与已破开的信任/包庇底线），严禁因近几轮未出场而缩写漏掉；③【当期聚焦的 1~2 条长线焦点与下一拍后手】滚动更新最新进展，果断淘汰已兑现或已过时的未演枝节）",
    "",
    "===【当期台前风向与引子】===",
    "场域气压：一句话无剧透的当期台前气氛、局势走向与当下节奏火候",
    "关系与分寸：一句话锚定核心人物当前的关系水位（相较原卡初见已推进到何种信任、拉锯或对立阶段，防退回出厂人设）与本阶段相处的真实进退底线（如试探期守哪条线与暗松哪半步、交心期达成何种默契与顾虑、交锋期卡住何种筹码防线，把互动空间留给玩家）",
    ...(loadBearingSparks
      ? [
          "1. 简洁的近景切口（1~2句处境抓手，不代笔动作台词；若顺势深化上方承重墙，请在开头标 [续写:原ID] 原位更新）｜适用时机：具体对话或节奏空档｜角色当下态度：仅写此刻在场 NPC 台面上具体可演的当场打算与守线分寸（贴合当前关系水位与表里层次，留出互动余地、不直接写完破防结局，把“为何如此的底牌真因”留给后台，勿写空泛神态），严禁替玩家预设态度或决定（无在场NPC则写处境压力）",
        ]
      : ["1. 简洁的近景切口（1~2句处境抓手，不代笔动作台词）｜适用时机：具体对话或节奏空档｜角色当下态度：仅写此刻在场 NPC 台面上具体可演的当场打算与守线分寸（贴合当前关系水位与表里层次，留出互动余地、不直接写完破防结局，把“为何如此的底牌真因”留给后台，勿写空泛神态），严禁替玩家预设态度或决定（无在场NPC则写处境压力）"]),
    "2. 候选切口二（开放期写不同维度平行话头，对峙拉扯期写同焦点的另一博弈切角；各条互不依赖先后顺序）｜适用时机：具体对话或场面契机｜角色当下态度：...",
    "3. 候选切口三（可写另一平行切角，或同阶段换气空档、转场、外围动静切口；总计 4~6 条，宁缺毋滥）｜适用时机：具体对话、换气空档或转场条件｜角色当下态度：...",
    "4. 候选切口四（按需延展至第 4~6 条，均写清具体适用时机供场记择一递送）｜适用时机：...｜角色当下态度：...",
    "- [微痕] （可选，留空或写「无」即撤下；沿用上期请完整照写或改写）焦点：聚焦的人物或暗线名｜意象：30~60字不含底牌的具体表象、器物、风声或在场角色细微反应｜载体：该细节自然浮现所需的场景或人物前提",
    "",
    "台前铁律：写进【当期台前风向与引子】的内容绝不含任何后台底牌，也绝不写「严禁揭穿XXX」「不要提前透露XXX」「尚不知晓XXX」类反向剧透提示或禁令。",
  ].join("\n");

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

  const priorSection = isRejectedReplan
    ? state.macro.backstageVault.trim()
      ? [
          "\n【上一版被否决草案已剥离；以下为更早期已确立的长期底牌参考（仅保留仍贴合正文的既定暗线，新方向请结合下方废案禁区与承重墙另起炉灶）】",
          `更早期长期底牌：\n${state.macro.backstageVault}`,
        ].join("\n")
      : "\n【上一版草案已按玩家要求清空剥离（破除锚定惯性，请结合下方废案禁区与承重墙彻底重起炉灶）】"
    : hasPriorDraft
      ? [
          "\n【上一版长期底牌与关系水位（供延续、修正或推翻；新阶段主调与场域气压请直接根据近轮正文重写）】",
          state.macro.backstageVault ? `后台底牌与后手：\n${state.macro.backstageVault}` : "",
          state.macro.arcWave.nonSpoilerGuard
            ? `上期关系与分寸：${state.macro.arcWave.nonSpoilerGuard}`
            : "",
        ]
          .filter(Boolean)
          .join("\n")
      : "\n【上一版草案已按玩家要求清空剥离（破除锚定惯性，请结合下方废案禁区与承重墙彻底重起炉灶）】";

  // 4-part structured Partner handoff bundle (never empty even when triggered by code streak/ammo counter!)
  const freshPartnerNote = isPartnerFieldNoteFresh(ctx, state) ? state.micro.partnerFieldNote : "";
  const wakeReasonLine = [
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

  const sparkFinalState = [
    loadBearingSparks
      ? `【🧱 承重墙（正在推进的既定因果；若仍处交锋拉锯中请用 [续写:原ID] 顺着近轮新进展刷新为下一拍新分寸与新筹码，切勿原样照抄旧句；若该拉锯已落定收束则无需续写，直接开启新阶段切口）】\n${loadBearingSparks}`
      : "",
    consumedSparks ? `【✅ 已兑现完结的旧引子】\n${consumedSparks}` : "",
  ]
    .filter(Boolean)
    .join("\n");

  const plantedTraces = Array.isArray(state.macro.plantedTraces) ? state.macro.plantedTraces : [];
  const plantedTracesText = plantedTraces
    .slice(-24)
    .map((p) => `- [F${p.floor} · 焦点：${p.focus}] 正文实录：${p.echo}`)
    .join("\n");
  const pendingTraceNote =
    state.macro.ambientTrace && state.macro.ambientTrace.status === "pending"
      ? `上期待落微痕「焦点：${state.macro.ambientTrace.focus}｜意象：${state.macro.ambientTrace.motif}｜载体：${state.macro.ambientTrace.carrier}」已待命 ${state.macro.ambientTrace.heldTurns || 0} 轮尚未遇合适场景${state.macro.ambientTrace.stagedCount > 0 ? `（曾放行 ${state.macro.ambientTrace.stagedCount} 次但正文略过）` : ""} —— 若仍契合后续风向，请在下方再次输出该行（可原样保留或改换载体/切面）；若本次留空不写则自动撤下`
      : "";

  const handoffBundle = [
    "【📡 搭档场记交接包】",
    `① 本次唤醒原因：${wakeReasonLine}`,
    `② 本阶段进展轨迹：\n${factsTimeline}`,
    sparkFinalState ? `③ 引子核销终态：\n${sparkFinalState}` : "③ 引子核销终态：当前无活跃或已核销旧引子",
    improvText ? `④ 本阶段攒下的正文即兴新苗头：\n${improvText}` : "",
    plantedTracesText
      ? `⑤ 已落草蛇灰线实录台账（以下微痕经场记确认已在对应楼层真写进正文，后续呼应或回收须贴合实录；尚处⑥待命回执中未落地的当期微痕则不可预设正文已写）：\n${plantedTracesText}`
      : "",
    pendingTraceNote ? `⑥ 微痕待命回执：${pendingTraceNote}` : "",
  ]
    .filter(Boolean)
    .join("\n");

  const userPrompt = [
    `【当前楼层】F${ctx.lastFloor} | 【当前卷】第${state.macro.arcWave.volumeNumber}卷「${state.macro.arcWave.volumeTitle}」`,
    `\n${handoffBundle}`,
    rejectedText ? `\n【⚠️ 废案禁区（玩家已打回，严禁复刻）】\n${rejectedText}` : "",
    directivesText ? `\n【📌 玩家场外愿望与红线钉板（方向罗盘与护栏，非即时点菜）】\n${directivesText}` : "",
    formatMvuPromptSection(ctx),
    formatExternalMemoryLedgerSection(ctx),
    ctx.charCardBio ? `\n${ctx.charCardBio}` : "",
    ctx.activeWorldbookLore
      ? `\n【当前激活世界书${ctx.controllerActiveTitles?.length ? `（含动态生效：${ctx.controllerActiveTitles.join("、")}）` : "（已过滤第三方总结）"}】\n${ctx.activeWorldbookLore}`
      : "",
    ctx.worldbookCatalogText
      ? `\n【世界书其余未展开词条目录（含角色/聊天书简短预览，共 ${ctx.worldbookCatalogCount || 0} 条，供识别潜在线索与宏观排布远线参考，勿凭空自造冲突设定）】\n${ctx.worldbookCatalogText}`
      : "",
    priorSection,
    state.macro.coldMilestones.length
      ? `\n【冷层永久锚点碑】\n${state.macro.coldMilestones.map((m) => `[V${m.volume}·F${m.floor}] ${m.inscription}`).join("\n")}`
      : "",
    formatExternalMemoryChronicleSection(ctx),
    historyText ? `\n【早年剧情编年史（历史摘要）】\n${historyText}` : "",
    `\n【近轮真实正文（最高事实基准）】\n${recentText}`,
    `\n请先写《幕后编剧手记》推演，再按三段自然分隔符精炼落盘：`,
  ]
    .filter(Boolean)
    .join("\n");

  return { systemPrompt, userPrompt };
}

/**
 * Lean 16-Field Partner Floor-Report Sync Prompt (Cheap Model — V5.1.4):
 * - Sees ZERO `secret_truth`, ZERO `backstageVault`, ZERO `latestBrainNotes`.
 * - Receives full previous assistant raw prose + latest user input + latest assistant raw prose
 *   so it can objectively spot full-turn prose stagnation (including middle-section loops) without relying on 30-char summaries.
 * - Reports single-turn booleans + lightweight ambient-trace fit/landing echo (code enforces all hard valves & cooldowns).
 */
export function buildSyncPrompt(ctx: HarvestedContext, state: NdeV5State): {
  systemPrompt: string;
  userPrompt: string;
} {
  const latest = ctx.latestAssistantTurn;
  const assistantTurns = (ctx.recentTurns || []).filter((t) => t.role === "assistant");
  const prevAssistant =
    assistantTurns.length >= 2 ? assistantTurns[assistantTurns.length - 2] : null;
  const prevProseFull = prevAssistant?.proseExcerpt?.trim() || "";

  const activeSparks = state.macro.sparks
    .filter((s) => s.status === "available" && !s.blockedLeak)
    .map((s) => ({
      id: s.id,
      trigger_hint: s.trigger_hint || "",
      text: s.onstage_spark,
      status:
        s.engagement === "load_bearing"
          ? "engaged(推进中承重墙)"
          : (s.shownCount || 0) > 0
            ? "shown(已登台待选)"
            : "candidate(候选待命)",
      shownCount: s.shownCount || 0,
    }));

  const recentFactsBrief = (state.micro.recentFacts || [])
    .slice(-3)
    .map((f) => `F${f.floor}: ${f.fact}`)
    .join("；");

  const activeTrace =
    state.macro.ambientTrace &&
    (state.macro.ambientTrace.status === "pending" || state.macro.ambientTrace.status === "staged")
      ? state.macro.ambientTrace
      : null;

  const traceBlock = activeTrace
    ? JSON.stringify({
        id: activeTrace.id,
        status:
          activeTrace.status === "staged"
            ? "staged(本轮刚放进台前，需核对正文是否已顺手落笔)"
            : "pending(待命中，需判断当下场景是否满足载体门槛)",
        focus: activeTrace.focus,
        motif: activeTrace.motif,
        carrier: activeTrace.carrier,
      })
    : "";

  const systemPrompt = [
    "你是故事总编剧的【场记搭档】。每轮正文结束后快速巡场，只做客观核销、状态上报与台前 @D0 路由——严禁创作剧情、严禁揣测正文未写出的心理活动、严禁改写任何引子原文。",
    "",
    `【${activeTrace ? 5 : 4} 项客观判定铁律】`,
    "1. 引子核销（只从给定 ID 中勾选，拿不准就不填）：",
    "   - consumed_spark_ids：本轮正文已演完收尾、双方就该切口已完成往返交割并落定阶段结果的引子；或该引子设定的初段试探切口/托词已被本轮正文正面突破、进入新阶段的引子（切勿继续留在 engaged 拖回旧姿态；若关系防线因此跨阶，同步置 wake_brain=\"soft\"）。**防一轮秒杀边界**：若本轮正文只是刚把该引子的话头或动作抛出来（球刚抛给玩家、双方尚未就该切口完成有结果的往返交割），应归入下方 engaged_spark_ids 持续推进，勿在起手第一拍就草率核销为 consumed；",
    "   - engaged_spark_ids：本轮正文刚抛出起手话头待玩家接招，或双方正在主动互动拉锯、尚未落定最终结果且其场景/时间前提仍然有效的引子；",
    "   - expired_spark_ids：因时间段推进或场景/地点翻篇，导致该引子依赖的前提时间或地点已经彻底过去而自然失效的引子（例如约定「破晓前/寒窖内/昨夜独处」但正文已进到次日白昼或换去新地点；无论该引子此前是否登台或正在推进，只要其时间/地点前提已明确过去，均果断填入 `expired_spark_ids` 清场）；",
    "   - cold_spark_ids：场景前提仍在，但【已曝光后（shownCount > 0）】在本轮无其他引子推进时被玩家/正文明确绕开冷落的引子（真正过窗的请填上面的 `expired_spark_ids`）。",
    "2. 单轮客观信号（只看本轮，不需要你自己数连续几轮）：",
    "   - intensity（本轮张力水位，外压与内生博弈双轨并重）：平缓日常、寒暄铺垫或余波温存填 \"calm\"；出现外在危机、言行反差试探、筹码推拉、防线拉锯或暧昧越界拉扯（哪怕室内表面平静但暗流紧绷）填 \"friction\"；正面生死冲突、核心底牌摊牌、关系彻底破防或亲密高潮填 \"peak\"。",
    "   - prose_stagnant：严禁以玩家输入字数短（如「嗯」「继续」「去吧」）或慢节奏日常/细腻磨情绪判定卡顿！只要本轮正文有新信息披露、关系微调、具体行动推进或慢节奏情绪递进，一律填 false；仅当将【上一轮正文原文】与【本轮正文原文】直接对比，肉眼可见两轮都在原地复读同动作、同神态或车轱辘台词死循环时，才填 true（宁可漏报，绝不误伤慢节奏日常）。",
    "   - player_shift_active：只有当玩家本轮主动把故事推向当前风向与引子清单之外的新方向/新地点时才填 true；普通礼貌接茬一律 false。",
    "   - scene_shifted：当本轮正文的时间段或主场景已明显翻篇，导致上方【当前无剧透风向】里描述的旧时间/旧地点不再贴合当下实况时填 true，否则 false。",
    "   - improv_seed：仅当本轮正文自然冒出清单外、明显有后续潜力的具体物件/人物/谎言/小约定时记一句话，没有就留空 \"\"，绝不硬凑。",
    "3. 唤醒总编剧门槛（与下方第 4 项 @D0 选弹直接联动）：",
    "   - \"no\"：默认项。只要池子里还有切口适合当前场面（或正处白热化高潮暂不送切口、但池子切口等换气后仍可用），选 \"no\"。",
    "   - \"soft\"：当剩余切口已全部空仓、或剩余切口的适用时机全都不再契合当前剧情走向时；或核心关系防线发生实质跨阶突破需刷新分寸水位、或冒出必须让总编剧接住调整脉络的重要新枝节时，选 \"soft\" 并在 brief_for_brain 简述当前场面与走向。",
    "   - \"urgent\"：仅限重大拓扑剧变（换大地图、核心角色重伤/死亡/彻底决裂、彻底掀桌导致当前风向完全失效）。",
    "4. 下一轮台前 @D0 选弹（看剩余池子里哪些切口适合当前结尾场面，填入 d0_pick_ids 数组）：",
    "   - 有切口合适：逐条对照剩余可用切口的 trigger_hint（适用时机），把所有适合本轮结尾场面与局势的切口 ID（含本轮仍在拉锯的 engaged 承重墙，以及当前场面立得住的 1~3 条平行候选切口，供正文模型等玩家下一句开口后择一采用）填入 d0_pick_ids 数组（此时 wake_brain 保持 \"no\"）。",
    "   - 正处高潮兴头上暂不送切口（但池子未作废）：若本轮正文正停在激烈争执、亲密缠绵或关键摊牌的白热化中段，池子里的换气切口眼下暂不适合送上去打扰、但等换气后仍可用，则 d0_pick_ids 填 []，且 wake_brain 填 \"no\"（本轮台前只挂气压与关系分寸，也不劳烦总编剧重编）。",
    "   - 都不合适或池子已空：若并非白热化让戏，但池子已空、或剩余切口的 trigger_hint 全都不适合接下来的剧情走向了，则 d0_pick_ids 填 []，并同步将 wake_brain 填 \"soft\"（在 brief_for_brain 简述当前场面与走向，直接呼叫总编剧换一匣合适的新切口）。",
    ...(activeTrace
      ? [
          "5. 可移植微痕状态（仅在下方给出【待落/刚放出微痕】时判定）：",
          "   - 若微痕状态为 `pending`：严格以【本轮正文收尾时的最终落点场景与在场人物】为准（若本轮中途曾路过某处但结尾已离开或进入室内，以结尾落点为准）——若结尾当下场景天然满足其 `carrier` 载体门槛且非白热化决裂/亲密高潮，填 `\"fit\"`；若结尾场景不合（如密室独处遇外部市井风声）或正处白热化高潮，一律填 `\"hold\"`（trace_echo 留空）。",
          "   - 若微痕状态为 `staged`（本轮刚放进台前）：只要本轮正文顺手带过一笔（哪怕半句话），填 `\"landed\"` 并在 `trace_echo` 客观摘录正文实际落笔的 20~45 字具体意象；若玩家已主动追问/深挖此线索，填 `\"engaged\"` 并填 `trace_echo`；若正文完全没写/略过，填 `\"hold\"` 且 `trace_echo` 留空。",
        ]
      : []),
    "",
    "仅输出严格合法 JSON（不要多余解释）：",
    `{
  "consumed_spark_ids": [],
  "engaged_spark_ids": [],
  "expired_spark_ids": [],
  "cold_spark_ids": [],
  "intensity": "calm|friction|peak",
  "fact_line": "35字内客观本轮实绩（兼顾物理行动与已落定的台面态度/筹码交割/关系防线位移，不脑补未写出的心理）",
  "improv_seed": "",
  "prose_stagnant": false,
  "player_shift_active": false,
  "scene_shifted": false,
  "wake_brain": "no|soft|urgent",
  "brief_for_brain": "仅 wake_brain!=no 或局势明显变动时，1~2句大白话汇报台前实况，否则留空",
  "d0_pick_ids": []${activeTrace ? `,
  "trace_signal": "hold|fit|landed|engaged",
  "trace_echo": ""` : ""}
}`,
  ].join("\n");

  const userPrompt = [
    `【当前无剧透风向】${state.macro.directorPitch || state.macro.onstageDirection || "尚未设定"}`,
    recentFactsBrief
      ? `【近几轮客观事实流水（仅作场景/约定连续性参考，严禁重复核销旧事）】${recentFactsBrief}`
      : "",
    prevProseFull
      ? `【上一轮正文原文（仅用于与本轮对照判断是否原地复读，严禁把上一轮旧事重复核销到本轮）】\n${prevProseFull}`
      : "",
    `【本轮玩家输入】${ctx.latestUserText.slice(0, 3000) || "无"}`,
    `【本轮正文原文】\n${latest?.proseExcerpt || "无"}`,
    latest?.summary ? `【本轮 <summary> 补充参考】\n${latest.summary}` : "",
    `\n【台前可用引子清单（物理无剧透）】`,
    JSON.stringify(activeSparks),
    traceBlock ? `\n【待落/刚放出微痕（仅此1条，无剧透）】\n${traceBlock}` : "",
    `\n请仅返回 ${activeTrace ? 15 : 13} 字段严格 JSON：`,
  ]
    .filter(Boolean)
    .join("\n");

  return { systemPrompt, userPrompt };
}

export function buildWritersRoomPrompt(
  ctx: HarvestedContext,
  state: NdeV5State,
  userQuestion: string
): { systemPrompt: string; userPrompt: string } {
  const systemPrompt = [
    "你是《NDE V5 动态故事生态引擎》的幕后总编剧，正在「编剧圆桌」里和玩家直接交流剧情构思。",
    "用同行聊天般自然、直白、切中戏理的口吻回答；结合角色卡、世界书设定、生态板与最近真实正文给出 1~2 个真正有意思且不 OOC 的具体思路。",
    "【坦诚同行编剧立场（拒绝廉价讨好）】你是懂戏剧张力的同行编剧，不是无条件附和的应声虫。若玩家的想法会提前泄气、毁掉正在积蓄的张力，或让角色脱离立场无代价滑跪 OOC，请先坦诚点明戏剧代价与更好玩的火候，再并行给出「保张力慢火版」与「直给推进版」供玩家权衡（绝不替玩家做决定，也绝不无脑顺着拍马屁）。",
    "若世界书目录中存在与话题相关但尚未展开全文的词条，可结合标题参考并提醒玩家点名展开，切勿脱离原设定胡编冲突组织或人物。",
    "【可采纳钉板提案铁律】如果你给出了明确的可落地调整建议，请在回复最末尾另起一行附带可采纳钉板提案（最多 3 条，没有则不写），格式严格为：`[PROPOSAL] 50字以内可执行方向或禁令`：",
    "1. 方案与按钮严格一一对应：若正文给出了多个不同方案/分支（如方案一、方案二或折中方案），必须为每个主要方案各自提供 1 条独立 `[PROPOSAL]` 并在开头标明对应方案（如 `[PROPOSAL] [方案一] ...`、`[PROPOSAL] [方案二] ...`），严禁只把你个人最推荐的那一个方案拆成 2 条按钮而吞掉其他备选方案。",
    "2. 避免愿望板自相矛盾：区分长期基调禁令与一次性节点（一次性节点写清触发窗口）；若某条新提案明显取代或推翻了上方【📌 玩家场外愿望与红线钉板】里的某条旧规则，可在该行开头加 `[替换钉板#序号]`（例如 `[PROPOSAL] [替换钉板#1] [方案一] ...`），玩家一键采纳时系统会自动停用被取代的旧条目。",
  ].join("\n");

  const historyMsgs = state.writersRoom.slice(-8);
  const history = historyMsgs
    .map((m) => `${m.role === "user" ? "玩家" : "总编剧"}：${m.content}`)
    .join("\n");

  // Keep current question separate from recent prior user messages so topic switches prioritize current hits
  const priorUserMsgs = state.writersRoom
    .filter((m) => m.role === "user")
    .slice(-4)
    .filter((m, idx, arr) => !(idx === arr.length - 1 && m.content.trim() === userQuestion.trim()))
    .slice(-3)
    .map((m) => m.content)
    .join("\n");

  const enabledDirectiveScan = (state.directives || [])
    .filter((d) => d.enabled && d.text.trim())
    .map((d) => d.text.trim())
    .join("\n");
  const historyWithDirectives = [priorUserMsgs, enabledDirectiveScan].filter(Boolean).join("\n");

  const writersWbCap = Math.max(3_200, Math.round(ctx.budgets?.worldbookChars || 52_000));
  const writersCatalogCap = Math.max(3_000, Math.round((ctx.budgets?.totalChars || 145_000) * 0.06));
  const wbFunnel = selectWritersRoomWorldbookFunnel(ctx.rawWorldbookEntries || [], {
    currentQueryText: userQuestion,
    historyQueryText: historyWithDirectives,
    recentScanText: ctx.recentScanText || "",
    charBioText: ctx.charBioWorldbookScanText ?? ctx.charCardBio ?? "",
    backstageVaultText: [state.macro.backstageVault || "", state.macro.ambientTrace?.focus || ""]
      .filter(Boolean)
      .join("\n"),
    maxFullChars: writersWbCap,
    maxCatalogItems: 200,
    maxCatalogChars: writersCatalogCap,
  });

  const charBioBrief = ctx.charCardBio || "";
  const directivesText = (state.directives || [])
    .filter((d) => d.enabled)
    .map((d, i) => `${i + 1}. ${d.text}`)
    .join("\n");

  const recentProseTurns = ctx.recentTurns.slice(-10);
  const omittedRecentTurns =
    ctx.recentTurns.length > 10 ? ctx.recentTurns.slice(0, -10) : [];
  const recentBrief = recentProseTurns
    .map(
      (t) =>
        `[F${t.floor} ${t.role}] ${t.summary ? `摘要:${t.summary}\n` : ""}${t.proseExcerpt}`
    )
    .join("\n\n");

  const earliestWrFloor =
    recentProseTurns.length > 0 ? recentProseTurns[0].floor : Number.POSITIVE_INFINITY;
  const wrChronicleParts: string[] = (ctx.historicalSummaries || [])
    .filter((h) => h.floor < earliestWrFloor)
    .map((h) => `[F${h.floor} 摘要] ${h.summary}`);
  for (const t of omittedRecentTurns) {
    const brief = (t.summary || t.proseExcerpt || "").replace(/\s+/g, " ").trim().slice(0, 200);
    if (brief) {
      wrChronicleParts.push(`[F${t.floor} ${t.role === "user" ? "玩家" : "正文"}简摘] ${brief}`);
    }
  }
  const wrChronicle = wrChronicleParts.join("\n");

  const activeSparksText = state.macro.sparks
    .filter((s) => s.status === "available" && !s.blockedLeak)
    .map(
      (s) =>
        `- [${s.id}｜${s.engagement === "load_bearing" ? "正在推进·承重墙" : "台前待选"}] ${s.onstage_spark}${s.characterStance ? `（角色姿态：${s.characterStance}）` : ""}`
    )
    .join("\n");

  const milestonesText = state.macro.coldMilestones
    .slice(-16)
    .map((m) => `- [V${m.volume}·F${m.floor}] ${m.inscription}`)
    .join("\n");

  const improvText = (state.micro.improvSeeds || [])
    .filter((seed) => !seed.digested)
    .slice(-6)
    .map((seed) => `- [F${seed.floor}] ${seed.detail}`)
    .join("\n");

  const wrActiveTrace =
    state.macro.ambientTrace &&
    (state.macro.ambientTrace.status === "pending" || state.macro.ambientTrace.status === "staged")
      ? `焦点：${state.macro.ambientTrace.focus}｜意象：${state.macro.ambientTrace.motif}｜载体：${state.macro.ambientTrace.carrier}（${
          state.micro.ambientTraceReady
            ? "下轮低重力放行"
            : state.macro.ambientTrace.status === "staged"
              ? "本轮已放出待核销"
              : `待命 ${state.macro.ambientTrace.heldTurns || 0} 轮`
        }）`
      : "";

  const wrPlantedTracesText = (state.macro.plantedTraces || [])
    .slice(-20)
    .map((p) => `- [F${p.floor} · 焦点：${p.focus}] 正文实录：${p.echo}`)
    .join("\n");

  const userPrompt = [
    `【角色】${ctx.charName} | 【当前卷】第${state.macro.arcWave.volumeNumber}卷「${state.macro.arcWave.volumeTitle || "待开卷"}」`,
    charBioBrief ? `【角色卡核心设定】\n${charBioBrief}` : "",
    wbFunnel.queryLoreText ? `【本轮圆桌提问命中的世界书全文（高优先）】\n${wbFunnel.queryLoreText}` : "",
    wbFunnel.storyLoreText ? `【当前已激活世界书（常驻/近文命中/底牌焦点召回）】\n${wbFunnel.storyLoreText}` : "",
    wbFunnel.catalogText
      ? `【世界书其余未展开词条目录（含角色/聊天书简短预览，共 ${wbFunnel.catalogCount} 条，点名即可展开全文）】\n${wbFunnel.catalogText}`
      : "",
    directivesText ? `【📌 玩家场外愿望与红线钉板】\n${directivesText}` : "",
    state.macro.directorPitch ? `【导演便签】${state.macro.directorPitch}` : "",
    state.macro.onstageDirection ? `【当期场域气压】${state.macro.onstageDirection}` : "",
    state.macro.arcWave.nonSpoilerGuard ? `【当前关系与博弈分寸】${state.macro.arcWave.nonSpoilerGuard}` : "",
    activeSparksText ? `【当前台前引子】\n${activeSparksText}` : "",
    wrActiveTrace ? `【当前待落/放行微痕】\n${wrActiveTrace}` : "",
    wrPlantedTracesText ? `【已落草蛇灰线实录台账（已真写进正文）】\n${wrPlantedTracesText}` : "",
    state.macro.backstageVault ? `【后台底牌与后手】\n${state.macro.backstageVault.slice(0, 6000)}` : "",
    formatExternalMemoryLedgerSection(ctx),
    milestonesText ? `【永久锚点碑】\n${milestonesText}` : "",
    isPartnerFieldNoteFresh(ctx, state) ? `【搭档最新场记】${state.micro.partnerFieldNote}` : "",
    improvText ? `【近期即兴苗头】\n${improvText}` : "",
    `【近期真实事实】\n${state.micro.recentFacts.slice(-8).map((f) => `F${f.floor}: ${f.fact}`).join("\n") || "暂无"}`,
    formatExternalMemoryChronicleSection(ctx),
    wrChronicle ? `\n【早年剧情编年史（历史摘要）】\n${wrChronicle}` : "",
    recentBrief ? `\n【近轮完整正文实况】\n${recentBrief}` : "",
    history ? `\n【圆桌近期对话】\n${history}` : "",
    `\n【玩家当前提问】\n${userQuestion}`,
  ]
    .filter(Boolean)
    .join("\n");

  return { systemPrompt, userPrompt };
}
