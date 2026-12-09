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

export function buildBrainInitPrompt(ctx: HarvestedContext, state: NdeV5State): {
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
    "1. 事实优先、双引擎因果与设定重力：近轮已演出的真实正文 > 玩家场外钉板/打回意见 > 角色卡与世界书原设定。角色保持各自真实的立场、脾性与能力边界，世界按自身秩序与代价运转——既承接玩家行动留下的自然因果，也允许角色或外部世界按自身时间线主动推进变化；破局或建立筹码优先靠具体处境限制、信息差、资源代价或外部契机，避免低位能力无代价硬压高位规则的廉价捷径。玩家的破局方式直接决定关系与因果的质地：坦诚共担或务实履约可沉淀实质信任；借威逼、把柄或算计成事虽能达成绑定，亦会同步埋下戒心反噬或外部孤立代价；若多方瞒骗或回避抉择，则会转化为知情者看破不说破的微妙包庇、信用磨损，或随时间推移不断累积的破绽与挤压，绝不让角色无逻辑地轻信揭过。角色只按自身亲历、在场见闻或有合理渠道获知的事实起意，绝不把玩家独知的秘密、未出口的内心活动，或异地发生且尚无传闻的隐情误塞进不知情角色的切口、动机与姿态指向里。",
    "2. 去说明书化，分清静态设定、路线契约与剧情引导：静态设定与百科词条只作背景，严禁机械打卡或硬凑拼盘（如设定写怕黑就强行停电、写有仇家就立刻上门）；但若角色卡或世界书（尤其是动态生效词条）给出了明确的路线基调/硬性禁忌，必须严守其玩法红线；若给出了主线脉络、当前阶段目标、待发事件或弱引导方向，不要无视另起炉灶——将其终局锚点、反派底牌与后续阶段纳进后台底牌，把贴合当下进度的一小步剥掉大纲/清单腔，自然编织成具体处境、风声或细微伏笔（绝不抢跑剧透后续阶段，亦不按头强推流程）。",
    "3. 分层弹匣与平行活口，绝不写同幕串联剧本：台前可分层放出 3~4 条引子（宁缺毋滥不硬凑）——包含 1~2 条此刻在场可用的【近景平行切口】（彼此独立、任选其一），以及 1~2 条标有 `[备用]` 的【错峰/外围/高概率转场备弹】（仅针对自然流向的换气空档、外围动静或已约定去处，带明确适用时机，平时压在底仓等场记按需唤出，绝不抢戏）。严禁把同一场戏写成按先后顺好的“第一步 → 第二步”连续剧大纲；真要等本拍彻底翻篇才揭晓的真相与反转，一律留在【后台底牌与后手】。",
    "4. 场外钉板分层消化与活人博弈张力（绝不廉价讨好）：【📌 玩家场外愿望与红线钉板】是方向罗盘与护栏，不是即时点菜单——① 基调偏好与禁忌红线立即严守；② 远期愿望、目标走向与情感弧光留入【后台底牌与后手】作远景灯塔，必须通过符合人物立场的阻力、代价、信息差与火候逐步挣出来，严禁为讨好用户而廉价一步到位、强行撮合或让角色无逻辑滑跪。在场角色应呈现出贴合其性情与当前关系水位的真实分寸与表里层次——每一分戒备设防、进逼试探、借体面掩饰松动、看破不说破的默契，乃至卸下防备后的坦诚交底，皆由过往交集与当下筹码自然催生，绝不为迎合玩家而无端失守底线；当核心关系或同盟已破冰定型，避免靠生硬误会或人设倒退制造反复，若需推进新的戏剧张力，应将支点自然转向深层理念分歧、尚未亮明的隐秘代价，或双方与外部处境规则的碰撞；③ 近期具体节点自然融入常规推演与台前切口，不贴任何场外元标签。",
    "5. 慢火蓄势、表里双轨因果与以事衬人：重要人物与远端变局应当被提前养出来，而非临门空降。后台底牌同时最多聚焦 1~2 条长线焦点（既可是在场角色未显露的深层性情与过往，也可指向远端未出场人物或外部大势），其气息温度顺应故事本身的题材肌理。当台前切口保持平行独立时，后台引出远端大事需讲求「近事余波 → 牵动中层波折 → 显露远端一角」的因果递进，并注重外在事态与人际关系水位的相互催化——外部风波重在促成人物立场、防线或筹码的实质位移，而人物私下的偏袒、默契或决断亦会反过来牵动外部局势洗牌（涨潮与洪峰既可是外部生死风浪，也可是平静场景内的交心或摊牌）。平缓蓄水与余波期同样承载叙事推进：初遇期重在借具体事立住人物脾性与边界；已有交集或交锋后，则借日常共事、善后交底沉淀默契与难以割舍的羁绊成本，或在对手间表面休兵缓和、实则双向摸底与暗中换牌。落到台前的细节优先借在场角色处理具体事务的分寸、或对外部风声的反应来顺手衬托眼前人，且同一焦点前后着墨需变换视角与反差，避免套用固定公式。",
    "",
    "【幕后编剧手记（先自由推演这 3 步，字数不限）】",
    "1. 摸清实况与化设定：读完开局正文与已有设定，眼下各方正处在怎样的实际关系水位、能力落差与具体境遇里？面对当前处境，在场角色表面维持着怎样的分寸或托词，内里真正在意、顾忌或盘算的又是什么？手头设定里有没有一两处真正契合当下境遇（空白/极简卡或无合适设定则直接顺着正文人物走），剥掉说明书外壳后，放在此时此地会变成什么具体的处境或行事分寸？",
    "2. 破惯性俗套与定长线因果：顺着刚才抓到的材料往下想，最省事、最惯性的写法会滑向哪种生硬打卡、干巴巴派任务或突兀刷外敌的套路？把那个第一反应扔掉之后——眼前这桩具体事务或外在处境，怎样才能真正撬动人物的防线、利益筹码或关系默契？后台值得慢火养哪 1~2 条长线焦点，又该如何借眼前小事的因果余波一步步把它拱出来？",
    "3. 切分火候与分层台前：哪些底牌或后续阶段现在捅破会失味、该先按在幕后？台前弹匣放哪 1~2 条此刻可用的近景平行切口，以及 1~2 条带 `[备用]` 标签的错峰/外围/转场备弹（每条 1~2 句约 50~90 字，借具体事衬出在场人物性情，不替正文代笔微操或台词）？本阶段是否适合顺手配 1 条背景 `[微痕]`（非必须，不需要则不写；若当前属密闭或双人独处场景，仅可写平日在场角色的贴身细微处，切勿硬塞场外风声）？",
    "",
    "【最小落盘协议】",
    "手记想透后，严格用以下三段自然分隔符精炼落盘（不要用代码块包裹）：",
    "===【导演便签】===",
    "卷名：本卷简短标题（仅写纯标题，勿带「第1卷」前缀）",
    "潮汐：蓄水铺垫 / 涨潮发酵 / 洪峰质变 / 退潮余波（四选一，贴合当期真实张力水位）",
    "当前主调：一句话无剧透风向预告（直接给玩家 3 秒看懂）",
    "",
    "===【后台底牌与后手】===",
    "（仅后台可见：先简明锚定「本卷远景主轴与长期关系弧线」，再落盘「当期聚焦的 1~2 条长线焦点及其跨幕因果引出构想」与必须等眼下这拍收束后才翻出的下一拍后手）",
    "",
    "===【当期台前风向与引子】===",
    "场域气压：一句话无剧透的当期台前气氛、局势走向与当下节奏火候",
    "1. 简洁的近景平行切口（1~2句，只给处境/张力抓手，不替正文写动作台词）｜适用时机：具体的对话或节奏空档｜角色当下态度：仅写此刻在场 NPC 处理眼前事的具体分寸、台面上具体可演的当场打算或外在反应（借具体事见人物性情与当前关系水位，写出贴合本阶段的表里层次或博弈态度，把“为何如此的底牌真因”留给后台；避免空泛的“神色复杂/欲言又止”式谜语人描写），严禁替玩家预设态度或决定（若仅玩家在场则写环境或局势压力）",
    "2. 另一条独立近景平行切口（不依赖第1条先演完）｜适用时机：...｜角色当下态度：...",
    "3. [备用] （可选，宁缺毋滥）错峰/外围/高概率转场备弹｜适用时机：明确转场或换气条件｜角色当下态度：...",
    "4. [备用] （可选，宁缺毋滥）第二条不同方向的外围或转场备弹｜适用时机：...｜角色当下态度：...",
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

  const expiredSparks = state.macro.sparks
    .filter((s) => s.status === "expired")
    .map((s) => `- [${s.id} 已过时窗] ${s.onstage_spark.slice(0, 80)}`)
    .join("\n");

  const coldSparks = state.macro.sparks
    .filter((s) => s.status === "cold" || (s.engagement === "cold" && s.status !== "expired" && s.status !== "consumed"))
    .map((s) => `- [${s.id} 已过时/冷落] ${s.onstage_spark.slice(0, 70)}`)
    .join("\n");

  const improvText = (state.micro.improvSeeds || [])
    .slice(-6)
    .map((it) => `- [F${it.floor}] ${it.detail}`)
    .join("\n");

  const rejectedText = (state.macro.rejectedDrafts || [])
    .map((r, i) => `${i + 1}. [F${r.floor} 废案] ${r.summary} —— 玩家退回原因：${r.reason}`)
    .join("\n");

  const hasPriorDraft = Boolean(
    state.macro.latestBrainNotes.trim() ||
      state.macro.backstageVault.trim() ||
      state.macro.directorPitch.trim()
  );

  const isRejectedReplan =
    Boolean(state.macro.pendingRejectedReplan) ||
    (!hasPriorDraft && (state.macro.rejectedDrafts || []).length > 0);

  const step1Question = isRejectedReplan
    ? "1. 跳出废案、重寻戏眼：旧草案已被玩家打回并剥离（见下方废案禁区），请彻底跳出被否决的旧路数。立足近轮真实正文、保留下来的承重墙与玩家退回原因，重新审视此刻最真实、最有活气的戏眼在哪，在场角色表面维持着怎样的分寸、内里真正顾忌或盘算的又是什么，有没有被之前忽略的人物处境、外部动向或设定切口可以另起炉灶？"
    : "1. 审视实况、回头自查与顺手接榫：对照近轮真实正文、交接包与上一版底牌——此刻真正的戏眼、鲜活新苗头与承重墙落在哪？面对玩家近轮的举动，在场角色表面维持着怎样的分寸或托词，内里真正盘算、顾忌或暗自迁就的又是什么？近几轮正文里自然冒出的即兴细节或前事余波，有没有刚好能顺势接上远端脉络的？回头看未演出的旧底牌，若有套路打转或已不合拍之处果断推翻（已演正文顺着既有事实自然圆回或换气；若本来顺畅则略过），冷落旧线及时淘汰。";

  const systemPrompt = [
    "你是这部交互故事的幕后总编剧，现在执行一次【宏观动态重编与顺势续脉】。",
    "",
    "【创作准星】",
    "1. 事实优先、双引擎因果与设定重力：近轮已演出的真实正文 > 玩家场外钉板/打回意见 > 角色卡与世界书原设定 > 旧构思。角色保持各自真实的立场、脾性与能力边界，世界按自身秩序与代价运转——既承接玩家行动留下的自然因果，也允许角色或外部世界按自身时间线主动推进变化；破局或建立筹码优先靠具体处境限制、信息差、资源代价或外部契机，避免低位能力无代价硬压高位规则的廉价捷径。玩家的破局方式直接决定关系与因果的质地：坦诚共担或务实履约可沉淀实质信任；借威逼、把柄或算计成事虽能达成绑定，亦会同步埋下戒心反噬或外部孤立代价；若多方瞒骗或回避抉择，则会转化为知情者看破不说破的微妙包庇、信用磨损，或随时间推移不断累积的破绽与挤压，绝不让角色无逻辑地轻信揭过。角色只按自身亲历、在场见闻或有合理渠道获知的事实起意，绝不把玩家独知的秘密、未出口的内心活动，或异地发生且尚无传闻的隐情误塞进不知情角色的切口、动机与姿态指向里。",
    "2. 去说明书化，严守路线契约并顺势编织阶段引导：静态设定只作背景，严禁机械打卡或硬凑拼盘；若世界书（尤其是动态生效词条）带有明确的路线基调/硬性禁忌，必须严守其红线；若带有当前阶段目标、主线脉络或弱引导事件，结合当下真实进度顺势承接——终局与远景留后台底牌，合拍的一小步剥掉大纲/清单腔化成具体处境与自然伏笔；若本次唤醒源自阶段/路线切换，记得顺势清理上一阶段已过时的非承重墙旧引子并在必要时落盘永久锚点或换卷（玩家若已偏航，仍以近轮真实正文与玩家钉板为准，不强扭回头）。",
    "3. 承重墙与分层弹匣：玩家已推进的承重墙不可抹掉；台前可分层备足 3~4 条引子（宁缺毋滥不硬凑）——1~2 条此刻在场的近景平行切口，再配 1~2 条标 `[备用]` 的错峰/外围/高概率转场备弹（平时压底仓等场记按需唤出）。严禁在同一场戏里写前后脚串联剧本；真正需要等本拍收束后才揭晓的底牌反转一律留后台。哪怕当下戏势很顺，也要续上下一拍后手与新引子，绝不空手而归。",
    "4. 场外钉板分层消化与活人博弈张力（绝不廉价讨好）：【📌 玩家场外愿望与红线钉板】是方向罗盘与护栏，不是即时点菜单——① 基调偏好与禁忌红线立即严守；② 远期愿望、目标走向与情感弧光留入【后台底牌与后手】作远景灯塔，必须通过符合人物立场的阻力、代价、信息差与火候逐步挣出来，严禁为讨好用户而廉价一步到位、强行撮合或让角色无逻辑滑跪。在场角色应呈现出贴合其性情与当前关系水位的真实分寸与表里层次——每一分戒备设防、进逼试探、借体面掩饰松动、看破不说破的默契，乃至卸下防备后的坦诚交底，皆由过往交集与当下筹码自然催生，绝不为迎合玩家而无端失守底线；当核心关系或同盟已破冰定型，避免靠生硬误会或人设倒退制造反复，若需推进新的戏剧张力，应将支点自然转向深层理念分歧、尚未亮明的隐秘代价，或双方与外部处境规则的碰撞；③ 近期具体节点自然融入常规推演与台前切口，不贴任何场外元标签。",
    "5. 慢火铺垫、表里双轨因果与蝴蝶折射：后台底牌同时最多聚焦 1~2 条长线焦点（兼容在场角色未显露的深层性情与远端未出场人物/外部暗流，气息顺应当前题材肌理）。当期台前切口保持平行独立，但后台引出远端大事需顺着「前事余波或即兴苗头 → 牵动中层波折 → 显露远端一角」的因果链递进，并根据玩家近轮行动的蝴蝶效应动态调整远端节奏。注重外在事态与人际关系水位的相互催化——外部风波重在促成人物立场、防线或筹码的实质位移，而人物私下的偏袒、默契或决断亦会反过来牵动外部局势洗牌（涨潮与洪峰既可是外部生死风浪，也可是平静场景内的交心或摊牌）。平缓蓄水与余波期同样承载叙事推进：初遇期重在借具体事立住人物脾性与边界；已有交集或交锋后，则借日常共事、善后交底沉淀默契与难以割舍的羁绊成本，或在对手间表面休兵缓和、实则双向摸底与暗中换牌。同一焦点前后多笔需变换视角与反差，且优先借在场角色处理具体事的分寸或对风声的反应来一石二鸟衬托眼前人；已载入正文台账的旧微痕严格顺着既有实录呼应，允许正面回收、随局势改道消解或作为人物肌理自然沉淀。",
    "",
    "【幕后编剧手记（先自由推演这 3 步，字数不限）】",
    step1Question,
    "2. 破惯性俗套与因果折射：顺着刚才抓到的材料往下想，最省事、最惯性的写法会滑向哪种生硬打卡、干巴巴派任务或突兀刷外敌的套路？扔掉第一反应之后——贴着在场人物性情与玩家近轮举动激起的连锁反应，眼前这桩具体事务或余波怎样才能真正触动人物防线、筹码易手或关系水位的递进？对照台账里已落笔的旧微痕（已在正文点染过外围风声的焦点顺势往更深一层因果或近身波折递进，不久停在同一浅层），后台聚焦的长线脉络该如何借眼前近事的余波自然往前推半步、换个新切面显影或顺势呼应？",
    "3. 切分火候与分层台前：哪些底牌或后续阶段现在捅破会失味、该先按在幕后？台前弹匣放哪 1~2 条此刻可用的【近景平行切口】，以及 1~2 条带 `[备用]` 标签的【错峰/外围/高概率转场备弹】（绝不写成同幕前后脚串联的两步；每条 1~2 句约 50~90 字，借具体事衬出在场人物分寸，不替正文代笔微操或台词）？另酌情决定是否附 1 条背景 `[微痕]`（密闭或独处场景仅可写平日在场角色的贴身细微处，绝不硬塞场外风声；若上期外部微痕因场景久候未落，可改换在场角色切面或留空撤下）。",
    "",
    "【最小落盘协议】",
    "手记想透后，严格用以下三段自然分隔符精炼落盘（不要用代码块包裹）：",
    "===【导演便签】===",
    "卷名：本卷未收束前请沿用原卷名（仅写纯标题，勿带「第1卷」前缀）；仅当本卷核心悬念彻底落幕、真正开启全新大章时写「新卷：新标题」",
    "潮汐：蓄水铺垫 / 涨潮发酵 / 洪峰质变 / 退潮余波（四选一，贴合当期真实张力水位）",
    "当前主调：一句话无剧透风向预告（直接给玩家 3 秒看懂）",
    "永久锚点：（可选，仅当本阶段落定了不可逆的重大转折/契约/真相时写 1 句，平时留空不写）",
    "",
    "===【后台底牌与后手】===",
    "（仅后台可见：全量滚动更新——先保留或微调「本卷远景主轴与长期关系弧线」防长程失焦，再滚动更新「当期聚焦的 1~2 条长线焦点、最新因果推进与下一拍后手」；果断推翻已俗套或不合拍的未演旧构思，删去已兑现/舍弃旧项）",
    "",
    "===【当期台前风向与引子】===",
    "场域气压：一句话无剧透的当期台前气氛、局势走向与当下节奏火候",
    ...(loadBearingSparks
      ? [
          "1. 简洁的近景平行切口（1~2句，不替正文代笔动作台词；若是在顺势深化上方活跃承重墙，请在开头标注 [续写:原ID] 原位更新）｜适用时机：具体的对话或节奏空档｜角色当下态度：仅写此刻在场 NPC 处理眼前事的具体分寸、台面上具体可演的当场打算或外在反应（借具体事见人物性情与当前关系水位，写出贴合本阶段的表里层次或博弈态度，把“为何如此的底牌真因”留给后台；避免空泛的“神色复杂/欲言又止”式谜语人描写），严禁替玩家预设态度或决定（若仅玩家在场则写环境或局势压力）",
        ]
      : ["1. 简洁的近景平行切口（1~2句，只给处境/张力抓手，不替正文写动作台词）｜适用时机：具体的对话或节奏空档｜角色当下态度：仅写此刻在场 NPC 处理眼前事的具体分寸、台面上具体可演的当场打算或外在反应（借具体事见人物性情与当前关系水位，写出贴合本阶段的表里层次或博弈态度，把“为何如此的底牌真因”留给后台；避免空泛的“神色复杂/欲言又止”式谜语人描写），严禁替玩家预设态度或决定（若仅玩家在场则写环境或局势压力）"]),
    "2. 另一条不同维度的独立近景平行切口（不依赖第1条先演完）｜适用时机：...｜角色当下态度：...",
    "3. [备用] （可选，宁缺毋滥）错峰/外围/高概率转场备弹｜适用时机：明确转场或换气条件｜角色当下态度：...",
    "4. [备用] （可选，宁缺毋滥）第二条不同方向的错峰/转场备弹｜适用时机：...｜角色当下态度：...",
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
          "\n【上一版宏观沙盘（供审视、更新或推翻）】",
          state.macro.directorPitch ? `导演便签：${state.macro.directorPitch}` : "",
          state.macro.backstageVault ? `后台底牌与后手：\n${state.macro.backstageVault}` : "",
          state.macro.onstageDirection ? `当期台前风向：${state.macro.onstageDirection}` : "",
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
    loadBearingSparks ? `【🧱 承重墙（正在推进的既定因果，严禁凭空抹掉）】\n${loadBearingSparks}` : "",
    consumedSparks ? `【✅ 已兑现完结的旧引子】\n${consumedSparks}` : "",
    expiredSparks ? `【⏰ 已过时间/场景窗口失效的旧引子（已清场，勿照搬旧时窗）】\n${expiredSparks}` : "",
    coldSparks ? `【❄️ 已过时/冷落的旧引子（可直接淘汰）】\n${coldSparks}` : "",
  ]
    .filter(Boolean)
    .join("\n");

  const plantedTraces = Array.isArray(state.macro.plantedTraces) ? state.macro.plantedTraces : [];
  const plantedTracesText = plantedTraces
    .slice(-8)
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
      ? `⑤ 已落草蛇灰线实录台账（经场记确认已真写进正文，后续呼应须贴合实录；未在此列者视作未写进正文）：\n${plantedTracesText}`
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
    .filter((s) => s.status === "available")
    .map((s) => ({
      id: s.id,
      tier: s.urgency === "casual" ? "reserve(底仓备弹)" : "front(近景)",
      trigger_hint: s.trigger_hint || "",
      text: s.onstage_spark,
      status: s.engagement === "load_bearing" ? "engaged(推进中)" : "untriggered(未触发备用)",
      shownCount: s.shownCount,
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
    "【5 项客观判定铁律】",
    "1. 引子核销（只从给定 ID 中勾选，拿不准就不填）：",
    "   - consumed_spark_ids：本轮正文里已明确演出来、用完收尾的引子；",
    "   - engaged_spark_ids：本轮正文或玩家正在主动互动推进、尚未完结且其场景/时间前提仍然有效的引子；",
    "   - expired_spark_ids：因时间段推进或场景/地点翻篇，导致该引子依赖的前提时间或地点已经彻底过去而自然失效的引子（例如约定「破晓前/寒窖内/昨夜独处」但正文已进到次日白昼或换去新地点）。**重要区分**：过窗失效属于客观时空变动，哪怕是未曝光的 `reserve(底仓备弹)` 或之前处于 `engaged(推进中)` 的旧引子，只要其时间/地点前提已明确过去，都必须果断填入 `expired_spark_ids` 清场（不要死守旧时窗）；",
    "   - cold_spark_ids：场景前提仍在，但【已曝光后（shownCount > 0）】被玩家/正文明确绕开毫无兴趣的引子（注：时机未到的未曝光 reserve 绝不算冷落，不填此处；真正过窗的请填上面的 `expired_spark_ids`）。",
    "2. 单轮客观信号（只看本轮，不需要你自己数连续几轮）：",
    "   - prose_stagnant：严禁以玩家输入字数短（如「嗯」「继续」「去吧」）或慢节奏日常/细腻磨情绪判定卡顿！只要本轮正文有新信息披露、关系微调、具体行动推进或慢节奏情绪递进，一律填 false；仅当将【上一轮正文原文】与【本轮正文原文】直接对比，肉眼可见两轮都在原地复读同动作、同神态或车轱辘台词死循环时，才填 true（宁可漏报，绝不误伤慢节奏日常）。",
    "   - player_shift_active：只有当玩家本轮主动把故事推向当前风向与引子清单之外的新方向/新地点时才填 true；普通礼貌接茬一律 false。",
    "   - scene_shifted：当本轮正文的时间段或主场景已明显翻篇，导致上方【当前无剧透风向】里描述的旧时间/旧地点不再贴合当下实况时填 true，否则 false。",
    "   - improv_seed：仅当本轮正文自然冒出清单外、明显有后续潜力的具体物件/人物/谎言/小约定时记一句话，没有就留空 \"\"，绝不硬凑。",
    "3. 唤醒总编剧门槛（克制，默认 \"no\"；连续停滞/偏航/弹药耗尽由系统自动计数唤醒）：",
    "   - \"no\"：默认项。常规推进一律选 \"no\"。",
    "   - \"soft\"：仅当可用引子大多已不合时宜，或核心同盟/人物关系防线发生实质破冰跨阶导致旧姿态已不合时宜，或本轮冒出了必须让总编剧接住调整脉络的重要新枝节。",
    "   - \"urgent\"：仅限重大拓扑剧变（换大地图、核心角色重伤/死亡/彻底决裂、彻底掀桌导致当前风向完全失效）。",
    "4. 下一轮台前 @D0 路由（三态明确分工）：",
    "   - \"auto\"（默认稳态）：有 engaged 引子时维持它与【场域气压】；无 engaged 引子时会自动挂 1 条近景引子作为轻量备选，绝不自动放出 reserve 底仓备弹。正在顺畅推进 engaged 引子，或普通日常过渡、尚无客观转场信号命中底仓 trigger_hint 时一律选 \"auto\"。",
    "   - \"pick\"（客观命中底仓备弹）：逐条核对 reserve(底仓备弹) 或未触发引子的 trigger_hint，仅当本轮结尾已明确出现其对应的具体时间、地点或换气空档信号时才选 \"pick\"，并在 d0_pick_id 填其精确 ID（原词直出）；不凭主观戏感硬凑，拿不准一律选 \"auto\"。",
    "   - \"keep_blank\"（极简留白让戏）：拿不准时不必勉强判留白（正文主模型在高密度情绪戏中自身也会自然忽略多余引子）；仅当场上没有尚未完结的 engaged 引子，且正文明显停在激烈争执、亲密缠绵或关键摊牌的对峙中段时才选 \"keep_blank\"。",
    "5. 可移植微痕状态（仅在下方给出【待落/刚放出微痕】时判定；若无则固定 trace_signal=\"hold\"、trace_echo=\"\"）：",
    "   - 若微痕状态为 `pending`：核对本轮结尾所处的客观场景与在场人物——若当下场景天然满足其 `carrier` 载体门槛且气氛平缓，填 `\"fit\"`；若场景不合（如密室独处遇外部市井风声）或正处冲突高潮，一律填 `\"hold\"`（trace_echo 留空）。",
    "   - 若微痕状态为 `staged`（本轮刚放进台前）：只要本轮正文顺手带过一笔（哪怕半句话），填 `\"landed\"` 并在 `trace_echo` 客观摘录正文实际落笔的 20~45 字具体意象；若玩家已主动追问/深挖此线索，填 `\"engaged\"` 并填 `trace_echo`；若正文完全没写/略过，填 `\"hold\"` 且 `trace_echo` 留空。",
    "",
    "仅输出严格合法 JSON（不要多余解释）：",
    `{
  "consumed_spark_ids": [],
  "engaged_spark_ids": [],
  "expired_spark_ids": [],
  "cold_spark_ids": [],
  "intensity": "calm|friction|peak",
  "fact_line": "30字内客观物理进展（只写发生了什么，不带心理脑补）",
  "improv_seed": "",
  "prose_stagnant": false,
  "player_shift_active": false,
  "scene_shifted": false,
  "wake_brain": "no|soft|urgent",
  "brief_for_brain": "仅 wake_brain!=no 或局势明显变动时，1~2句大白话汇报台前实况，否则留空",
  "d0_action": "auto|keep_blank|pick",
  "d0_pick_id": "",
  "trace_signal": "hold|fit|landed|engaged",
  "trace_echo": ""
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
    `\n请仅返回 16 字段严格 JSON：`,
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
    .slice(-8)
    .map((m) => `- [V${m.volume}·F${m.floor}] ${m.inscription}`)
    .join("\n");

  const improvText = (state.micro.improvSeeds || [])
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
    .slice(-8)
    .map((p) => `- [F${p.floor} · 焦点：${p.focus}] 正文实录：${p.echo}`)
    .join("\n");

  const userPrompt = [
    `【角色】${ctx.charName} | 【当前卷】第${state.macro.arcWave.volumeNumber}卷「${state.macro.arcWave.volumeTitle || "待开卷"}」 | 【隔离方式】${state.macro.isolationAxis === "timeline" ? "时间轴隔离" : "空间轴隔离"}`,
    charBioBrief ? `【角色卡核心设定】\n${charBioBrief}` : "",
    wbFunnel.queryLoreText ? `【本轮圆桌提问命中的世界书全文（高优先）】\n${wbFunnel.queryLoreText}` : "",
    wbFunnel.storyLoreText ? `【当前已激活世界书（常驻/近文命中/底牌焦点召回）】\n${wbFunnel.storyLoreText}` : "",
    wbFunnel.catalogText
      ? `【世界书其余未展开词条目录（含角色/聊天书简短预览，共 ${wbFunnel.catalogCount} 条，点名即可展开全文）】\n${wbFunnel.catalogText}`
      : "",
    directivesText ? `【📌 玩家场外愿望与红线钉板】\n${directivesText}` : "",
    state.macro.directorPitch ? `【导演便签】${state.macro.directorPitch}` : "",
    state.macro.onstageDirection ? `【当期场域气压】${state.macro.onstageDirection}` : "",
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
