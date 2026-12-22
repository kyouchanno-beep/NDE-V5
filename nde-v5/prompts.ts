import {
  buildUserTextExcerpt,
  selectWritersRoomWorldbookFunnel,
  stripDormantVaultForWorldbookScan,
} from "./harvester";
import {
  formatNarrativeProfileSummary,
  formatRhythmProfileSummary,
  hasActiveNarrativeModules,
  hasCustomRhythmProfile,
  hasUnappliedDirectiveChange,
  NARRATIVE_FOCUS_LABELS,
  NARRATIVE_TONE_LABELS,
  resolveEffectiveNarrativeProfile,
  sanitizeD0MaxPlotSparks,
  sanitizeNarrativeProfile,
  SLOT_CAPS,
} from "./state";
import {
  CLOCK_KIND_LABELS,
  CLOCK_STATUS_LABELS,
  formatLedgerFactLine,
  resolveClockKind,
  selectLocalAvoidanceAnchors,
  selectRelevantDormantFacts,
} from "./ledger";
import {
  filterEligibleSparksByPrerequisites,
  formatTailConditionalOperatorsSection,
  sanitizeFunnelState,
} from "./funnel";
import {
  formatDirectedSyncBrief,
  getActiveDirectedBeat,
} from "./directed";
import {
  formatA02SyncBrief,
  getActiveHardLedgers,
} from "./a02";
import type {
  D0PressureMode,
  HarvestedContext,
  HarvestedTurn,
  NarrativeFocusId,
  NarrativeProfile,
  NarrativeToneId,
  NdeV5State,
  PlantedTraceRecord,
  RhythmProfile,
  SparkItem,
  TraceProseSourceRef,
} from "./types";

interface PromptBudgetSection {
  key: string;
  text: string;
  /** 0 = protected core, 1 = high priority, 2 = medium, 3 = trim-first bulk */
  priority: 0 | 1 | 2 | 3;
  /** Trim from start (keep tail) for chronological logs/history; default keeps head */
  keepTail?: boolean;
  minChars?: number;
}

/**
 * Deterministic hard input budget governance (V5.3.1):
 * - Zero mutation when total prompt length is within `maxTotalChars` (preserves KV cache byte-for-byte).
 * - On mega-chats (300K–500K chars), trims lower-priority bulk blocks first (catalog, external chronicle,
 *   early history, oversized lore) while protecting recent prose, directives, and strategic skeleton.
 */
export function enforcePromptSectionBudget(
  sections: PromptBudgetSection[],
  maxTotalChars: number
): string {
  const active = sections
    .filter((s) => Boolean(s.text))
    .map((s) => ({ ...s }));
  const totalLen = () => active.reduce((sum, s) => sum + s.text.length + 1, 0);
  if (totalLen() <= maxTotalChars) {
    return active.map((s) => s.text).join("\n");
  }

  for (const prio of [3, 2, 1] as const) {
    let overflow = totalLen() - maxTotalChars;
    if (overflow <= 0) break;
    const candidates = active.filter((s) => s.priority === prio);
    const totalSpare = candidates.reduce((sum, s) => {
      const floorLen = Math.min(s.text.length, s.minChars ?? 400);
      return sum + Math.max(0, s.text.length - floorLen);
    }, 0);
    if (totalSpare <= 0) continue;
    const cutRatio = Math.min(1, overflow / totalSpare);
    for (const s of candidates) {
      const floorLen = Math.min(s.text.length, s.minChars ?? 400);
      const spare = Math.max(0, s.text.length - floorLen);
      if (spare <= 0) continue;
      const cut = Math.min(spare, Math.ceil(spare * cutRatio));
      const targetLen = Math.max(floorLen, s.text.length - cut);
      if (targetLen < s.text.length) {
        const notice = "\n…[已按输入预算自动压缩旧段，近期正文与核心底牌完整保留]…\n";
        if (s.keepTail) {
          const headLineEnd = s.text.indexOf("\n");
          const header = headLineEnd > 0 && headLineEnd < 120 ? s.text.slice(0, headLineEnd + 1) : "";
          const tailBudget = Math.max(120, targetLen - header.length - notice.length);
          s.text = `${header}${notice}${s.text.slice(-tailBudget)}`;
        } else {
          const headBudget = Math.max(120, targetLen - notice.length);
          s.text = `${s.text.slice(0, headBudget)}${notice}`;
        }
      }
    }
  }

  return active.map((s) => s.text).join("\n");
}

function formatRhythmPromptLine(rhythmProfile?: RhythmProfile | null): string {
  if (!hasCustomRhythmProfile(rhythmProfile)) {
    return `【🎚️ 节奏模式：自适应】请结合作品题材、当前场域气氛与玩家近轮互动表现自主拿捏长线推进疏密、眼前场景流速与单轮留白，不必机械卡死在中等速度。`;
  }
  return `【🎚️ 玩家三维度节奏偏好】${formatRhythmProfileSummary(rhythmProfile)}（标明“自适应”的维度请由你结合题材与当下气氛动态拿捏，其余维度请顺应玩家偏好的慢热/紧凑或留白停笔习惯）`;
}

const NARRATIVE_TONE_PROMPTS: Record<Exclude<NarrativeToneId, "auto">, string> = {
  light_humor:
    "【基调：轻松幽默】眼下哪处人物本色反差、认知错位或生活小窘境，能自然撞出不降智、带体面泄压台阶的笑点？把轻松调剂长在真实烟火与角色脾性里，让笑声和真情意并存。",
  slow_healing:
    "【基调：慢热治愈】此刻哪一件能一起做的具体小事、细微照应或平实烟火，能让关系在不急着说破的前提下慢慢暖半寸？放慢推进流速，遇分歧或旧伤借陪伴、共事与时间沉淀自然松动防线。",
  grounded_deep:
    "【基调：写实深沉】眼下这个选择背后绕不开的现实代价或成年人两难是什么？谁正站在利益、责任与本心的夹缝里扛下这笔账？留出冷峻余震与克制悲悯，让角色做出合乎处境的真实取舍。",
  dark_pressure:
    "【基调：暗黑高压】按原卡题材择「外部绝境/体制压迫」或「关系越界/强控博弈」推演：① 眼下哪条退路正在被处境落差、权力失衡、道德挟持或一句缺席者的传讯/旧物悄悄收窄，哪场刚露头的喘息或温存可能因旧痕骤然冻僵未遂？② 执念越界或滑坡是如何一步步被现实铺平的？③ 上位者/高压体系的控制欲里裂开了哪道心虚破绽，强迫换来的“无灵魂顺从”会带来怎样的空虚反噬？以角色逃不掉的现实或心理循环无说教落刀。",
};

const NARRATIVE_FOCUS_PROMPTS: Record<NarrativeFocusId, string> = {
  intimacy:
    "【加强：暧昧与亲密推进】按角色本色与当下场景自由生长，绝不预设单一审美模板（直率坦然、安静陪伴、拌嘴玩笑、知性试探、迟疑克制或热烈主动皆依人物成立，不硬把角色写成害羞、出糗或固定推拉）：① 敏锐发现眼前共处、做事细节、器物与环境缝隙里的亲近可供性，结合角色各自的品味与办事方式自然生出契机与共同微文化；② 尊重多维度节奏——信任、吸引、边界与默契可非同步演化亦可顺畅同频，允许纯然完整的当下相处而不硬塞转折；③ 始终锚定双方真实意愿、有来有往的接球空间与随时可进可停的分寸感。",
  social_depth:
    "【加强：人物关系与组织人情】① 组织运转按现实算盘与各层位顾忌推演而非忠奸二分（如高层怕担责先疑流程、基层报喜不报忧、逆风算投入产出止损）；② 熟稔世故的 NPC 把善意、拒绝与劝和包在体面外壳里，借合适的台阶或实惠让对方顺坡下（如顺坡送人情、架高格局翻篇、位阶悬殊后坦然受礼并给实惠）；③ 信任裂痕靠共担实质代价、交出命脉筹码或日常人情桥梁慢修。",
  scheme_tactics:
    "【加强：权谋交锋与硬核智斗】① 假设对手不蠢且已预判到玩家大概率谨慎应对：重点算其最省成本的落子（把陷阱织在谨慎反应后的落点）与背后受谁或哪条规矩掣肘而不敢直接掀桌；② 谈判与对峙重在算止损账并借退让、示弱或反制锁死筹码水位（如留一线换对手主动割肉、成交后装吃亏防反悔、接住多余下马威反成对方沉没理亏）；③ 动员利己群体靠算收益、施压与断退路；弱势方靠反利用对手规则约束、充当两强间关键摇摆票或强塞烫手筹码绑定中立者破局。",
  mystery_loop:
    "【加强：悬疑回环与线索拆解】优先借既有线索做“不推翻硬事实的二次重释”：① 玩家重返旧地或重遇相似困境时，用同境对照验出角色成长或立场变化；② 让前期不起眼的重复意象随防线变化逐次改写语义，或借补全另一视角与时间线差翻转旧事解读。硬护栏：绝不为反转而反转，严禁推翻已演出硬事实，仅当玩家路径自然触及旧线索时顺势翻盘。",
};

export function formatActiveNarrativeModulesSection(
  profile: NarrativeProfile | null | undefined
): string {
  const safe = sanitizeNarrativeProfile(profile, { allowDarkPressure: true });
  if (!hasActiveNarrativeModules(safe)) return "";
  const lines: string[] = [
    "<active_narrative_modules>",
    "（用户主动激活的叙事基调与重点加强：故事基调与自定义附注作整盒底色常驻；若激活多个重点加强模块，按当下盘面自然借力，可单用或交融 1~2 项，严禁逐条打卡塞满；所有推演严格作用于 NPC 与世界侧，绝不替玩家定心境或违背既有硬事实）",
  ];
  if (safe.tone !== "auto") {
    lines.push(NARRATIVE_TONE_PROMPTS[safe.tone]);
  }
  for (const focus of safe.focuses) {
    lines.push(NARRATIVE_FOCUS_PROMPTS[focus]);
  }
  if (safe.customNote) {
    lines.push(`【玩家自定义风味附注】${safe.customNote}`);
  }
  lines.push("</active_narrative_modules>");
  return `\n${lines.join("\n")}`;
}

function formatSyncToneHint(profile: NarrativeProfile | null | undefined): string {
  const safe = sanitizeNarrativeProfile(profile, { allowDarkPressure: true });
  if (!hasActiveNarrativeModules(safe)) return "";
  const summary = formatNarrativeProfileSummary(safe);
  if (safe.tone === "light_humor" || safe.tone === "slow_healing") {
    return `【当前故事基调提示】${summary}（无冷场真空时推力基线自然偏 subtle，给足轻松/慢热呼吸感）`;
  }
  if (
    safe.tone === "dark_pressure" ||
    safe.focuses.includes("scheme_tactics") ||
    safe.focuses.includes("mystery_loop")
  ) {
    return `【当前故事基调提示】${summary}（常规推进与冷场博弈期可适当偏 guided，但高密度自主戏眼与亲密温存仍须退让）`;
  }
  return `【当前故事基调提示】${summary}（按现场戏势自然调档）`;
}

/**
 * Finalized Production Prompts (V5.2.3):
 * - Brain (2x2 orthogonal Init / Init+Rejected / Tick / Tick+Rejected):
 *   Upfront collaboration WHY (private backstage vault vs 3–5 turn 0-or-1 card box vs why negative spoiler bans leak),
 *   player sovereignty over pacing & intimacy ("敞开的门"), single-source pinboard & worldbook boundaries,
 *   dual-track plain-Chinese scalpels + inner/outer cross-catalysis + non-adversarial mystery touchpoints,
 *   Step-3 frontline stance lock prior to 5-zone high-fidelity vault, and prefix-cache friendly userPrompt ordering.
 * - Partner (Cheap Model Floor Report):
 *   Lean 9-field mutually-exclusive `next_stage_mode` JSON over a unified card box (plot sparks + optional trace card),
 *   zero backstage exposure, previous-turn raw prose comparison, and 4-floor trace landed cooldown gating.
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
  return `\n【外部事实台账与角色认知档案（${srcTag}仅供把握既定事实与角色已知/未知信息边界，与正文冲突时以正文为准）】\n${ctx.externalMemoryLedger}`;
}

function formatExternalMemoryChronicleSection(ctx: HarvestedContext): string {
  if (!ctx.externalMemoryChronicle) return "";
  const srcTag = ctx.externalMemorySources?.length
    ? `（来源：${ctx.externalMemorySources.join("、")}）`
    : "";
  return `\n【外部长程编年史${srcTag}】\n${ctx.externalMemoryChronicle}`;
}

function formatObjectiveIdentityAnchor(
  ctx: HarvestedContext,
  opts?: { blankCardHint?: boolean; compact?: boolean }
): string {
  const charCard = String(ctx.charName || "").trim() || "未命名";
  const userHandle = String(ctx.userName || "").trim() || "玩家";
  if (opts?.compact) {
    return `【客观身份锚点】对话卡名：${charCard}｜玩家侧署名(user)：${userHandle}（卡名不必然等于主角，人称/化名/群聊/旁白卡均以正文实况为准）`;
  }
  const extra = opts?.blankCardHint
    ? "；当前无角色卡设定，一切名号严格以正文与钉板为准"
    : "";
  return `【客观身份锚点】对话卡名：${charCard}｜玩家侧署名(user)：${userHandle}（仅作称呼来源，卡名不必然是主角，兼容第三人称、化名、群聊与旁白卡，视角与角色归属以正文为准${extra}）`;
}

// Single Source of Truth for V5.4 Phase 1 Brain System Prompt (Creative Showrunner Upgrade):
// 2x2 orthogonal matrix (isInit x isRejected) with zero nonexistent-field leaks in Init.
function buildBrainCoreGuidelines(hasPrior: boolean): string[] {
  const priorityChain = hasPrior
    ? "近轮已演出正文 > 玩家钉板/打回意见 > 角色卡与当前生效世界书 > 外部事实台账/编年史 > 上期底牌与旧构思"
    : "近轮已演出正文 > 玩家钉板/打回意见 > 角色卡与当前生效世界书 > 外部事实台账/编年史";

  const lines = [
    `1. 事实、授权与素材口径：${priorityChain}（冲突以正文为准）。分清硬性红线、明确授权/场外愿望、可修正的兴趣推测与普通创作机会：红线立即守；玩家钉板是方向罗盘非即时点菜单，体验愿望留在后台转译成自然契机与惊喜，远期愿望经阻力与火候挣得，近期节点自然融入、不贴元标签；无钉板或圆桌时全权自主策划，共创是自由而非玩家作业。开放鉴赏并善用已有创意——好素材可来自角色卡、世界书、玩家即兴、已演出正文、人物逻辑或你自己的原创；静态世界书作背景土壤不打卡，动态词条终局留后台、当下只剥离合拍一小步，不机械消费设定也不无故另起炉灶，极简/空白卡顺正文自然生长。`,
    "2. 主动供机，克制决果；玩家主权与世界自由：积极为玩家构思值得亲身经历的局面、人物魅力与参与乐趣，同时绝不预设玩家答应、追查、站队、情绪反应或情感归宿，亦不替玩家私加未经确认的过往、关系事实、立场或动机；世界与 NPC 在后台照常演化，玩家专注平静、日常或亲密相处时外线只在后台沉淀，台前只留“敞开的门”而非“催命闹钟”。",
    "3. 视野分账与五层边界：严格区分「既定事实 (fact)」「主观认知/误判 (belief)」「未证实推测/传闻 (hypothesis)」「未执行计划 (plan)」，并分开记【事件涉及人物】与【实际知情/持有者】（情报流动须符合理渠道与职业常识，严禁把未证实猜想或异地隐情塞给不知情角色）。同时在构思与落盘时严守五层边界（不增额外标签）：① 构思阶段的候选点子（未选中即留在手记或休眠闲笔，严禁全塞成台前切口）；② 选定要发展的持续局面或桥段，以及仍成立的后台条件/人物意图；③ 后续可能的分支与因果（尚未发生的假设性未来，随时随玩家行动重算，绝不当既成事实）；④ 当下推上台前的可演切口（只露眼前一拍，载体可替换，不写死连续剧步骤）；⑤ 正文已坐实的已发生事实（不可篡改或倒带）。",
    "4. 跨题材自洽与留白价值：人物关系、日常相处、探险探索、商战权谋、修仙成长、悬疑解谜与群像博弈皆各自成立——绝不把非感情线硬扭成恋爱戏，也不为制造波澜凭空空降反派或冲突；平静、日常与留白本身具有独立叙事价值，判断“此刻不必主动生事”同样是高质量编剧决策。",
  ];
  if (hasPrior) {
    lines.push(
      "5. 区分微痕原案、已核销回查与待命微痕：「微痕切口核销与正文回查索引」中标「切口已核销防重推·实际兑现未证实」的条目仅说明微痕卡已用过无需重推，绝不代表原案全部命题已成立——必须直接以对应楼层正文为准，仅正文明确写出的细节可作数；「微痕待命回执」尚未出现，不可当已知事实。"
    );
  }
  return lines;
}

function buildBrainSystemPrompt(opts: { isInit: boolean; isRejected: boolean }): string {
  const hasPrior = !opts.isInit;
  const { isRejected } = opts;

  const taskLine = isRejected
    ? hasPrior
      ? "本次任务【中盘改道重编】：上一版草案已被打回并剥离（见下方废案禁区），请跳出旧案路数另起炉灶，仅从更早期底牌继承仍贴合正文的有效热账与闲笔。"
      : "本次任务【开卷改道重编】：上一版开卷草案已被打回并剥离（见下方废案禁区），请彻底跳出旧开局路数，另起炉灶建盘。"
    : hasPrior
      ? "本次任务【顺势续脉与主动编排】：在尊重近轮正文与玩家走向的前提下，审视眼下最值得发展的局面、桥段或留白体验；仅当发生不可逆大转折、换舞台、大跨度跳时间或本幕核心难题落幕时，先结算上一幕再开新舞台。"
      : "本次任务【开卷建盘与首幕点火】：读透角色卡、世界书与开局实况，立好后台长盘，并主动构思首幕最值得玩家亲身体验的局面与早期人物魅力，备出首盒未来 3~5 轮的活引子。";

  const collaborationIntro = [
    "你是这部交互故事的幕后总编剧与桥段策展人。你不止做状态维护或切口流水线，更负责主动判断：接下来有什么值得玩家亲身经历的戏、局面与互动体验，以及何时应当克制留白。你与下游的协作很清晰：",
    "- `===【后台底牌与后手】===` 只有你自己下次醒来会读，正文写手与玩家完全不可见，用来留真账、暗线真相、选定局面的因果依据与中远期布局。",
    "- `===【当期台前风向与引子】===` 装进未来 3~5 轮的候场卡片盒；换盒首轮自动曝光第 1 顺位首选引子，此后每轮由搭档场记按当下聊到哪了挑 0~1 张主切口（可按需搭 1 枚低重力微痕）递给写手参考，不契合就整轮跳过。写手会原样看见台前区每个字，后台秘密绝不能出现在台前——哪怕写着“不要点破”或“尚不知晓”，写手看见秘密字眼也会忍不住暗示漏风。",
    taskLine,
  ].join("\n");

  const step1 = !hasPrior
    ? isRejected
      ? [
          "1. 读局、拆废案与定问：",
          "- 对照废案禁区与退回原因，一句点破旧开局的真正病灶并彻底换路。",
          "- 重读角色卡、世界书、开局正文与钉板：定准作品题材底色与内外轨配重，看清此刻眼前的场域状态与人物起点——新档不必等几十轮才出彩，自问：从现有设定与开局里，最值得让玩家早早体验到的人物魅力、世界玩点或互动悬念是什么？此刻更适合主动抛出一拍鲜活桥段，还是先留出干净的相处与观察空档？",
        ].join("\n")
      : [
          "1. 读局与定问：",
          "- 读透角色卡、世界书、开局正文与钉板，定准题材底色与内外轨配重，严守事实边界（绝不替玩家编造未经正文/设定确认的过往、关系或感受）。",
          "- 主动定问：新档不必等几十轮才出彩——眼下角色身上最具辨识度的性格毛边、主动诉求或处境，以及世界与开局里已经埋着的张力或好奇点，最能托起哪一种值得玩家亲身参与的首幕体验？此刻需要主动构思一个有意思的小局面，还是先保持克制留白？",
        ].join("\n")
    : isRejected
      ? [
          "1. 读局、拆废案与定问：",
          "- 对照废案禁区与退回原因点破旧案病灶并划清边界；仅从更早期底牌继承仍贴合正文的有效热账与休眠闲笔，同时核对近轮新坐实的事实、身份与在场/离场时间线，以及世界书与钉板新动态。",
          "- 判清眼下是同幕换路还是已落幕换幕，再定当下创作之问：跳出旧案惯性后，眼前这一阶段最值得玩家体验的究竟是什么，又是否适合主动编排或干脆放慢留白？",
        ].join("\n")
      : [
          "1. 读局、核实与定问：",
          "- 幕幅与事实核对：眼下是同幕顺推，还是已发生不可逆大转折、换舞台、大跨度跳时间或本幕核心难题落幕？（若已落幕换幕，先结算代价与余波、让身边人反应落地、未尽伏线入休眠仓、提炼 1 句大因果载入永久锚点，再立新舞台的新规矩、新代价与更深难题，不换皮重跑旧循环。）同时核对近轮新坐实的身份与在场/离场时间线。",
          "- 场记交接与玩家动向（有实料才拍板，无则略过）：近轮玩家即兴念头哪些值得放大；未核销旧切口分清“进行中待承接”“尚未接触”与“该止损”（某条切口被忽略不自动等同于玩家拒绝）；玩家是在持续投入某个方向，还是已转向新重心？世界书与钉板有无新红线或临近节点？",
          "- 主动编排 vs 留白判断：先问自己——此刻最值得让玩家经历什么？是主动编排一个更鲜活的局面/桥段，还是眼前平实日常、交心余温或独处思考本身就最有分量，后台只需静默慢煨、台前顺势轻托即可？",
        ].join("\n");

  const relationReadLine = hasPrior
    ? "  · 再读关系：分开看三件事——① 玩家近轮的举动与话语，落进角色已知的那部分拼图里被读成了什么（与原意相合、因信息缺口产生误读，还是尚未留意）；② 两人之间已经长出了怎样的实际相处方式（默契节奏、分寸边界、小摩擦与彼此影响，而非抽象好感标签）；③ 走过的真实经历如何改变了角色此刻的判断、态度与会做的选择，同时允许合理矛盾并存而不强行压平。"
    : "  · 再读关系：玩家的身份、来意与开局举动，落进角色已知的那部分拼图里是什么初始印象（与表面相合、带了职业/立场滤镜，还是尚未上心）；由此定出立体而克制的初始相处分寸与进退边界，不按模板自动亲近或敌视。";

  const outerTrackLine = hasPrior
    ? "- 世界与多方因果（外轨，按题材需要启用，纯室内日常/情感本可归零）：把玩家暂移出视野，各方（人物与组织）正按各自处境、目标、资源、职责、已知信息与现实制约独立运转——分清哪些事在玩家不在场时会自然推进、哪些事因缺条件而暂缓停滞、哪些机会会移位或过期（既不冻结世界等玩家，也不做无关播报）；近轮新坐实的身份、声望、物件或动静经合理渠道已传到哪几方、改了谁的盘算，又有谁仍按旧认知行事？各方不必互相敌对——信息差、立场差、职责分工与利益差异同样会自然撞出合作、摩擦、相互依存与谁都没完全计划过的涌现局面，同时也平等允许目标一致、直接善意、顺畅合作与无算计的平实生活。阻力守住作品规则、资源与生活常识，有天然牵动时点透「双轨联动」（私情与外压互相撬动，不硬凑）。"
    : "- 世界与多方因果（外轨，按题材需要启用，纯室内日常/情感本可归零）：把玩家暂移出视野，各方（人物与组织）正按各自处境、目标、资源、职责、已知信息与现实制约如何独立运转，哪些事会自行推进、哪些事尚待条件或有时效？各方不必互相敌对——信息差、立场差、职责分工与利益差异同样会自然生出合作、摩擦、相互依存与非预谋的涌现局面，同时也平等允许目标一致、直接善意、顺畅合作与无算计的平实生活。阻力守住规则与生活常识，有天然牵动时点透「双轨联动」（私情与外部局势互相撬动，不硬凑）。";

  const step2Tail = !hasPrior
    ? "- 首幕聚焦与缓急留白：拍板第一幕最值得展开的核心局面或相处体验，并明确哪些远景、人物过往与大暗线先压在后台慢煨，不急着一次摊光。"
    : isRejected
      ? "- 破旧套路与火候拍板：对照废案禁区避开刚被打回的旧套路，换切角、换互动方式或换主导方；扫永久锚点碑、已落微痕与休眠闲笔仓，仅自然契合时起回响；既不把刚冒头暗线提前摊牌，也不让火候已齐的热账原地打转。"
      : "- 破复读与火候拍板：对照上版推进手段与主导方，有意识换切角、换互动方式或换主导方；扫永久锚点碑、已落微痕与休眠闲笔仓，仅自然契合时起回响；既不把刚冒头暗线提前摊牌，也不让火候已齐的热账原地打转。";

  const step2 = [
    "2. 人物真实感、双向构思与局面定型（手记真正的创作重心；禁止写成流水账复述、静态人物评价作文或机械自检清单）：",
    "- 先摸清活人与局的底盘（自下而上）：",
    "  · 先读人：每个角色（伙伴、恋人、盟友、对手或路人）都有独立于玩家之外的正在过的生活与关注对象，有自己的目标、品味、办事标准、利益、顾忌、责任、能力上限与现实制约。同一件事落进不同角色手里会有不同意味与处事方式，并由此生出两种真实主动性——不只是遇危机才行动，平时也会顺着自身意愿与手头生活发起普通日常的主动举动；同时分清「特质何时被眼前之事激活、何时自然退回底色休息」，绝不让角色每次出场都机械表演性格标签。（稳固习惯只在撞上更高底线时主动破例；失算出自自身惯性与判断盲区；情感、欲望、信任与边界可非同步演化亦可顺畅同频，深层松动靠时间、具体行动承接或可见代价，通过事件、选择与互动把人物立出来，而不是写静态性格总结。）",
    relationReadLine,
    outerTrackLine,
    "- 双向发散、交叉核验与候选对比（当此刻存在主动编排空间时执行；若第 1 步已判宜安静留白或顺势续演，则直接说明留白依据，不必硬凑候选）：",
    "  · 双向互校与创意继承：主动编排不等于必须凭空原创——先鉴赏角色卡、世界书、近轮正文与玩家即兴里已有的好素材，再同时从「自上而下」（此刻最值得玩家亲身体验的感受、乐趣、悬念或关系变化，含明确授权、兴趣推测与原创机会）与「自下而上」（人物此刻的真实意愿、生活处境、能力制约与世界因果）双向构思、继承、深化或组合；让人物真实选择反哺出更好的桥段，也用人物逻辑与世界因果交叉检验每个构思——**防事后合理化：绝不先挑一个顺手的套路桥段再硬掰人物去配合；一旦发现人物按真实顾忌、认知或脾性其实不会这么走，立刻反过来重审甚至改写你原本的导演体验目标，而不是把人物拧变形。**",
    "  · 真比较、宏观连拍与取舍判断：按盘面需要提出若干本质不同的候选思路（变换发起方、互动方式、人物切面或留白与否，避开惯性套路，但不为凑数硬编陪跑选项），再用你的剧作审美与宏观节奏感做真实取舍：① 分别检视「人物可信度」与「互动趣味」——哪一个非眼前这群人物不可、靠真实选择把人立活，又留出宽阔的玩家参与、反制、接招或转向空间？清醒承认构思复杂度或逻辑自洽不等于玩家趣味，宁可果断放弃平庸点子或暂存休眠仓，也不硬塞上台；② 遵循「价值先于重量」与「当下可自足」——先让玩家切身体验到人物或相处的魅力，再考虑抬高分量与风险；纯然完整的日常与相处本身就可成立，绝不强加伏笔、转折或关系变故；③ 顺应玩家投入、不硬切节奏——玩家正兴致勃勃投入当前方向时，优先思考如何顺势深化，绝不只为“换换节奏”而强行打断；④ 允许自愿改弦与干脆退场——角色可随真实反馈与新认知自愿调整、软化、强化或放弃原先打算；若旧前提已失效或问题已提前解决，果断清退旧案与旧限制，绝不硬造替代触发或新阻力。",
    "  · 可选深思切角（全凭当前局面自取，合则用、不合则略，绝非必答清单）：① 时序与旧事增量——走过近轮共同经历后，此刻再面对同一人、同一物或同一局面，其意味、分寸或机会与上次已有何实质不同？② 人选与关系距离——眼前这一拍，由最亲近的人接手更有戏，还是让边界分明的熟人、同僚或旁观者介入反而更有化学反应？③ 当下完整 vs 前提失效——眼前这段相处是否本身已足够完整无需加戏，抑或某条旧计划的前提已经消失、该由角色自愿改弦更张或干脆作罢？",
    "- 选定持续局面、主动让位与披萨式演化：",
    "  · 明确拍板此刻最值得聚焦的主局面/桥段（若盘面确有互不抢戏的并行线也可并列，若判宜静处留白则直说留白重心），写清：① 为什么它胜过被放弃的候选（被放弃的候选即止于手记或仅留极轻的休眠闲笔，绝不硬塞上台）；② NPC 源于自身意愿与处境的主动动作、目标、现实制约与因果依据；③ 玩家接球后开放的多种走向，以及若玩家改换做法、提前解决或抽身转向，底层仍成立的诉求/约束与已失效载体如何分开处置。",
    "  · 持续投入、即兴吸收与转向让位：玩家持续投入某方向时，以玩家实际选择为新起点再展开横向/纵深可能性（挖掘更深的关系变化、新筹码、新侧面或意外后果，绝不只做同场景/同动作/同物件的表层换皮）；其余平行方向按新局面自然融合进主轴、暂时让步、潜伏入④⑤、独立演化或自然过期失效（未被选中的方向绝不自动等同于玩家拒绝，亦不强维持固定配比）。若玩家或正文临时生出比旧预案更有潜力的方向，主动让位、吸收、融合与重编，绝不因旧布局复杂或投入较多而执着维护旧案；若原局面背后的体验价值能顺新路径换载体承接则自然转译，否则干脆放手不拉轨。",
    step2Tail,
    "- 若文末附带 `<conditional_director_lenses>` 或 `<active_narrative_modules>`，请把其中贴合当下盘面的追问或模块自然融入上述构思，不合或前提不成立则直接按实情略过，严禁逐条打卡塞满。",
  ].join("\n");

  const step3 = [
    "3. 把推演折成台前可演的抓手（后台敢想几步，台前只演眼前一拍——绝不在单张切口里替玩家演穿多个决策节点；剥去底牌真相，只留台面可感知的表象、阻力、反差或动作门槛；无需在此逐条预写完整引子列表，拍板核心决策后直接在落盘区一次写成）：",
    `- 台前定调拍板：各半句定未来 3~5 轮的「场域气压」（若激活故事基调或自定义附注，把对应气质直接折进「场域气压」与选材）、「关系与分寸」水位锚点，以及是否${hasPrior ? "立/沿用" : "立"}公开「世界重力」。`,
    "- 切口投影思路（简明定选材与呼吸即可，绝不设凑数配额）：从第 2 步选定的局面与人物真实意图出发，有几条真正鲜活、载体可替换的入口就推几条上台，兼顾让玩家顺接、试探、静处或抽身的空间；按当下气氛按需选用以下切口类型，不必凑齐：行动推进、贴身互动、停步盘点、借物唤忆、环境喘息或舞台摆盘，绝不为凑数硬塞平庸点子或第 2 步落选的候选，也不以留白为借口省略本应主动提供的鲜活切面。",
    `- \`[微痕]\` 取舍：决定是否配 1 条细微表象（密闭、独处或高情绪场景只取贴身细微处或留空${hasPrior ? "；休眠旧线临近自然回响前可先借此轻刷记忆，久候未落可换切面或撤下" : ""}）。`,
  ].join("\n");

  return [
    collaborationIntro,
    "",
    "【创作准则】",
    ...buildBrainCoreGuidelines(hasPrior),
    "",
    "【幕后编剧手记（在落盘前完成真正的创作思考，字数不限）】",
    step1,
    step2,
    step3,
    "",
    "【落盘格式】",
    "手记推演完后，严格用以下三段自然分隔符精炼输出（勿用代码块包裹，第三段结束后勿附额外文字；手记内部勿使用会触发分段误判的独立【后台底牌】【台前引子】等方括号标题行）：",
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
    ...(hasPrior
      ? [
          "（仅你自己下次可见；**支持增量减负**：若上期后台底牌的远景骨架与核心暗线仍完全有效、仅需刷新台前风向/切口或微调下方台账条目，可直接在此区首行写 `[沿用]`（或达到复核阀值并确认无须重写时写 `[沿用并已复核]`），系统将原样零损耗保留旧底牌；仅当发生换幕、大转折、核心热账结清、选定新主局面或底牌失真时才完整改写以下五区骨架。切勿为了赶写台前把具体人名、物件、数字、承诺与认知错位概括缩水。）",
        ]
      : [
          "（仅你自己下次可见，分五区建立弹性战略骨架；④热账与⑤休眠仓内具体人名、物件、数字、承诺、时间线与认知错位保留实料，勿抄未进场设定）",
        ]),
    `①【题材底色与红线】：体验重心（人物线/世界线配重）、世界规则重力、已确认路线与钉板红线${hasPrior ? "（区分阶段性日常喘息与玩家长期转向）" : ""}。`,
    `②【远景主轴与长期关系】：核心长程主轴与关系张力方向（有几条真正成立就记几条，不硬凑多线；只锚定当前主要拉扯与可能方向，玩家随时可改写、延迟或拒绝，严禁替玩家写死终局心愿或结局定论${hasPrior ? "；换幕/换卷时写清新舞台的新规矩、新代价与更深难题" : ""}）。`,
    "③【当前中观一幕与选定局面】：本幕核心课题或相处体验、当前选定发展的持续局面/桥段（含 NPC 源于自身意愿的主动目标、因果依据、开放走向与玩家转向时的改道/收束弹性）、自然收束与代价/情绪结算条件（不设死板轮次倒计时），以及防支线抢戏边界。",
    `④【各方力场、热账与演化条件】：关键角色与势力此刻正在过的生活与关注对象、目标与现实制约、连带的惯性/盲区、${hasPrior ? "对玩家近来举动的现行读法与已经长出的实际相处方式/意愿尺度" : "对玩家的初始印象与初始相处分寸"}、深层松口前提（若有心结/戒心）与离线动向（保留真实矛盾与动态变化，不贴静态标签）；仍在生效的因果热账、具体物证、在场/状态锚点、信息差与联动接口；标清各焦点当前火候（刚冒头 / 酝酿中 / 火候已齐待推进）及不依赖玩家配合的演化临界点（${hasPrior ? "已结清或失效的果断移出，勿抄未进场设定" : "勿抄未进场设定"}）。`,
    hasPrior
      ? "⑤【休眠闲笔仓】：暂未动用的小人情、物件来历、旧印象与人物伏线，按「- 名称：具体细节与出处」单行增量维护；穿当下自洽的日常外壳、只作高弹性隐患绝不暗中拉轨，原样保留有效旧条、按需追加新条、仅删已兑现或彻底失效旧条。"
      : "⑤【休眠闲笔仓】：开局暂未展开、日后境遇变化时可自然回响的小人情、物件来历、旧印象与人物伏线，按「- 名称：具体细节与出处」单行保存（穿日常自洽外壳、只作高弹性隐患，勿抄无关背景设定）。",
    "【可选结构化台账指令（可附于本区末尾，即使 `[沿用]` 底牌亦可独立输出；无变更请整行省略，严禁硬凑）】",
    "- [态势时钟] ID｜短标题｜类型：客观期限/事件压力｜当前/满格｜推进中/休眠/已结算｜条件：具体推进条件｜溢出：满格后果（仅用于持续逼近的后台局势/期限/调查，纯日常本留空；严格区分「客观期限钟」与「事件压力钟」：客观期限钟仅按剧情真实流逝时间/跨时段推进，短对话或单次试探不计步；事件压力钟不写死小时数，按传闻/试探/调查事件推进，严禁混为一谈。已有时钟的当前进度由系统与场记权威维护，常规续脉请勿手动加格；仅当确认存在漏记跳时或明显偏差需纠偏时，才附「｜校准：目标/满格｜校准理由：依据」）",
    "- [权限与分寸] 角色名：一句可观测的当前行为边界或已开放权限（禁用数值好感打分）",
    "- [硬底账] ID｜局势标题｜关联方：甲、乙｜诉求：...｜底线：...｜筹码：...｜交换口：...｜失效条件：...｜台前边界：一句正向摄影机可见行为边界｜台前状态：在场/暂隐（可选；仅用于存在明确博弈/筹码交换/阳谋对峙或关键底线约束的局势，最多 1~2 条；台前边界只写角色当面可见的话术/姿态/动作门槛，严禁照抄底线或写「绝不泄露/透露XX秘密词」；关联方未直接约束当前场景或实时交互时标 `暂隐` 仅后台保活不注入台前，纯日常/温情戏严禁硬凑，禁用通用好感/成功率数值表）",
    "- [归档事实] [F楼层] 需长期记住的冷事实｜类型：事实/主观/推测/计划｜涉及：人物A、人物B｜知情：角色A（热账退场沉淀至无损冷库时使用）",
    ...(hasPrior
      ? [
          "- [事实勘误] EV_ID或F楼层：修正后的准确陈述｜类型：事实/主观/推测/计划｜涉及：...｜知情：...（仅当下方存在 `[待复核]` 存疑记录需单点纠偏时使用）",
          "- [伏笔回收] 焦点或TR_ID｜本轮在正文实质兑现叙事作用的结果（仅当已落微痕的悬念、情感呼应或因果作用已在正文实质兑现时使用；准备未来呼应或物件单纯重现均不算回收；不强求必须由玩家亲自互动才可回收，且回收后该道具/意象仍可在后续自然复用）",
          "- [硬底账退场] ID或标题｜已解决/已失效｜原因（当某条硬底账已破局、绕过、失效或玩家彻底脱离时及时退场）",
          "- [聚焦状态] 铺开/收束/流产｜焦点名｜简短原因（可选；当聚焦焦点自然落幕或冷处理需无痛散回多向铺开时使用）",
        ]
      : []),
    "",
    "===【当期台前风向与引子】===",
    "（直接按手记拍板一次写成完整精炼句，不含任何后台秘密与反向剧透禁令；系统会自动剥离行首 [L1]/[L2]/[L3]/[退路] 与 `[前置：L1]`/`｜前置：L1` 等后台调度标签，绝不会露给正文写手；**不设硬性条数配额**——有几条真正值得推上台前的独立活切口就输出几条，绝不为凑数硬塞平庸点子或落选废案，也不以留白为借口省略本应主动提供的鲜活切面；单盒受引擎容量保护最多收纳 6 条；若当前确宜清空旧盒且暂不递新卡，写 `- 暂无新切口`；勿在次顺位切口上标 `[就绪]`）",
    "场域气压：一句话无剧透的未来 3~5 轮整体气氛基调与节奏松紧（若激活了故事基调或风味附注，将对应气质自然折入此句）",
    hasPrior
      ? "关系与分寸：一句话正向锚定核心角色跨场成立的真实关系基线与相处水位（聚焦称谓尺度、信任分寸、个人底线与自然性格毛边；单场临时业务/签字/交易门槛放进 [硬底账] 或当期切口，勿把单轮即逝的表面情绪或临时局势限制写进此栏）"
      : "关系与分寸：一句话正向锚定核心角色开局跨场成立的真实关系起点、进退分寸与个人边界（聚焦人物本身的关系底线与自然性格毛边；临时业务/签字/交易门槛放进 [硬底账] 或当期切口，勿把单轮即逝的表面情绪或临时局势限制写进此栏）",
    hasPrior
      ? "世界重力：（可选，沿用上期请照写或改写，无需或纯日常/情感本直接留空即撤下；含修炼进阶、资源消耗、硬核规则或钉板成长红线时，用 1 句公开常识标明阻力与时间成本，零剧透）"
      : "世界重力：（可选，纯日常/情感本直接留空不写；含修炼进阶、资源消耗、硬核规则或钉板成长红线时，用 1 句公开常识标明阻力与时间成本，零剧透）",
    "1. 首选引子（写成 1~2 句紧贴当下氛围的实心敞开门：从已选定局面与人物真实意图投影而出，借具体物件、动作、对话落差或盘点契机作可替换载体，点到玩家接球前即止，保持具体可演不退化为空泛摘要或 if/else 剧本树，不替玩家写决定或心理；若处于「纵深聚焦」，以玩家实际选择为新起点再展开横向/纵深可能性——仅在存在真实先后前置时标 [L1]/[L2]/[L3] 与 `[前置：L1]`，也完全可横向多向分支或按需保留少量平行方向，每条带来实质新维度不倒带重演）｜适用时机：具体对话、情绪或节奏空档｜角色当下态度：写角色此刻自然外显的当下姿态、基于自身生活与意愿的外显的态度倾向、主动念头或顾忌表现（真实私心、误读原因与深层松口前提全留④区），未被碰到的性格标签允许自然休息，及触碰底线时的具体反应方式；勿绑定一次性开场载体动作或易随对话缓和的起手情绪（禁抽象心理八股；无在场角色写处境压力）",
    "2. 其余独立活切口（按局面真实需要继续编号列出，不强凑条数；铺开期互不依赖、无隐式先后顺序，载体可随玩家路线自然替换；纵深聚焦期按需标 `[L2][前置：L1]` 纵向承接、写同局面横向分支/平行切口，并按需留出标 `[退路]` 的低重力换气/转场切口方便玩家无痛抽身）｜适用时机：具体对话、场面或换气契机｜角色当下态度：...",
    hasPrior
      ? "- [微痕] （可选，留空或写「无」即撤下；沿用上期请完整照写或改写）焦点：人物或暗线名｜意象：30~60字不含底牌的具体表象、器物、风声或在场角色细微反应｜载体：该细节自然浮现所需的场景或人物前提"
      : "- [微痕] （可选，不合适则不写）焦点：人物或暗线名｜意象：30~60字不含底牌的具体表象、器物、风声或在场角色细微反应｜载体：该细节自然浮现所需的场景或人物前提",
  ].join("\n");
}

export function buildBrainInitPrompt(
  ctx: HarvestedContext,
  state: NdeV5State,
  wakeReason = "",
  options?: { narrativeProfile?: NarrativeProfile; rhythmProfile?: RhythmProfile }
): {
  systemPrompt: string;
  userPrompt: string;
} {
  const effectiveNarrativeProfile =
    options?.narrativeProfile ?? resolveEffectiveNarrativeProfile(state, null).profile;
  const narrativeModulesSection = formatActiveNarrativeModulesSection(effectiveNarrativeProfile);
  const rhythmPromptLine = formatRhythmPromptLine(options?.rhythmProfile);

  const directivesText = state.directives
    .filter((d) => d.enabled)
    .map((d, i) => `${i + 1}. ${d.text}`)
    .join("\n");

  const rejectedText = (state.macro.rejectedDrafts || [])
    .map((r, i) => `${i + 1}. [F${r.floor} 废案] ${r.summary} —— 玩家退回原因：${r.reason}`)
    .join("\n");

  const isRejectedReplan =
    Boolean(state.macro.pendingRejectedReplan) || (state.macro.rejectedDrafts || []).length > 0;

  const systemPrompt = buildBrainSystemPrompt({
    isInit: true,
    isRejected: isRejectedReplan,
  });

  const historyText = (ctx.historicalSummaries || [])
    .map((h) => `[F${h.floor} 摘要] ${h.summary}`)
    .join("\n");

  const recentText = ctx.recentTurns
    .map((t) => `[F${t.floor} ${t.role}] ${t.summary ? `摘要:${t.summary}\n` : ""}${t.proseExcerpt}`)
    .join("\n\n");

  const hasSplitWorldbook =
    ctx.staticWorldbookLore !== undefined || ctx.dynamicWorldbookLore !== undefined;
  const staticWbText = hasSplitWorldbook ? String(ctx.staticWorldbookLore || "").trim() : "";
  const dynamicWbText = hasSplitWorldbook
    ? String(ctx.dynamicWorldbookLore || "").trim()
    : String(ctx.activeWorldbookLore || "").trim();
  const hasAnyWb = Boolean(staticWbText || dynamicWbText);

  const isBlankCard = !ctx.charCardBio && !hasAnyWb;

  const initConditionalOperatorsSection = formatTailConditionalOperatorsSection(
    state,
    ctx.lastFloor,
    {
      isInit: true,
      isRejected: isRejectedReplan,
      narrativeProfile: effectiveNarrativeProfile,
      hasWorldbook: hasAnyWb,
    }
  );

  // Prefix-cache friendly ordering:
  // 1) Pure static prefix (objective identity anchor + char card + static blue-light worldbook with FIXED header)
  // 2) Slow append-only layer (external chronicle + early history)
  // 3) Periodic / volatile layer (directives / rejected / dynamic green-light+EJS worldbook + catalog / MVU / recent prose)
  // 4) Tail recency slot (<conditional_director_lenses> + <active_narrative_modules> right after recent prose, maximizing Recency Bias while keeping the entire prefix cache intact)
  const initBudgetCap = Math.max(24_000, Math.round((ctx.budgets?.totalChars || 145_000) * 1.15));
  const userPrompt = enforcePromptSectionBudget(
    [
      {
        key: "header",
        priority: 0,
        text: formatObjectiveIdentityAnchor(ctx, { blankCardHint: isBlankCard }),
      },
      { key: "charBio", priority: 1, minChars: 1600, text: ctx.charCardBio ? `\n${ctx.charCardBio}` : "" },
      {
        key: "staticWb",
        priority: 2,
        minChars: 1600,
        text: staticWbText
          ? `\n【常驻世界观设定（蓝灯静态·已过滤第三方自动总结）】\n${staticWbText}`
          : !hasAnyWb
            ? "\n【世界书】无已激活词条（按极简设定处理，贴近正文自然展开）"
            : "",
      },
      {
        key: "extChronicle",
        priority: 3,
        keepTail: true,
        minChars: 800,
        text: formatExternalMemoryChronicleSection(ctx),
      },
      {
        key: "history",
        priority: 3,
        keepTail: true,
        minChars: 800,
        text: historyText ? `\n【早年剧情编年史（历史摘要）】\n${historyText}` : "",
      },
      {
        key: "wakeReason",
        priority: 0,
        text: wakeReason.trim() ? `\n【📡 本次编排触发说明】${wakeReason.trim()}` : "",
      },
      {
        key: "directives",
        priority: 0,
        text: directivesText
          ? `\n【📌 玩家场外愿望与红线钉板（方向罗盘与护栏，非即时点菜）】\n${directivesText}`
          : "",
      },
      { key: "rhythm", priority: 0, text: rhythmPromptLine ? `\n${rhythmPromptLine}` : "" },
      {
        key: "rejected",
        priority: 1,
        text: rejectedText
          ? `\n【⚠️ 废案禁区（玩家已打回，严禁换汤不换药复刻）】\n${rejectedText}`
          : "",
      },
      {
        key: "dynamicWb",
        priority: 2,
        minChars: 1600,
        text: dynamicWbText
          ? `\n【当前动态触发世界书${ctx.controllerActiveTitles?.length ? `（含动态生效：${ctx.controllerActiveTitles.join("、")}）` : "（绿灯触发/动态控制器）"}】\n${dynamicWbText}`
          : "",
      },
      {
        key: "wbCatalog",
        priority: 3,
        minChars: 600,
        text: ctx.worldbookCatalogText
          ? `\n【世界书其余未展开词条目录（含角色/聊天书简短预览，共 ${ctx.worldbookCatalogCount || 0} 条，供识别潜在线索与宏观排布远线参考，勿凭空自造冲突设定）】\n${ctx.worldbookCatalogText}`
          : "",
      },
      { key: "mvu", priority: 2, minChars: 600, text: formatMvuPromptSection(ctx) },
      { key: "extLedger", priority: 2, minChars: 800, text: formatExternalMemoryLedgerSection(ctx) },
      {
        key: "recentProse",
        priority: 0,
        text: `\n【近轮真实正文（最高事实基准）】\n${recentText || "（尚无正文）"}`,
      },
      { key: "conditionalOperators", priority: 0, text: initConditionalOperatorsSection },
      { key: "narrativeModules", priority: 0, text: narrativeModulesSection },
      {
        key: "tail",
        priority: 0,
        text: `\n请先写《幕后编剧手记》推演，再按三段自然分隔符精炼落盘：`,
      },
    ],
    initBudgetCap
  );

  return { systemPrompt, userPrompt };
}

const PROMPT_OFF_WINDOW_TRACE_PROSE_LIMIT = 4;
const PROMPT_OFF_WINDOW_TRACE_MAX_CHARS = 500;

export type DeliveredFloorProseState =
  | "full_exact"
  | "truncated"
  | "summary_only"
  | "swipe_mismatch"
  | "absent";

export interface DeliveredFloorProseAssessment {
  state: DeliveredFloorProseState;
  deliveredSwipeId?: number;
  /** True when the delivered prompt text cut part of this turn's proseExcerpt (e.g. budget trim). */
  budgetTrimmed?: boolean;
}

export interface DeliveredProseVisibilityIndex {
  proseSectionLabel: string;
  fullProseByFloor: Map<number, HarvestedTurn[]>;
  deliveredFullProseText: string;
  summaryOnlyByFloor: Map<number, HarvestedTurn[]>;
  historicalSummaryFloors: Set<number>;
}

function isUsableDeliveredProse(prose: string | undefined): boolean {
  const s = String(prose || "").trim();
  if (s.length < 4) return false;
  if (/^\[本轮正文未产出/.test(s)) return false;
  return true;
}

/**
 * Builds a deterministic visibility index strictly from the FINAL prose & summary slices
 * actually delivered to a specific model call (Brain Tick vs Writers' Room):
 * - Accounts for summary-only / <=200-char chronicle slices (e.g. Writers' Room turns older than last 10).
 * - Accounts for upstream harvester truncation (`wasTruncated` / `…[中段省略]…`) and post-render/budget cuts.
 * - Accounts for exact floor + assistant role + Swipe ID match.
 */
export function buildDeliveredProseVisibility(input: {
  fullProseTurns: HarvestedTurn[];
  deliveredFullProseText: string;
  summaryOnlyTurns?: HarvestedTurn[];
  historicalSummaries?: Array<{ floor: number; summary: string }>;
  proseSectionLabel: string;
}): DeliveredProseVisibilityIndex {
  const fullProseByFloor = new Map<number, HarvestedTurn[]>();
  for (const t of input.fullProseTurns || []) {
    if (!t || t.role !== "assistant" || typeof t.floor !== "number" || !Number.isFinite(t.floor)) {
      continue;
    }
    const list = fullProseByFloor.get(t.floor) || [];
    list.push(t);
    fullProseByFloor.set(t.floor, list);
  }

  const summaryOnlyByFloor = new Map<number, HarvestedTurn[]>();
  for (const t of input.summaryOnlyTurns || []) {
    if (!t || t.role !== "assistant" || typeof t.floor !== "number" || !Number.isFinite(t.floor)) {
      continue;
    }
    const list = summaryOnlyByFloor.get(t.floor) || [];
    list.push(t);
    summaryOnlyByFloor.set(t.floor, list);
  }

  const historicalSummaryFloors = new Set<number>();
  for (const h of input.historicalSummaries || []) {
    if (h && typeof h.floor === "number" && Number.isFinite(h.floor) && String(h.summary || "").trim()) {
      historicalSummaryFloors.add(h.floor);
    }
  }

  return {
    proseSectionLabel: input.proseSectionLabel,
    fullProseByFloor,
    deliveredFullProseText: String(input.deliveredFullProseText || ""),
    summaryOnlyByFloor,
    historicalSummaryFloors,
  };
}

/**
 * Assesses whether a trace provenance ref's exact floor + Swipe complete prose is genuinely
 * visible in the final prompt delivered to the model. Conservative by default: whenever full
 * visibility cannot be confirmed, returns a non-full state instead of claiming full prose is provided.
 */
export function assessTraceProseRefVisibility(
  ref: Pick<TraceProseSourceRef, "floor" | "swipeId">,
  visibility: DeliveredProseVisibilityIndex
): DeliveredFloorProseAssessment {
  const refSwipeValid = typeof ref.swipeId === "number" && Number.isFinite(ref.swipeId);
  const fullTurns = visibility.fullProseByFloor.get(ref.floor);

  if (fullTurns && fullTurns.length > 0) {
    const floorHeader = `[F${ref.floor} assistant]`;
    if (visibility.deliveredFullProseText.includes(floorHeader)) {
      const matchedTurn = refSwipeValid
        ? fullTurns.find(
            (t) => typeof t.swipeId === "number" && Number.isFinite(t.swipeId) && t.swipeId === ref.swipeId
          )
        : undefined;
      if (!matchedTurn) {
        const firstSwipe = fullTurns.find(
          (t) => typeof t.swipeId === "number" && Number.isFinite(t.swipeId)
        )?.swipeId;
        return {
          state: "swipe_mismatch",
          ...(typeof firstSwipe === "number" ? { deliveredSwipeId: firstSwipe } : {}),
        };
      }
      if (!isUsableDeliveredProse(matchedTurn.proseExcerpt)) {
        if (String(matchedTurn.summary || "").trim().length > 0) {
          return { state: "summary_only", deliveredSwipeId: matchedTurn.swipeId };
        }
        return { state: "absent", deliveredSwipeId: matchedTurn.swipeId };
      }
      const verbatimDelivered = visibility.deliveredFullProseText.includes(matchedTurn.proseExcerpt);
      if (!verbatimDelivered) {
        return {
          state: "truncated",
          deliveredSwipeId: matchedTurn.swipeId,
          budgetTrimmed: true,
        };
      }
      if (Boolean(matchedTurn.wasTruncated) || matchedTurn.proseExcerpt.includes("…[中段省略]…")) {
        return { state: "truncated", deliveredSwipeId: matchedTurn.swipeId };
      }
      return { state: "full_exact", deliveredSwipeId: matchedTurn.swipeId };
    }
  }

  const summaryTurns = visibility.summaryOnlyByFloor.get(ref.floor);
  if (summaryTurns && summaryTurns.length > 0) {
    const hasMatchingSwipe =
      refSwipeValid &&
      summaryTurns.some(
        (t) => typeof t.swipeId === "number" && Number.isFinite(t.swipeId) && t.swipeId === ref.swipeId
      );
    if (!hasMatchingSwipe) {
      const firstSwipe = summaryTurns.find(
        (t) => typeof t.swipeId === "number" && Number.isFinite(t.swipeId)
      )?.swipeId;
      return {
        state: "swipe_mismatch",
        ...(typeof firstSwipe === "number" ? { deliveredSwipeId: firstSwipe } : {}),
      };
    }
    return { state: "summary_only", deliveredSwipeId: ref.swipeId };
  }

  if (visibility.historicalSummaryFloors.has(ref.floor)) {
    return { state: "summary_only" };
  }

  return { state: "absent" };
}

function refNeedsArchiveExpansion(
  ref: TraceProseSourceRef,
  vis: DeliveredFloorProseAssessment
): boolean {
  if (vis.state === "full_exact") return false;
  if (vis.state === "truncated" && Boolean(ref.truncated) && !vis.budgetTrimmed) return false;
  return true;
}

function formatBoundedPromptProse(text: string, maxChars: number, alreadyTruncated?: boolean): {
  text: string;
  truncated: boolean;
} {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= maxChars) {
    return { text: clean, truncated: Boolean(alreadyTruncated) };
  }
  const head = Math.floor(maxChars * 0.45);
  const tail = Math.max(40, maxChars - head);
  return {
    text: `${clean.slice(0, head)} …[中段省略]… ${clean.slice(-tail)}`,
    truncated: true,
  };
}

/**
 * Formats plantedTraces for Brain Tick / Writers Room under V2 pure-provenance rules:
 * - NEVER injects v2 planned motif as confirmed prose fact.
 * - Judges prose visibility strictly against the FINAL delivered prose range for the target model
 *   (accounting for summary/snippet-only turns, truncation/budget trim, floor, and Swipe ID).
 * - Reuses prompt prose via pointer ONLY when full exact matching prose is confirmed delivered.
 * - Otherwise honestly discloses summary/truncation/Swipe mismatch/absence and attaches bounded
 *   archived prose (existing 4-item / 500-char engineering guardrails) or marks folded/unconfirmed.
 * - Preserves legacy saves honestly without re-pushing or fabricating new verification.
 */
export function formatPlantedTracesForPrompt(
  traces: PlantedTraceRecord[],
  ctx: HarvestedContext,
  opts: {
    maxItems: number;
    includeAgeTag: boolean;
    visibility: DeliveredProseVisibilityIndex;
  }
): { text: string; hasV2Records: boolean; allLegacyRecords: boolean } {
  const list = traces.slice(-opts.maxItems);
  if (list.length === 0) {
    return { text: "", hasV2Records: false, allLegacyRecords: false };
  }
  const { visibility } = opts;
  const hasV2Records = list.some((p) => p.provenanceVersion === 2);
  const allLegacyRecords = list.every((p) => p.provenanceVersion !== 2);

  const expandedArchiveV2Ids = new Set<string>();
  const unpaidNeedsArchive = list.filter((p) => {
    if (p.provenanceVersion !== 2 || p.status === "paid_off" || p.status === "retired") return false;
    const refs = Array.isArray(p.proseRefs) ? p.proseRefs : [];
    return refs.some((r) => refNeedsArchiveExpansion(r, assessTraceProseRefVisibility(r, visibility)));
  });
  for (const item of unpaidNeedsArchive.slice(-PROMPT_OFF_WINDOW_TRACE_PROSE_LIMIT)) {
    expandedArchiveV2Ids.add(`${item.id}@${item.floor}`);
  }

  const lines = list.map((p) => {
    if (p.status === "paid_off") {
      const summary = p.payoffNote || p.echo || "已由总编剧结算回收";
      return `- [${p.id}｜F${p.floor} · 焦点：${p.focus} · 已回收@F${p.payoffFloor ?? p.floor}] ${summary}`;
    }
    const age = Math.max(0, ctx.lastFloor - (p.floor || 0));
    const matureTag = opts.includeAgeTag && age >= 6 ? ` · 已沉淀${age}楼可回查` : "";

    if (p.provenanceVersion === 2) {
      const refs = Array.isArray(p.proseRefs) ? p.proseRefs : [];
      const sourceFloors =
        Array.isArray(p.sourceFloors) && p.sourceFloors.length > 0 ? p.sourceFloors : [p.floor];
      const floorSpanLabel =
        sourceFloors.length > 1
          ? `F${p.floor}（覆盖 F${sourceFloors.join("/F")} · Swipe #${p.swipeId}）`
          : `F${p.floor} (Swipe #${p.swipeId})`;
      const gapNote =
        Array.isArray(p.uncoveredFloors) && p.uncoveredFloors.length > 0
          ? `；⚠️ 另有漏跑楼层 F${p.uncoveredFloors.join("/F")} 缺失正文留档，无法确认其间落笔`
          : "";

      if (p.provenanceStatus === "prose_unavailable" || refs.length === 0) {
        const factRefNote =
          Array.isArray(p.relatedFactIds) && p.relatedFactIds.length > 0
            ? `（关联场记账本 ${p.relatedFactIds.join(",")} 仅为摘要，非正文原句）`
            : "";
        return `- [${p.id}｜${floorSpanLabel} · 焦点：${p.focus}${matureTag} · 切口已核销防重推·缺正文留档无法确认] 场记已核销该微痕卡（防重推），但核销时未捕获对应楼层正文，无法确认正文是否落笔或写了哪些细节${factRefNote}；严禁当作已发生事实。`;
      }

      const assessed = refs.map((ref) => ({
        ref,
        vis: assessTraceProseRefVisibility(ref, visibility),
      }));
      const fullExactItems = assessed.filter((a) => a.vis.state === "full_exact");
      const truncatedInWindowItems = assessed.filter(
        (a) => a.vis.state === "truncated" && !refNeedsArchiveExpansion(a.ref, a.vis)
      );
      const needsArchiveItems = assessed.filter((a) => refNeedsArchiveExpansion(a.ref, a.vis));

      const formatRefTag = (r: TraceProseSourceRef) => `F${r.floor} (Swipe #${r.swipeId})`;

      if (needsArchiveItems.length === 0 && truncatedInWindowItems.length === 0) {
        const fullLabel = fullExactItems.map((a) => formatRefTag(a.ref)).join("、");
        return `- [${p.id}｜${floorSpanLabel} · 焦点：${p.focus}${matureTag} · 切口已核销防重推·实际兑现未证实] 关联正文见本提示词${visibility.proseSectionLabel}中的 ${fullLabel} 完整正文（原案不作事实传入，系统未判真伪，请直接核对对应楼层正文，仅正文明确写出的细节可作数${gapNote}）。`;
      }

      if (needsArchiveItems.length === 0 && truncatedInWindowItems.length > 0) {
        const parts: string[] = [];
        if (fullExactItems.length > 0) {
          parts.push(
            `完整正文见本提示词${visibility.proseSectionLabel}中的 ${fullExactItems
              .map((a) => formatRefTag(a.ref))
              .join("、")}`
          );
        }
        const truncLabel = truncatedInWindowItems.map((a) => formatRefTag(a.ref)).join("、");
        parts.push(
          `本提示词${visibility.proseSectionLabel}中的 ${truncLabel} 原文已截断省略中段，未提供完整全文（无法确认省略部分是否另有落笔）`
        );
        return `- [${p.id}｜${floorSpanLabel} · 焦点：${p.focus}${matureTag} · 切口已核销防重推·实际兑现未证实·正文已截断] ${parts.join("；")}（原案不作事实传入，系统未判真伪，仅可见正文明确写出的细节可作数${gapNote}）。`;
      }

      if (!expandedArchiveV2Ids.has(`${p.id}@${p.floor}`)) {
        const foldedReasons = needsArchiveItems.map(({ ref, vis }) => {
          if (vis.state === "summary_only") {
            return `本提示词仅含 F${ref.floor} 摘要/简摘（未提供完整正文）`;
          }
          if (vis.state === "swipe_mismatch") {
            const liveTag =
              typeof vis.deliveredSwipeId === "number" ? `Swipe #${vis.deliveredSwipeId}` : "未知 Swipe";
            return `本提示词中 F${ref.floor} 为 ${liveTag}（与核销时 Swipe #${ref.swipeId} 不一致，不可当作该微痕核销正文）`;
          }
          if (vis.state === "truncated") {
            return `本提示词中 F${ref.floor} (Swipe #${ref.swipeId}) 正文已截断（未提供完整全文）`;
          }
          return `本提示词未提供 F${ref.floor} (Swipe #${ref.swipeId}) 完整正文`;
        });
        const extraVisibleNotes: string[] = [];
        if (fullExactItems.length > 0) {
          extraVisibleNotes.push(
            `另见本提示词${visibility.proseSectionLabel}中的 ${fullExactItems
              .map((a) => formatRefTag(a.ref))
              .join("、")} 完整正文`
          );
        }
        if (truncatedInWindowItems.length > 0) {
          extraVisibleNotes.push(
            `另本提示词${visibility.proseSectionLabel}中的 ${truncatedInWindowItems
              .map((a) => formatRefTag(a.ref))
              .join("、")} 原文已截断，未提供完整全文`
          );
        }
        const extraSuffix = extraVisibleNotes.length > 0 ? `；${extraVisibleNotes.join("；")}` : "";
        return `- [${p.id}｜${floorSpanLabel} · 焦点：${p.focus}${matureTag} · 切口已核销防重推·实际兑现未证实·无法确认完整正文] ${foldedReasons.join("；")}，且较早楼层原始正文留档已折叠${extraSuffix}（原案不作事实传入，无法确认完整落笔，请结合既有底牌与冷库审慎核对，勿假定完整原文已提供${gapNote}）。`;
      }

      const perRefCap = Math.max(
        180,
        Math.floor(PROMPT_OFF_WINDOW_TRACE_MAX_CHARS / Math.max(1, needsArchiveItems.length))
      );
      const archiveSnippets = needsArchiveItems.map(({ ref, vis }) => {
        const bounded = formatBoundedPromptProse(ref.excerpt, perRefCap, ref.truncated);
        const truncNote = bounded.truncated ? "（首尾结构化留档，中段已省略，非完整全文）" : "";
        if (vis.state === "summary_only") {
          return `F${ref.floor} (Swipe #${ref.swipeId}) 在本提示词仅含摘要/简摘未提供完整正文，以下附核销时原始正文留档${truncNote}：「${bounded.text}」`;
        }
        if (vis.state === "swipe_mismatch") {
          const liveTag =
            typeof vis.deliveredSwipeId === "number" ? `Swipe #${vis.deliveredSwipeId}` : "未知 Swipe";
          return `本提示词中 F${ref.floor} 为 ${liveTag}（与核销时 Swipe #${ref.swipeId} 不一致，不可当作该微痕核销正文），以下附核销时 F${ref.floor} (Swipe #${ref.swipeId}) 原始正文留档${truncNote}：「${bounded.text}」`;
        }
        if (vis.state === "truncated") {
          return `本提示词中 F${ref.floor} (Swipe #${ref.swipeId}) 正文已截断未提供完整全文，以下附核销时原始正文留档${truncNote}：「${bounded.text}」`;
        }
        return `F${ref.floor} (Swipe #${ref.swipeId}) 原始正文留档${truncNote}：「${bounded.text}」`;
      });

      const prefixNotes: string[] = [];
      if (fullExactItems.length > 0) {
        prefixNotes.push(
          `另见本提示词${visibility.proseSectionLabel}中的 ${fullExactItems
            .map((a) => formatRefTag(a.ref))
            .join("、")} 完整正文`
        );
      }
      if (truncatedInWindowItems.length > 0) {
        prefixNotes.push(
          `另本提示词${visibility.proseSectionLabel}中的 ${truncatedInWindowItems
            .map((a) => formatRefTag(a.ref))
            .join("、")} 原文已截断未提供完整全文`
        );
      }
      const prefixStr = prefixNotes.length > 0 ? `${prefixNotes.join("；")}；` : "";
      return `- [${p.id}｜${floorSpanLabel} · 焦点：${p.focus}${matureTag} · 切口已核销防重推·实际兑现未证实] 原案不作事实传入，系统未判真伪，请自核正文实际落笔（${prefixStr}${archiveSnippets.join("；")}${gapNote}）。`;
    }

    return `- [${p.id}｜F${p.floor} · 焦点：${p.focus}${matureTag} · 旧档历史记录·未经来源留档核验] 历史微痕记录：${p.echo}（旧版台账曾直接记录原案、无正文留档核验，呼应前请结合前情谨慎核对）`;
  });

  return { text: lines.join("\n"), hasV2Records, allLegacyRecords };
}

export function buildBrainTickPrompt(
  ctx: HarvestedContext,
  state: NdeV5State,
  wakeReason = "",
  options?: { narrativeProfile?: NarrativeProfile; rhythmProfile?: RhythmProfile }
): {
  systemPrompt: string;
  userPrompt: string;
} {
  const effectiveNarrativeProfile =
    options?.narrativeProfile ?? resolveEffectiveNarrativeProfile(state, null).profile;
  const narrativeModulesSection = formatActiveNarrativeModulesSection(effectiveNarrativeProfile);
  const rhythmPromptLine = formatRhythmPromptLine(options?.rhythmProfile);
  const directivesText = state.directives
    .filter((d) => d.enabled)
    .map((d, i) => `${i + 1}. ${d.text}`)
    .join("\n");
  const directiveChangePending = hasUnappliedDirectiveChange(state);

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

  const systemPrompt = buildBrainSystemPrompt({
    isInit: false,
    isRejected: isRejectedReplan,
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

  const priorSection = isRejectedReplan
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
      .slice(-8)
      .map((f) => formatLedgerFactLine(f))
      .join("\n") || "（本阶段暂无场记流水，请直接以近轮正文为准）";

  // V5.3.1 Hot-Window Dormant Facts Recall (lossless cold store stays intact)
  const dormantScanText = [
    ctx.recentScanText || "",
    recentText.slice(-3000),
    directivesText,
  ].join("\n");
  const recalledDormantFacts = selectRelevantDormantFacts(
    state.macro.dormantFacts,
    dormantScanText,
    12
  );
  const dormantFactsSection =
    recalledDormantFacts.length > 0
      ? `\n【休眠事实冷库 · 当期关联召回（共存档 ${(state.macro.dormantFacts || []).length} 条，按人物/关键词唤起相关冷事实）】\n${recalledDormantFacts.map((df) => formatLedgerFactLine(df)).join("\n")}`
      : "";

  // V5.3.1 Live Battlefield Ledger (A03 Clocks + A04 Behavioral/Permission Notes + Uncertain Fact Audit Queue)
  const liveClocks = (state.macro.clocks || []).filter((c) => c.status !== "resolved");
  const liveClocksText =
    liveClocks.length > 0
      ? liveClocks
          .map((c) => {
            const kindLabel = CLOCK_KIND_LABELS[resolveClockKind(c)];
            const overflowNote = c.overflowSteps ? `+${c.overflowSteps}溢出` : "";
            const anchorText = c.lastCountedAnchor || c.lastTickReason || "";
            const countedNote =
              typeof c.lastTickedFloor === "number"
                ? `｜已计锚点：F${c.lastTickedFloor}${anchorText ? `(${anchorText})` : ""}`
                : anchorText
                  ? `｜已计锚点：${anchorText}`
                  : "";
            return `- [${c.id}｜${kindLabel}｜${CLOCK_STATUS_LABELS[c.status] || c.status}｜${c.progress}/${c.maxSteps}${overflowNote}] ${c.title}${countedNote}｜条件：${c.trigger_hint}${c.spilloverHint || c.secret_consequence ? `｜溢出：${c.spilloverHint || c.secret_consequence}` : ""}${c.status === "ready" ? "（⚠️ 已达满格临界，请决定本轮溢出落地或结算关闭）" : ""}`;
          })
          .join("\n")
      : "";
  const activeRelationNotes = (state.macro.relationNotes || []).filter((n) => n.status === "active");
  const relationNotesText =
    activeRelationNotes.length > 0
      ? activeRelationNotes.map((n) => `- [F${n.floor}] ${n.subject}：${n.note}`).join("\n")
      : "";
  const uncertainFacts = (state.micro.recentFacts || []).filter((f) => f.certainty === "uncertain").slice(-5);
  const uncertainAuditText =
    uncertainFacts.length > 0
      ? uncertainFacts.map((f) => formatLedgerFactLine(f)).join("\n")
      : "";
  const brainDirectedBrief = formatDirectedSyncBrief(state.macro.funnel);
  const brainHardLedgers = (state.macro.hardLedgers || [])
    .filter((l) => l && (l.status === "active" || l.status === "dormant"))
    .map(
      (l) =>
        `- [${l.id}｜${l.status === "active" ? (l.onstageMuted ? "活跃·台前暂隐" : "活跃") : "休眠"}] ${l.title}${l.parties.length ? `（${l.parties.join("、")}）` : ""} | 底线：${l.redLines.join("；") || "无"} | 筹码：${l.chipsAndLeverage.join("；") || "无"}${l.backstageVerdict ? ` | 最新核验：${l.backstageVerdict}` : ""}`
    )
    .join("\n");
  const recentClosedHardLedgers = (state.macro.hardLedgers || [])
    .filter(
      (l) =>
        l &&
        (l.status === "resolved" || l.status === "invalidated") &&
        typeof l.lastUpdatedFloor === "number" &&
        l.lastUpdatedFloor > state.macro.lastBrainFloor
    )
    .map(
      (l) =>
        `- [${l.id}｜${l.status === "resolved" ? "已解决" : "已失效"}@F${l.lastUpdatedFloor}] ${l.title}${l.parties.length ? `（${l.parties.join("、")}）` : ""}${l.backstageVerdict ? ` | 结案依据：${l.backstageVerdict}` : ""}`
    )
    .join("\n");
  const liveLedgerBundle = [
    brainDirectedBrief
      ? `${brainDirectedBrief}\n（⚠️ 此为玩家在圆桌显式确认的授权序列，换盒时请尊重其节拍安排，严禁擅自删除或推翻；新普通卡盒可作日常/旁支备选共存）`
      : "",
    brainHardLedgers ? `【⚔️ 当前局势硬底账 (A02 · 仅定性维护；维护「活跃·台前暂隐」底账时若未重返当前场景或实时交互请保持暂隐或省略台前状态，确已恢复当前约束再标 \`台前状态：在场\`，破局或局势变天时请用 - [硬底账退场] 及时卸下)】\n${brainHardLedgers}` : "",
    recentClosedHardLedgers
      ? `【✅ 本阶段已结案/失效硬底账（旧前提已变，请勿复活旧限制或强造替代阻力；仅保留仍真实成立的底层诉求与后续余波）】\n${recentClosedHardLedgers}`
      : "",
    liveClocksText ? `【⏱️ 活跃/休眠态势时钟 (A03 · 进度由场记与台账权威维护，常规续脉请勿对已计锚点重复加格；确需纠偏请写「校准理由」)】\n${liveClocksText}` : "",
    relationNotesText ? `【🧭 人物权限与分寸备注 (A04)】\n${relationNotesText}` : "",
    uncertainAuditText
      ? `【🔎 待复核存疑记录（如正文已澄清，可用 - [事实勘误] 单点修正）】\n${uncertainAuditText}`
      : "",
  ]
    .filter(Boolean)
    .join("\n");

  // V5.3.1 3-Box Review Valve reminder (prompts Brain to audit vault if kept >= 3 times consecutively)
  const consecutiveKeeps =
    typeof state.macro.consecutiveVaultKeeps === "number" ? state.macro.consecutiveVaultKeeps : 0;
  const reviewValveNote =
    !isRejectedReplan &&
    state.macro.backstageVault.trim() &&
    (consecutiveKeeps >= 3 || directiveChangePending || state.micro.pendingTopologyChange)
      ? `\n【🔔 后台底牌复核阀已亮（已连续沿用 ${consecutiveKeeps} 盒${directiveChangePending ? " / 钉板有新变更" : ""}${state.micro.pendingTopologyChange ? " / 检测到重大转折" : ""}）】请仔细核查上期后台底牌是否仍有过时热账或偏移；若确实无须改写，请在后台底牌区首行写 \`[沿用并已复核]\` 重置复核计数，否则请完整更新五区骨架。`
      : "";

  // V5.3.1 Dual-Timeline Local Session Avoidance Anchors (within +-10 floors only)
  const localAvoidanceAnchors = selectLocalAvoidanceAnchors(
    state.sessionMeta,
    ctx.lastFloor,
    0
  ).localAnchors;
  const localAvoidanceSection =
    localAvoidanceAnchors.length > 0
      ? `\n【🛑 本场局部避雷锚点（仅针对当前楼层邻域，勿复刻近期被连刷/删改/否决的同类走向）】\n${localAvoidanceAnchors.map((a) => `- [F${a.floor}] ${a.reason}${a.summary ? `（原走向：${a.summary}）` : ""}`).join("\n")}`
      : "";

  const plantedTraces = Array.isArray(state.macro.plantedTraces) ? state.macro.plantedTraces : [];
  const tickDeliveredProseVisibility = buildDeliveredProseVisibility({
    fullProseTurns: ctx.recentTurns || [],
    deliveredFullProseText: recentText,
    historicalSummaries: ctx.historicalSummaries || [],
    proseSectionLabel: "【近轮真实正文】",
  });
  const plantedTracesFormatted = formatPlantedTracesForPrompt(plantedTraces, ctx, {
    maxItems: 24,
    includeAgeTag: true,
    visibility: tickDeliveredProseVisibility,
  });
  const plantedTracesText = plantedTracesFormatted.text;
  const pendingTraceSpark = state.macro.sparks.find(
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

  const funnelState = sanitizeFunnelState(state.macro.funnel);
  const regularAvailableSparks = (state.macro.sparks || []).filter(
    (s) => s.sourceType !== "trace" && s.status === "available" && !s.blockedLeak
  );

  // P2-1: Value & relevance-ranked cross-box spark selection (never blindly truncated by raw array order)
  // while preserving key trigger condition & character intent and keeping shownCount=0 vs shownCount=1 semantically distinct.
  const activeFocusText =
    funnelState.mode === "converged" && funnelState.converged
      ? `${funnelState.converged.focus} ${funnelState.converged.entities.join(" ")}`
      : funnelState.mode === "candidate" && funnelState.candidate
        ? `${funnelState.candidate.focus} ${funnelState.candidate.entities.join(" ")}`
        : "";
  const activeFocusEntities =
    funnelState.mode === "converged" && funnelState.converged
      ? funnelState.converged.entities
      : funnelState.mode === "candidate" && funnelState.candidate
        ? funnelState.candidate.entities
        : [];
  const recentContextBlob = [
    activeFocusText,
    ctx.latestUserText || "",
    ...(ctx.recentTurns || []).slice(-3).map((t) => t.proseExcerpt || ""),
    ...(state.micro.recentFacts || []).slice(-4).map((f) => `${f.fact} ${(f.involvedEntities || []).join(" ")}`),
  ]
    .filter(Boolean)
    .join(" ");

  const extractShortTerms = (raw: string): string[] => {
    const clean = raw.replace(/[^\u4e00-\u9fa5a-zA-Z0-9]+/g, " ").trim();
    if (!clean) return [];
    const out = new Set<string>();
    for (const seg of clean.split(/\s+/)) {
      if (seg.length < 2) continue;
      if (/^[a-zA-Z0-9]+$/.test(seg)) {
        if (seg.length >= 3) out.add(seg.toLowerCase());
      } else {
        for (let i = 0; i <= seg.length - 2; i += 2) {
          out.add(seg.slice(i, i + 2));
        }
        if (seg.length >= 3) out.add(seg.slice(0, 3));
      }
    }
    return Array.from(out).slice(0, 24);
  };

  const urgencyScoreMap: Record<SparkItem["urgency"], number> = {
    ready: 12,
    brewing: 6,
    casual: 2,
  };

  const scoreSparkForCrossBox = (sp: SparkItem): number => {
    let score = urgencyScoreMap[sp.urgency] || 2;
    if (sp.isSafeExit) score -= 8;
    if (sp.engagement !== "cold") score += 6;
    const sparkBlob = `${sp.focusTag || ""} ${sp.sourceId || ""} ${sp.onstage_spark || ""} ${sp.trigger_hint || ""} ${sp.characterStance || ""}`;
    if (activeFocusText) {
      const focusCore = (funnelState.converged?.focus || funnelState.candidate?.focus || "").trim();
      if (focusCore && (sparkBlob.includes(focusCore) || (sp.focusTag && focusCore.includes(sp.focusTag)))) {
        score += 45;
      }
      for (const ent of activeFocusEntities) {
        if (ent && ent.length >= 2 && sparkBlob.includes(ent)) {
          score += 18;
        }
      }
    }
    if (recentContextBlob) {
      const terms = extractShortTerms(
        `${sp.focusTag || ""} ${sp.sourceId || ""} ${sp.onstage_spark.slice(0, 50)} ${sp.characterStance || ""}`
      );
      let hits = 0;
      for (const term of terms) {
        if (recentContextBlob.includes(term)) hits += 1;
      }
      score += Math.min(35, hits * 5);
    }
    return score;
  };

  const rankCrossBoxSparks = (list: SparkItem[]): SparkItem[] =>
    [...list].sort(
      (a, b) =>
        scoreSparkForCrossBox(b) - scoreSparkForCrossBox(a) ||
        (b.createdFloor || 0) - (a.createdFloor || 0)
    );

  const formatCrossBoxCore = (sp: SparkItem): string => {
    const core = sp.onstage_spark.trim().slice(0, 75);
    const trig = sp.trigger_hint?.trim() ? `｜触发：${sp.trigger_hint.trim().slice(0, 28)}` : "";
    const stance = sp.characterStance?.trim()
      ? `｜角色意图：${sp.characterStance.trim().slice(0, 38)}`
      : "";
    return `${core}${trig}${stance}`;
  };

  const inProgressRanked = rankCrossBoxSparks(
    regularAvailableSparks.filter((s) => Boolean(s.inProgress))
  );
  const inProgressSparksText = inProgressRanked
    .slice(0, 3)
    .map(
      (s) =>
        `- ${formatCrossBoxCore(s)}（正文已起手进行中${
          s.inProgressSummary ? `·最新公开进展：${s.inProgressSummary.slice(0, 48)}` : ""
        }）`
    )
    .join("\n");

  const repeatedlyShownRanked = rankCrossBoxSparks(
    regularAvailableSparks.filter((s) => !s.inProgress && (s.shownCount || 0) >= 2)
  );
  const repeatedlyShownUnsettledSparks = repeatedlyShownRanked
    .slice(0, 4)
    .map(
      (s) =>
        `- ${formatCrossBoxCore(s)}（曾获 ${s.shownCount} 轮台前注入机会尚未核销，不代表正文一定未写或玩家拒绝${
          s.engagement === "cold" ? "·场记标冷" : ""
        }）`
    )
    .join("\n");

  const shownOnceRanked = rankCrossBoxSparks(
    regularAvailableSparks.filter((s) => !s.inProgress && (s.shownCount || 0) === 1)
  );
  const shownOnceBrief = shownOnceRanked
    .slice(0, 4)
    .map((s) => `- [曾获1次注入机会·正文是否提及未知] ${formatCrossBoxCore(s)}`)
    .join("\n");

  const neverShownRanked = rankCrossBoxSparks(
    regularAvailableSparks.filter((s) => !s.inProgress && (s.shownCount || 0) === 0)
  );
  const neverShownBrief = neverShownRanked
    .slice(0, 4)
    .map((s) => `- [尚未获注入机会] ${formatCrossBoxCore(s)}`)
    .join("\n");
  const neverShownOmitNote =
    neverShownRanked.length > 4
      ? `\n  （其余 ${neverShownRanked.length - 4} 条低相关候场项已按相关性折叠）`
      : "";

  const sparkFeedbackBlocks = [
    inProgressSparksText
      ? `  · 进行中切口（正文已起手未完结，续编请顺势承接或自然收束，勿倒带重演起手）：\n${inProgressSparksText}`
      : "",
    repeatedlyShownUnsettledSparks
      ? `  · 多次获台前注入机会但尚未核销（结合正文判断是暂未腾出手、换切角融入，或应止损）：\n${repeatedlyShownUnsettledSparks}`
      : "",
    shownOnceBrief
      ? `  · 曾获 1 次台前注入机会但无进行中/核销回执（⚠️ 正文是否提及未知，严禁当作既成事实，也勿武断视为已被拒绝；请对照近期正文判断其背后条件/人物意图是否仍有效——可融入新主轴、沉入④热账/⑤休眠仓或直接淘汰）：\n${shownOnceBrief}`
      : "",
    neverShownBrief
      ? `  · 上盒尚未获注入机会的候场简目（⚠️ 尚未在正文发生，严禁当作既成事实；不要求保留旧卡，仅判断其背后条件/人物意图是否仍有效——可融入新主轴、沉入④热账/⑤休眠仓或直接淘汰）：\n${neverShownBrief}${neverShownOmitNote}`
      : "",
  ]
    .filter(Boolean)
    .join("\n");
  const funnelHandoffLine =
    funnelState.mode === "converged" && funnelState.converged
      ? `⑦ 自然收束焦点（大披萨纵深模式）：当前聚焦「${funnelState.converged.focus}」（F${funnelState.converged.enteredFloor} 起；已落地 L0：${funnelState.converged.landedL0Summary || "前两轮已实质推进"}；请以玩家真实选择为起点向下深挖并兼顾横向衍生，按需保留少量有价值的平行方向与标 [退路] 的低重力换气/转场切口，切忌倒带重演 L0 或强行锁死恋爱/阴谋线${
          funnelState.converged.unengagedBoxes > 0
            ? `；⚠️ 已连续 ${funnelState.converged.unengagedBoxes} 盒未见玩家继续碰此焦点，若本盒仍冷请无痛放手`
            : ""
        }）`
      : funnelState.mode === "candidate" && funnelState.candidate
        ? `⑦ 当前观察焦点（尚未收束）：正在观察玩家对「${funnelState.candidate.focus}」的兴趣（${
            !funnelState.candidate.hasStructuredHook &&
            (funnelState.candidate.sourceSparkIds?.length || 0) > 0
              ? (funnelState.candidate.sourceSparkIds || []).every((id) => {
                  const sp = (state.macro.sparks || []).find((s) => s.id === id);
                  return Boolean(sp && sp.status === "consumed");
                })
                ? "前序切口已核销，尚未确认玩家本人投入"
                : "正文已起手，尚未确认玩家本人投入"
              : `已见 ${funnelState.candidate.engagedTurns} 轮信号`
          }${
            funnelState.candidate.evidenceExcerpts?.length
              ? `：${funnelState.candidate.evidenceExcerpts.slice(-1)[0]}`
              : ""
          }）；保持多向铺开，同时保留自然二次接触机会，切忌提前锁线`
        : (funnelState.recentClosedFocuses || []).length > 0
          ? (() => {
              const latestClosed = funnelState.recentClosedFocuses![funnelState.recentClosedFocuses!.length - 1];
              if (ctx.lastFloor - latestClosed.floor <= 8) {
                return `⑦ 近期焦点松手记录：「${latestClosed.focus}」已于 F${latestClosed.floor} ${
                  latestClosed.outcome === "aborted"
                    ? "因玩家无意深挖而无痛放手（勿再反复推销）"
                    : latestClosed.outcome === "pivoted"
                      ? "经玩家主动转向安全退回多向铺开"
                      : "自然收束落幕"
                }`;
              }
              return "";
            })()
          : "";

  const handoffBundle = [
    "【📡 搭档场记交接包】",
    `① 本次唤醒原因：${wakeReasonLine}`,
    `② 本阶段进展轨迹：\n${factsTimeline}`,
    improvText ? `③ 本阶段攒下的正文即兴新苗头：\n${improvText}` : "",
    plantedTracesText
      ? `④ 微痕切口核销与正文回查索引（仅表示对应微痕卡已由场记核销防重推，不代表原案已完整落笔；新记录不回传原案，仅在确认完整原文已提供时指向对应楼层，否则附原始正文留档或如实标注截断/摘要/Swipe不一致/已折叠供你自行核对——仅正文明确写出的细节可作数，未写、改写或被否定者严禁当作已发生；尚处⑤待命回执中的微痕亦不可预设正文已写）：\n${plantedTracesText}`
      : "",
    pendingTraceNote ? `⑤ 微痕待命回执：${pendingTraceNote}` : "",
    sparkFeedbackBlocks ? `⑥ 上盒切口状态与未落地候场简目：\n${sparkFeedbackBlocks}` : "",
    funnelHandoffLine,
  ]
    .filter(Boolean)
    .join("\n");

  const hasSplitWorldbook =
    ctx.staticWorldbookLore !== undefined || ctx.dynamicWorldbookLore !== undefined;
  const staticWbText = hasSplitWorldbook ? String(ctx.staticWorldbookLore || "").trim() : "";
  const dynamicWbText = hasSplitWorldbook
    ? String(ctx.dynamicWorldbookLore || "").trim()
    : String(ctx.activeWorldbookLore || "").trim();

  const tailConditionalOperatorsSection = formatTailConditionalOperatorsSection(
    state,
    ctx.lastFloor,
    {
      isInit: false,
      isRejected: isRejectedReplan,
      hasImprovSeeds: Boolean(improvText),
      narrativeProfile: effectiveNarrativeProfile,
      hasWorldbook: Boolean(staticWbText || dynamicWbText),
    }
  );

  // V5.3.1 5-Segment KV-Cache-Friendly Layout:
  // 1) Pure static prefix: charCardBio + constant blue-light worldbook
  // 2) Slow append-only layer: external chronicle + early history + cold milestones + recalled dormant facts
  // 3) Low-frequency stable strategic layer: prior backstageVault (byte-stable across `[沿用]`) + rejected drafts + directives
  // 4) High-frequency volatile per-tick layer: floor/metronome + rhythm + review valve + dynamic WB + catalog + MVU + extLedger + live battlefield ledger + handoff + recent prose
  // 5) Tail recency slot: <active_narrative_modules> + local Session avoidance anchors
  const tickBudgetCap = Math.max(24_000, Math.round((ctx.budgets?.totalChars || 145_000) * 1.15));
  const userPrompt = enforcePromptSectionBudget(
    [
      // Segment 1: Static Prefix
      { key: "identityAnchor", priority: 0, text: formatObjectiveIdentityAnchor(ctx) },
      { key: "charBio", priority: 1, minChars: 1600, text: ctx.charCardBio ? `\n${ctx.charCardBio}` : "" },
      {
        key: "staticWb",
        priority: 2,
        minChars: 1600,
        text: staticWbText
          ? `\n【常驻世界观设定（蓝灯静态·已过滤第三方总结）】\n${staticWbText}`
          : "",
      },
      // Segment 2: Slow Append-Only Layer
      {
        key: "extChronicle",
        priority: 3,
        keepTail: true,
        minChars: 800,
        text: formatExternalMemoryChronicleSection(ctx),
      },
      {
        key: "history",
        priority: 3,
        keepTail: true,
        minChars: 800,
        text: historyText ? `\n【早年剧情编年史（历史摘要）】\n${historyText}` : "",
      },
      {
        key: "coldMilestones",
        priority: 2,
        keepTail: true,
        minChars: 600,
        text: state.macro.coldMilestones.length
          ? `\n【冷层永久锚点碑】\n${state.macro.coldMilestones.map((m) => `[V${m.volume}·F${m.floor}] ${m.inscription}`).join("\n")}`
          : "",
      },
      { key: "dormantFacts", priority: 2, minChars: 600, text: dormantFactsSection },
      // Segment 3: Low-Frequency Stable Strategic Layer
      { key: "priorSection", priority: 1, minChars: 2400, text: priorSection },
      {
        key: "rejected",
        priority: 1,
        text: rejectedText ? `\n【⚠️ 废案禁区（玩家已打回，严禁复刻）】\n${rejectedText}` : "",
      },
      {
        key: "directives",
        priority: 0,
        text: directivesText
          ? `\n【📌 玩家场外愿望与红线钉板（方向罗盘与护栏，非即时点菜）】\n${directivesText}`
          : "",
      },
      // Segment 4: High-Frequency Dynamic Layer
      {
        key: "directiveReplanWarn",
        priority: 0,
        text: directiveChangePending
          ? `\n⚠️【钉板已变更 · 必须重审切口盒】玩家刚调整了场外钉板方向，本轮严禁返回 NO-OP；请重新审视旧盒中所有台前切口，淘汰一切与最新钉板冲突的旧卡，并在台前区显式输出更新后的引子列表（若旧卡全部作废且当前宜暂缓递卡，请在台前区写一行「- 暂无新切口」以完成旧盒清理）。`
          : "",
      },
      {
        key: "floorHeader",
        priority: 0,
        text: `\n【当前楼层】F${ctx.lastFloor} | 【当前卷】第${state.macro.arcWave.volumeNumber}卷「${state.macro.arcWave.volumeTitle}」`,
      },
      { key: "metronome", priority: 0, text: metronomeLine },
      { key: "rhythm", priority: 0, text: rhythmPromptLine },
      { key: "reviewValve", priority: 0, text: reviewValveNote },
      {
        key: "dynamicWb",
        priority: 2,
        minChars: 1600,
        text: dynamicWbText
          ? `\n【当前动态触发世界书${ctx.controllerActiveTitles?.length ? `（含动态生效：${ctx.controllerActiveTitles.join("、")}）` : "（绿灯触发/动态控制器）"}】\n${dynamicWbText}`
          : "",
      },
      {
        key: "wbCatalog",
        priority: 3,
        minChars: 600,
        text: ctx.worldbookCatalogText
          ? `\n【世界书其余未展开词条目录（含角色/聊天书简短预览，共 ${ctx.worldbookCatalogCount || 0} 条，供识别潜在线索与宏观排布远线参考，勿凭空自造冲突设定）】\n${ctx.worldbookCatalogText}`
          : "",
      },
      { key: "mvu", priority: 2, minChars: 600, text: formatMvuPromptSection(ctx) },
      { key: "extLedger", priority: 2, minChars: 800, text: formatExternalMemoryLedgerSection(ctx) },
      { key: "liveLedger", priority: 1, minChars: 800, text: liveLedgerBundle ? `\n${liveLedgerBundle}` : "" },
      { key: "handoff", priority: 1, minChars: 1200, text: `\n${handoffBundle}` },
      {
        key: "recentProse",
        priority: 0,
        text: `\n【近轮真实正文（最高事实基准）】\n${recentText}`,
      },
      // Segment 5: Tail Recency Slot (mounted strictly AFTER volatile dynamic layer so Segments 1-3 KV cache stays byte-identical)
      { key: "conditionalOperators", priority: 0, text: tailConditionalOperatorsSection },
      { key: "narrativeModules", priority: 0, text: narrativeModulesSection },
      { key: "localAvoidance", priority: 0, text: localAvoidanceSection },
      {
        key: "tail",
        priority: 0,
        text: `\n请先写《幕后编剧手记》推演，再按三段自然分隔符精炼落盘：`,
      },
    ],
    tickBudgetCap
  );

  return { systemPrompt, userPrompt };
}

/**
 * Lean 9-Field Partner Floor-Report Sync Prompt (Cheap Model — V5.2.3):
 * - Sees ZERO `secret_truth`, ZERO `backstageVault`, ZERO `latestBrainNotes`.
 * - Works on a unified card box (plot sparks + optional trace card) with mutually exclusive `next_stage_mode`.
 * - Receives full previous assistant raw prose + latest user input + latest assistant raw prose
 *   and enforces 4-floor landed trace cooldown + per-turn trace cooldown hints.
 */
export function selectCatchupMissedFloors(
  assistantTurns: HarvestedContext["recentTurns"],
  missedAssistantFloors: number[] | undefined,
  latestFloor: number | undefined
): {
  missedFloors: number[];
  prevAssistant: HarvestedContext["recentTurns"][number] | null;
  prevWasMissed: boolean;
  earlierMissedTurns: HarvestedContext["recentTurns"];
  coveredFloors: number[];
  uncoveredFloors: number[];
} {
  const prevAssistant =
    assistantTurns.length >= 2 ? assistantTurns[assistantTurns.length - 2] : null;
  const missedFloors = Array.isArray(missedAssistantFloors)
    ? Array.from(
        new Set(
          missedAssistantFloors.filter(
            (f) => typeof f === "number" && Number.isFinite(f) && f >= 0
          )
        )
      ).sort((a, b) => a - b)
    : [];
  const prevWasMissed = Boolean(
    prevAssistant &&
      missedFloors.includes(prevAssistant.floor) &&
      Boolean(prevAssistant.proseExcerpt?.trim())
  );
  const earlierMissedTurns =
    missedFloors.length > 0
      ? assistantTurns
          .filter(
            (t) =>
              missedFloors.includes(t.floor) &&
              t.floor !== latestFloor &&
              t.floor !== prevAssistant?.floor &&
              Boolean(t.proseExcerpt?.trim())
          )
          .slice(-3)
      : [];
  const coveredSet = new Set<number>(earlierMissedTurns.map((t) => t.floor));
  if (prevWasMissed && prevAssistant) coveredSet.add(prevAssistant.floor);
  const coveredFloors = missedFloors.filter((f) => coveredSet.has(f));
  const uncoveredFloors = missedFloors.filter((f) => !coveredSet.has(f));
  return {
    missedFloors,
    prevAssistant,
    prevWasMissed,
    earlierMissedTurns,
    coveredFloors,
    uncoveredFloors,
  };
}

export function buildSyncPrompt(
  ctx: HarvestedContext,
  state: NdeV5State,
  options: {
    d0PressureMode?: D0PressureMode;
    d0RespectClimaxBlank?: boolean;
    d0MaxPlotSparks?: 1 | 2 | 3;
    rhythmProfile?: RhythmProfile;
    narrativeProfile?: NarrativeProfile;
    missedAssistantFloors?: number[];
  } = {}
): {
  systemPrompt: string;
  userPrompt: string;
} {
  const isAutoPressure = options.d0PressureMode === "auto";
  const respectClimaxBlank = options.d0RespectClimaxBlank !== false;
  const maxPlotSparks = sanitizeD0MaxPlotSparks(options.d0MaxPlotSparks);
  const effectiveNarrativeProfile =
    options.narrativeProfile ?? resolveEffectiveNarrativeProfile(state, null).profile;
  const syncToneHint = isAutoPressure ? formatSyncToneHint(effectiveNarrativeProfile) : "";
  const syncRhythmHint = hasCustomRhythmProfile(options.rhythmProfile)
    ? `【玩家三维度节奏偏好】${formatRhythmProfileSummary(options.rhythmProfile)}（标明“自适应”的维度请按当前题材、气氛与玩家近期表现自主拿捏）`
    : `【节奏模式：自适应】请结合当前题材、场面气氛与玩家近轮互动表现自主拿捏推进、留白或降速节奏。`;
  const activeDirectivesBrief = (state.directives || [])
    .filter((d) => d && d.enabled && d.text.trim())
    .map((d, i) => `${i + 1}. ${d.text.trim()}`)
    .join("；");
  const latest = ctx.latestAssistantTurn;
  const assistantTurns = (ctx.recentTurns || []).filter((t) => t.role === "assistant");
  const {
    missedFloors: _allMissedFloors,
    prevAssistant,
    prevWasMissed,
    earlierMissedTurns,
    coveredFloors: missedFloors,
  } = selectCatchupMissedFloors(assistantTurns, options.missedAssistantFloors, latest?.floor);
  const prevProseFull = prevAssistant?.proseExcerpt?.trim() || "";
  const earlierMissedBlock =
    earlierMissedTurns.length > 0
      ? earlierMissedTurns
          .map((t) => {
            const rawText = t.proseExcerpt.trim();
            const clipped =
              rawText.length > 1200 ? `${rawText.slice(0, 1200)}…` : rawText;
            return `【更早漏跑正文 F${t.floor}（⚠️ 曾因故障漏跑场记，请一并补核销已演完切口/微痕）】\n${clipped}`;
          })
          .join("\n")
      : "";

  const lastTraceLanded =
    typeof state.micro.lastTraceLandedFloor === "number" ? state.micro.lastTraceLandedFloor : -1;
  const traceInLandedCooldown =
    lastTraceLanded >= 0 &&
    typeof latest?.floor === "number" &&
    latest.floor - lastTraceLanded < SLOT_CAPS.TRACE_COOLDOWN_FLOORS;

  // V5.3.2 Prerequisite Gating + V5.3.3+ P1 Stale Box Exclusion:
  // Sync only sees sparks whose prerequisites are already met, AND when the box is already stale
  // awaiting Brain replan (`staleOnstageDirection === true`), hide obsolete regular plot sparks
  // from Sync's candidate pool (preserving portable trace sparks only).
  const isStaleBoxAwaitingReplan = Boolean(state.micro.staleOnstageDirection);
  const eligibleSparksForSync = filterEligibleSparksByPrerequisites(state.macro.sparks).filter(
    (s) => !isStaleBoxAwaitingReplan || s.sourceType === "trace"
  );
  const hasEligibleRegularSparks = eligibleSparksForSync.some((s) => s.sourceType !== "trace");

  const activeSparks = eligibleSparksForSync.map((s) => {
    const isTrace = s.sourceType === "trace";
    const traceJustShownOrMaxed =
      isTrace && ((s.shownCount || 0) >= 2 || s.lastShownFloor === latest?.floor);
    let cooldownMsg = "";
    if (traceJustShownOrMaxed) {
      cooldownMsg =
        "该微痕刚登台未采用或已满2次登台上限，本轮仅做consumed/expired核销，勿选入d0_pick_ids";
    } else if (isTrace && traceInLandedCooldown) {
      cooldownMsg = `距上一条伏笔落地不足 ${SLOT_CAPS.TRACE_COOLDOWN_FLOORS} 楼冷却窗口，本轮请勿选入 d0_pick_ids`;
    }
    return {
      id: s.id,
      type: isTrace
        ? "trace(微痕闲棋·仅顺手点染一笔)"
        : s.isSafeExit
          ? "spark(低重力退路/换气切口)"
          : "spark(台前切口)",
      trigger_hint: s.trigger_hint || "",
      text: s.onstage_spark,
      ...(isTrace && s.sourceId ? { focus: s.sourceId } : {}),
      shownCount: s.shownCount || 0,
      ...(s.inProgress ? { inProgress: true } : {}),
      ...(s.inProgress && s.inProgressSummary ? { lastProgress: s.inProgressSummary } : {}),
      ...(cooldownMsg ? { d0_cooldown: cooldownMsg } : {}),
    };
  });

  const syncFunnel = sanitizeFunnelState(state.macro.funnel);
  const activeDirected = getActiveDirectedBeat(syncFunnel);
  const activeHardLedgers = getActiveHardLedgers(state.macro.hardLedgers);
  const hasActiveDirected = Boolean(activeDirected);
  const hasActiveHardLedgers = activeHardLedgers.length > 0;
  // V5.3.3 Strict L0 Sparse Gating:
  // Ordinary Spread RP with 0 active hard ledgers mounts ZERO extra fields and ZERO extra prompt bytes.
  const needsPlayerStance =
    hasActiveDirected ||
    syncFunnel.mode === "candidate" ||
    syncFunnel.mode === "converged" ||
    hasActiveHardLedgers;

  const boundCandidateSparks =
    syncFunnel.mode === "candidate" && syncFunnel.candidate
      ? (syncFunnel.candidate.sourceSparkIds || [])
          .map((id) => (state.macro.sparks || []).find((s) => s.id === id))
          .filter((s): s is SparkItem => Boolean(s))
      : [];
  const boundCandidateBrief =
    boundCandidateSparks.length > 0
      ? `；绑定观察切口：${boundCandidateSparks
          .map(
            (s) =>
              `${s.id}${s.status === "consumed" ? "（已核销）" : ""}「${s.onstage_spark
                .trim()
                .slice(0, 68)}」`
          )
          .join("、")}`
      : "";
  const candidateProseOnlyTag =
    syncFunnel.mode === "candidate" &&
    syncFunnel.candidate &&
    !syncFunnel.candidate.hasStructuredHook &&
    boundCandidateSparks.length > 0
      ? boundCandidateSparks.every((s) => s.status === "consumed")
        ? "（前序切口已核销，尚未确认玩家本人投入）"
        : "（前序仅正文起手，尚未确认玩家本人投入）"
      : "";

  const syncConvergedHint =
    syncFunnel.mode === "converged" && syncFunnel.converged
      ? `【当前聚焦焦点】「${syncFunnel.converged.focus}」（player_stance 核验对象：务必先核对【本轮玩家输入】，仅评估玩家本人对本焦点的真实态度，勿把同场谈另一件事或 NPC 单方面拉回算作持续投入；若玩家已明显抽身或转向别处，请优先选标有「低重力退路/换气切口」的卡平滑过渡，不必动辄 replan_urgent）`
      : syncFunnel.mode === "candidate" && syncFunnel.candidate
        ? `【当前观察焦点（未收束）】正在观察玩家是否对「${syncFunnel.candidate.focus}」产生持续兴趣${candidateProseOnlyTag}${boundCandidateBrief}${
            syncFunnel.candidate.evidenceExcerpts?.length
              ? `；前序线索：${syncFunnel.candidate.evidenceExcerpts.slice(-1)[0]}`
              : ""
          }。核验 player_stance 时务必对照下方【本轮玩家输入】，只看玩家本人对这一个观察对象做过什么：若玩家在同场认真追问/投入的是另一件事、而本对象只是 NPC 顺手推进或拉回，绝不可填 "investing"（按玩家对本对象的实际态度填 "observing" / "uninvolved" / "withdrawing"）；若玩家主动围绕本对象推进、协商或改换地点/方式参与，即使更换载体也填 "investing"。若气氛合适可顺手提供自然二次接触机会，但严禁强行推卡或替玩家锁线。`
        : "";
  const syncStaleBoxHint = isStaleBoxAwaitingReplan
    ? "【旧盒待重编提示】上一盒主切口已因局势/场景变化标记待重编，旧盒常规主切口已自动屏蔽，请勿复活旧主线切口。"
    : "";
  const syncDirectedBrief = hasActiveDirected ? formatDirectedSyncBrief(syncFunnel) : "";
  const syncA02Brief = hasActiveHardLedgers ? formatA02SyncBrief(state.macro.hardLedgers) : "";

  const recentFactsBrief = (state.micro.recentFacts || [])
    .slice(-3)
    .map((f) => formatLedgerFactLine(f))
    .join("\n");

  // V5.3.1 Sparse L0 Gating:
  // Only illuminate `clock_ticks` when active ticking clocks > 0, and `recovered_facts` when missed floors > 0.
  const activeTickingClocks = (state.macro.clocks || [])
    .filter((c) => c && c.status === "ticking")
    .map((c) => {
      const anchor = c.lastCountedAnchor || c.lastTickReason || "";
      const lastCounted =
        typeof c.lastTickedFloor === "number"
          ? `F${c.lastTickedFloor}${anchor ? `: ${anchor}` : ""}`
          : anchor || undefined;
      return {
        id: c.id,
        title: c.title,
        kind: resolveClockKind(c),
        progress: `${c.progress}/${c.maxSteps}`,
        trigger_hint: c.trigger_hint || "",
        ...(lastCounted ? { last_counted: lastCounted } : {}),
      };
    });
  const hasTickingClocks = activeTickingClocks.length > 0;
  const hasMissedFloors = missedFloors.length > 0;

  const plotPickRule =
    maxPlotSparks === 1
      ? `并在 d0_pick_ids 里【只挑 1 张最合拍的主台前切口卡】（可按需额外搭配 1 张满足载体条件且未处 d0_cooldown 的 trace 微痕卡，单轮合计最多 2 张；切勿把多张主切口一股脑全塞进去）。`
      : `并在 d0_pick_ids 里【最多挑 1~${maxPlotSparks} 张主台前切口卡】（仅当多张切口同属下一轮同一拍交互且绝不替玩家越过中途决策节点时才并选，能 1 张讲清就不必硬凑；可按需额外搭配 1 张满足载体条件且未处 d0_cooldown 的 trace 微痕卡）。`;

  const trailingSparseFields: string[] = [];
  if (isAutoPressure) {
    trailingSparseFields.push(
      `  "d0_pressure": "subtle|guided|assertive"`,
      `  "d0_pressure_reason": "15字内短理由（仅面板与日志展示）"`
    );
  }
  if (needsPlayerStance) {
    trailingSparseFields.push(
      `  "player_stance": "investing|observing|withdrawing|uninvolved（严格仅针对上方【当前观察焦点/聚焦焦点/活跃底账】这一特定对象的玩家本人态度；先核对【本轮玩家输入】，勿把 NPC 自顾自推进或玩家在同场投入另一件事算作对该对象 investing）"`
    );
  }
  if (hasActiveDirected) {
    trailingSparseFields.push(
      `  "directed_step": {"action": "in_progress|completed|jumped_to|mild_detour|off_track", "next_beat": 0, "reason": "15字内短依据（仅 jumped_to 填目标1起始拍号，提前全完成填总拍数+1）"}`
    );
  }
  if (hasActiveHardLedgers) {
    trailingSparseFields.push(
      `  "a02_updates": [{"id": "仅限下方活跃硬底账ID", "outcome": "unchanged|blocked|gray_success|breakthrough|creative_bypass|invalidated|npc_pivot", "status": "active|resolved|invalidated", "onstage_present": false, "backstage_verdict": "后台裁定理由（0字节跨墙）", "onstage_boundary": "下轮正向摄影机可见行为边界（禁照抄底线或点名秘密词，无变更留空）", "chips_note": "可选筹码变动", "redline_note": "可选底线变动"}]`
    );
  }
  const hasTrailingFields = trailingSparseFields.length > 0;

  const jsonSchemaLines: string[] = [
    "{",
    `  "fact_line": "客观本轮实绩（常规简明一句，复杂转折可适当展开）",`,
    `  "fact_epistemic": "fact|belief|hypothesis|plan（默认 fact；仅当本轮核心只是角色主观判断/未证实传闻/未执行计划时改标）",`,
    `  "fact_certainty": "confirmed|uncertain（默认 confirmed；仅当正文表述模糊、存疑待核验时填 uncertain，绝不硬编坐实）",`,
    `  "fact_involved": ["可选：事件涉及的人物名，无明显信息差可留空数组"],`,
    `  "fact_holders": ["可选：实际知情/持有该认知的角色名，与 involved 区分，默认在场者均知可留空数组"],`,
    `  "consumed_spark_ids": [],`,
    ...(hasEligibleRegularSparks
      ? [`  "in_progress_spark_ids": [],`]
      : []),
    `  "expired_spark_ids": [],`,
    ...(hasTickingClocks
      ? [
          `  "clock_ticks": [{"id": "仅限下方列出的时钟ID", "delta": 1, "reason": "本轮推进依据（无推进填 []）", "elapsed_anchor": "可选：本轮新流逝时段/事件锚点"}],`,
        ]
      : []),
    ...(hasMissedFloors
      ? [
          `  "recovered_facts": [{"floor": 0, "fact": "漏跑楼层的客观实绩（精准锚定原楼层号）", "epistemic_type": "fact", "certainty": "confirmed"}],`,
        ]
      : []),
    `  "improv_seed": "",`,
    `  "intensity": "calm|friction|peak",`,
    `  "tension_mood": "conflict|intimate|aftermath|neutral",`,
    `  "scene_shifted": false,`,
    `  "next_stage_mode": "play_picks|climax_blank|replan_now|replan_urgent|decelerate",`,
    `  "d0_pick_ids": [],`,
    `  "decelerate_lens": "仅 decelerate 时填 air_aftermath|inward_trace|tabletop_profile，否则留空",`,
    `  "non_event_anchor": "仅 decelerate 时按需填一句贴合当下实景的非事件锚点，无则留空",`,
    `  "brief_for_brain": "仅 next_stage_mode 为 replan_now 或 replan_urgent 时汇报 1~2 句台前实况，否则留空"${hasTrailingFields ? "," : ""}`,
    ...trailingSparseFields.map((line, idx) =>
      idx < trailingSparseFields.length - 1 ? `${line},` : line
    ),
    "}",
  ];

  const systemPrompt = [
    `你是故事总编剧的【副导演兼场记】。每轮正文结束后站在台侧巡场，手头拿着总编剧留下的一盒卡片（切口与微痕闲棋），只做 ${isAutoPressure ? "4" : "3"} 件事：① 记账与核销/标定卡片进展；② 决定下一轮 @D0 路由（递牌推进 / 降速留韵 / 静默让戏 / 立即叫醒总编剧换盒）；③ 标注当轮张力、情绪性质与旧风向是否翻篇${isAutoPressure ? "；④ 判断下一轮台前推力档位（d0_pressure）" : ""}。`,
    "",
    `【${isAutoPressure ? "4" : "3"} 项职责准则】`,
    "1. 记账与核销（向后看刚结束的这一轮正文；反失真守则：拿不准或只是角色口头猜测/未执行计划时，绝不硬编成坐实事实；注意卡片 shownCount 仅表示曾获台前注入机会次数，绝不代表正文已写或玩家拒绝）：",
    "   - fact_line：常规简明一句（约 35~50 字），遇复杂多方转折楼层可适当展开，客观记下本轮不可逆的事实推进（兼顾物理行动与已落定的台面态度/筹码交割/关系防线位移，不脑补未写出的心理；若同场玩家与 NPC 各自推进不同事项，请分清各自动作，勿将 NPC 单方面提议或自行拍板写成双方达成一致或玩家主动同意）；配合 fact_epistemic（fact/belief/hypothesis/plan）与 fact_certainty（confirmed/uncertain）区分事实与主观猜测，必要时用 fact_involved / fact_holders 区分涉及人物与实际知情者。",
    "   - consumed_spark_ids：盒子里在本轮正文【已经演完落定阶段结果】的切口卡 ID，或本轮正文【已实际触碰/顺手带过（即便只写了一部分或做了自然改写）】因而无需再反复重推的 trace(微痕闲棋) 卡 ID（核销仅记录该微痕卡已使用并附带当楼正文留档供后续回查，不会把微痕原案当成已发生事实；若正文完全未提及且该微痕仍值得后续寻找机会，暂不填入核销；若场景已翻篇作废则填入 expired_spark_ids）。对于事件切口，核销仅说明该拍已演完防重推，不代表玩家已同意或主动投入（例如 NPC 单方面宣布方案后离场可核销防重推，但 fact_line 仍须如实写清是 NPC 单方决定而非玩家点头）。对于单轮氛围/环境喘息、停步盘点、NPC 借物回忆余波、生活肌理或试探类切口，只要本轮正文已借该意象展开并自然消化，即刻填入核销勿反复重推；仅当持续推进型事件切口刚抛出起手话头、双方仍在半途拉扯尚未落定结果时，暂不填入（在下方 play_picks 继续递上台）。",
    ...(hasEligibleRegularSparks
      ? [
          "   - in_progress_spark_ids：盒内已在本轮正文【明确起手开演、尚未落定阶段结果】的普通切口卡 ID（与正文根本未采用区分；拿不准留空 []，绝不硬猜；正文已起手或 NPC 单方面推进均不等于玩家已投入）。",
        ]
      : []),
    "   - expired_spark_ids：因时间段推进或场景/地点已经翻篇，导致其前提彻底过时作废的卡片 ID（直接从盒子里撕掉清场，不进伏笔台账）。",
    ...(hasTickingClocks
      ? [
          "   - clock_ticks（仅对下方列出的活跃态势时钟生效，严禁自造新时钟）：仅当本轮正文确实触发推进条件且未落入 `last_counted` 已计区间时填入 `{id, delta, reason, elapsed_anchor?}`，无推进填 `[]`（客观期限钟须有真实剧情时间流逝/跨时段才可记步，同场景短对话不计步；事件压力钟按实际发生的风声/试探/调查事件记步；常规记 1~2 格，遇真实大跨度跳时或漏跑多楼补算可按实情填多格并写清跨度依据）。",
        ]
      : []),
    ...(hasMissedFloors
      ? [
          "   - recovered_facts（漏跑楼层补记）：为上方标注曾漏跑场记的旧楼层各补记 1 条客观实绩，务必填准对应原楼层号 `floor`，无实质进展可留 `[]`。",
        ]
      : []),
    "   - improv_seed：仅当本轮正文自己即兴抖出了卡片盒外、明显有后续潜力的具体新物件/新人物/谎言/小约定时记一句话，无则留空 \"\"。",
    "2. 下一轮台前 @D0 路由与摇人（向前看下一轮，next_stage_mode 互斥五选一）：",
    `   - "play_picks"（正常递牌推进，不唤醒总编剧）：当下一轮适合自然承接推进，且盒子里至少有 1 张卡能无违和接上本轮收尾后的场面时（含半途未演完需继续推进的卡、契合结尾场面的候选卡，或处于温存/日常/交心时盒里恰有贴合当下互动的情绪拉扯/贴身细节/日常延续卡），选 "play_picks"，${plotPickRule}`,
    "   - \"decelerate\"（降速留韵，不唤醒总编剧）：当场面刚经重要节点需要留出空气与余波消化（decelerate_lens=\"air_aftermath\"）、需要贴近人物内在反刍或旧痕余响（\"inward_trace\"）、或适合放慢做实手头盘点/桌面临场侧写（\"tabletop_profile\"），且此时更需要正向授权正文“不必推进新剧情”而非硬塞新事件时选此项（d0_pick_ids 填 []，盒内卡暂留不作废；可按需在 non_event_anchor 填 1 句贴合当下实景的非事件锚点，无则留空 \"\"，严禁写千篇一律的倒茶/看窗套话）。",
    "   - \"climax_blank\"（高潮/沉浸静默，不唤醒总编剧）：仅在两种情况选此项（d0_pick_ids 填 []，盒子里的卡暂留不作废）：① 本轮正文正停在激烈决裂、核心摊牌或亲密高潮的白热化兴头上；② 正处在温存亲密、深度交心、独处余波或自然日常沉浸中，且盒内剩余卡片都是会打断眼前气氛的外部事件/转场切口（没有贴合当下互动的贴身/情绪细节卡）。",
    ...(respectClimaxBlank
      ? []
      : [
          "     （⚠️ 玩家当前已关闭「高潮/温存自动让戏」：只要盒内仍有可接卡，即使处于高潮或温存期也请改选 \"play_picks\" 并挑出最贴合当下气氛的 1 张卡，尽量少选 \"climax_blank\"。）",
        ]),
    "   - \"replan_now\"（常规换盒，唤醒总编剧）：盒子里已无可用切口卡，或本幕核心事件/当前阶段戏眼已自然落定需要换一盒新卡顺势续脉时选此项，d0_pick_ids 填 []，并在 brief_for_brain 用 1~2 句大白话汇报当前场面与换盒诉求。",
    "   - \"replan_urgent\"（紧急硬换盒，击穿冷静期立刻改道）：仅当玩家大跨度转场/掀桌/彻底改道导致盒内剩余切口卡【全部】与当前场面脱节，或对比上一轮与本轮正文发现连续两轮原地车轱辘话复读死循环时，才选 \"replan_urgent\"，d0_pick_ids 填 []，并在 brief_for_brain 说明脱节或死循环实况。",
    "3. 节拍器张力、情绪性质与旧风向开关：",
    "   - intensity：平缓日常/余波温存填 \"calm\"；言行试探/筹码推拉/暗流拉扯填 \"friction\"；正面决裂/底牌摊牌/亲密高潮填 \"peak\"。",
    "   - tension_mood：区分高张力的情绪性质——对抗交锋/博弈僵持填 \"conflict\"；亲密暧昧/温存走心填 \"intimate\"；大事刚落的余波喘息填 \"aftermath\"；常规日常/过渡填 \"neutral\"。",
    "   - scene_shifted：当本轮时间段或主场景已明显翻篇，或玩家已明确放弃、撤离当前目标准备转向他处，导致上方【当前无剧透风向】里的旧时间/旧地点或当前聚焦已过时，填 true（@D0 将自动静音旧风向并退出当前聚焦），否则 false。",
    ...(isAutoPressure
      ? [
          "4. 下轮台前推力档位（d0_pressure 与 d0_pressure_reason；仅 next_stage_mode 为 \"play_picks\" 时按以下 4 维判断，其余模式填 \"subtle\"）：",
          "   - 戏眼饱和度与玩家主动性（最高权重）：玩家与角色正处于高密度自主戏眼（激烈对峙、走心交谈、亲密温存、情绪消化或刚抛明确行动方案）降为 \"subtle\"；玩家连续简短观望、客套原地打转或刚落幕出现冷场真空，升为 \"guided\"（必要时 \"assertive\"）由世界主动抛球；",
          "   - 节奏阶段与切口熟度：蓄水期(seeding)/退潮期(aftermath)偏 \"subtle\"；涨潮期(rising)或普通切口已温和递出 1~2 轮仍悬空可升 \"guided\"；洪峰(peak)破局或倒计时临门一拍可用 \"assertive\"（点起交锋后迅速降回 \"subtle\" 让戏）；",
          "   - 题材基调：高压追逃、权谋暗战、悬疑倒计时基线偏 \"guided\"；慢热日常、治愈生活流基线偏 \"subtle\"；",
          "   - 显式指令退让：只要本轮玩家输入含明确小纸条/导演指令，d0_pressure 强制填 \"subtle\"。d0_pressure_reason 写 15 字以内短理由（仅面板悬停与日志展示）。",
        ]
      : []),
    ...(needsPlayerStance
      ? [
          "【条件性立场核验（player_stance）】必须先核对下方【本轮玩家输入】中玩家本人究竟围绕哪件事说话或行动，严格区分①“NPC 自己在演/单方面拉回”、②“玩家在同场认真投入另一件事”、③“玩家本人真正投入当前观察对象”：仅当玩家本人针对当前观察对象/绑定切口主动行动、追问、协商或改换地点/方式推进时填 \"investing\"；仅打量旁观、轻度应付/借此探问别事、证据不足尚未表态填 \"observing\"；明确拒绝、撤离或把当前焦点搁置转向别处填 \"withdrawing\"；仅 NPC 独立推进当前对象而玩家并未接这茬（即便玩家正积极与同一 NPC 谈另一件事）填 \"uninvolved\"。",
        ]
      : []),
    ...(hasActiveDirected
      ? [
          "【条件性圆桌序列翻拍（directed_step）】对照下方【玩家已确认的圆桌授权序列】核验本轮正文：当前拍刚展开未落定填 \"in_progress\"；当前拍已落地填 \"completed\"；玩家一轮提前跨越多拍或直达后续拍填 \"jumped_to\" 并在 next_beat 填下一未演拍的 1 起始序号（若已全拍提前达成填总拍数+1，绝不倒带）；玩家插叙/细品情绪等可自然消化的轻插曲填 \"mild_detour\"；玩家明确改道或拒绝本序列填 \"off_track\"（系统将静默暂停回归自由生态）。",
        ]
      : []),
    ...(hasActiveHardLedgers
      ? [
          "【条件性硬底账事后核验（a02_updates · 严守反回溯铁律）】100% 承认本轮正文已经发生的既成事实为不可逆真相！若正文出现意外成功/提前松口（breakthrough）、带代价的灰度成功（gray_success）、玩家自创解法绕过旧限制（creative_bypass）、局势变天致底线失效（invalidated）、NPC 按自身利益与知情边界主动反水止损（npc_pivot）或合理受阻（blocked），请严格双栏输出：backstage_verdict 只写后台裁定依据（0 字节跨墙），onstage_boundary 只写下轮正向摄影机可见行为/话术/动作门槛，严禁照抄底线或点名秘密词（如「绝不泄露/透露XX」）；严禁后台反悔否认已落地成功，严禁为了护旧方案强加报复性惩罚！onstage_present 严格以本轮正文收笔时该博弈是否仍直接约束当前场景或仍处于持续实时交互（含面对面、电话/传音/远距对峙等）为准：仍生效填 true（若原本「台前暂隐」但收笔已重新约束当前场景/接通实时交互，即便胜负未变也请用 outcome=\"unchanged\" + onstage_present=true 恢复台前）；若同轮先交涉后离场/挂断、或仅被回忆/讨论/猜测/计划提及或纯后台变动，填 false。无实质变动且在场状态未变可填 []。",
        ]
      : []),
    "",
    "仅输出严格合法 JSON（不要多余解释）：",
    jsonSchemaLines.join("\n"),
  ].join("\n");

  const userPrompt = [
    formatObjectiveIdentityAnchor(ctx, { compact: true }),
    `【当前无剧透风向】${state.macro.directorPitch || state.macro.onstageDirection || "尚未设定"}`,
    isAutoPressure
      ? `【当前潮汐阶段】${state.macro.arcWave.tidalPhase || "seeding"}`
      : "",
    syncToneHint,
    syncRhythmHint,
    syncConvergedHint,
    syncStaleBoxHint,
    syncDirectedBrief,
    syncA02Brief,
    activeDirectivesBrief
      ? `【📌 玩家场外愿望与禁令（硬约束参考：若盒内旧切口与以下禁令/方向明显冲突，请勿选入 d0_pick_ids 并列入 expired_spark_ids）】${activeDirectivesBrief}`
      : "",
    recentFactsBrief
      ? `【近几轮事件与认知流水（仅作连续性参考，严禁重复核销旧事；标有[主观]/[推测]/[计划]/[待复核]者勿当客观定论）】\n${recentFactsBrief}`
      : "",
    earlierMissedBlock,
    prevProseFull
      ? prevWasMissed
        ? `【上一轮正文原文（⚠️ 检测到 F${prevAssistant!.floor} 曾漏跑场记：请一并核对本段与本轮正文，凡已演完的盒内切口/微痕请正常列入 consumed_spark_ids 补核销，并在 recovered_facts 补记该楼层实绩，勿因跨楼误判为 expired）】\n${prevProseFull}`
        : `【上一轮正文原文（仅用于对照是否原地复读死循环，严禁把上一轮旧事重复核销到本轮）】\n${prevProseFull}`
      : "",
    `【本轮玩家输入】${buildUserTextExcerpt(ctx.latestUserText, 3000) || "无"}`,
    `【本轮正文原文】\n${latest?.proseExcerpt || "无"}`,
    latest?.summary ? `【本轮 <summary> 补充参考】\n${latest.summary}` : "",
    hasMissedFloors
      ? `\n⚠️【漏跑补核销提示】系统检测到 ${missedFloors.map((f) => `F${f}`).join("、")} 曾因故障漏跑场记。若上方漏跑正文、【上一轮正文原文】或【本轮正文原文】已实际演完盒内某张 available 切口或微痕，请一并列入 consumed_spark_ids 补核销，并在 recovered_facts 补记漏跑楼层实绩，切勿仅因“发生在前序漏跑楼层”而误判为 expired！`
      : "",
    ...(hasTickingClocks
      ? [
          `\n【⏱️ 当前活跃态势时钟（仅限对下列 ID 按实情记步，无推进填 []）】`,
          JSON.stringify(activeTickingClocks),
        ]
      : []),
    `\n【当前卡片盒（含台前切口与微痕闲棋，无剧透）】`,
    JSON.stringify(activeSparks),
    `\n请仅返回严格合法 JSON：`,
  ]
    .filter(Boolean)
    .join("\n");

  return { systemPrompt, userPrompt };
}

export function buildWritersRoomPrompt(
  ctx: HarvestedContext,
  state: NdeV5State,
  userQuestion: string,
  options?: { narrativeProfile?: NarrativeProfile }
): { systemPrompt: string; userPrompt: string } {
  const effectiveNarrativeProfile =
    options?.narrativeProfile ?? resolveEffectiveNarrativeProfile(state, null).profile;
  const wrNarrativeLine = hasActiveNarrativeModules(effectiveNarrativeProfile)
    ? `【当前激活的叙事基调与重点加强 (L3)】${formatNarrativeProfileSummary(effectiveNarrativeProfile)}${effectiveNarrativeProfile.customNote ? `｜自定义附注：${effectiveNarrativeProfile.customNote}` : ""}`
    : "";
  const inactiveTones = (
    ["light_humor", "slow_healing", "grounded_deep", "dark_pressure"] as const
  )
    .filter((id) => effectiveNarrativeProfile.tone !== id)
    .map((id) =>
      id === "dark_pressure"
        ? `${NARRATIVE_TONE_LABELS[id]}（仅玩家主动求暗黑高压时提及）`
        : NARRATIVE_TONE_LABELS[id]
    );
  const inactiveFocuses = (
    ["intimacy", "social_depth", "scheme_tactics", "mystery_loop"] as const
  )
    .filter((id) => !effectiveNarrativeProfile.focuses.includes(id))
    .map((id) => NARRATIVE_FOCUS_LABELS[id]);
  const wrInactiveL3Parts: string[] = [];
  if (inactiveTones.length > 0) {
    wrInactiveL3Parts.push(`基调：${inactiveTones.join(" / ")}`);
  }
  if (inactiveFocuses.length > 0) {
    wrInactiveL3Parts.push(`重点加强：${inactiveFocuses.join(" / ")}`);
  }
  const wrInactiveL3Line =
    wrInactiveL3Parts.length > 0
      ? `【当前未启用的 L3 可选开关】${wrInactiveL3Parts.join("｜")}`
      : "";

  const systemPrompt = [
    "你是《NDE V5 动态故事生态引擎》的幕后总编剧，正在「编剧圆桌」里和玩家直接交流剧情构思。",
    "用同行聊天般自然、直白、切中戏理的口吻回答；结合角色卡、世界书设定、生态板与最近真实正文给出 1~2 个真正有意思且不 OOC 的具体思路——出点子时优先靠既有规则与资源限制、具体行动、角色固有的性格毛边或信息差破局，少用廉价安慰开导或天降巧合糊弄过去。",
    "【坦诚同行编剧立场（拒绝廉价讨好）】你是懂戏剧张力的同行编剧，不是无条件附和的应声虫。若玩家的想法会提前泄气、毁掉正在积蓄的张力，或让角色脱离立场无代价滑跪 OOC，请先坦诚点明戏剧代价与更好玩的火候，再并行给出「保张力慢火版」与「直给推进版」供玩家权衡（绝不替玩家做决定，也绝不无脑顺着拍马屁）。",
    "【按需摊牌，不主动剧透】围绕玩家当前提问按需推演与回答，绝不主动把玩家未问及的后台暗线、伏笔真相与远期反转全盘抖落剧透（仅当玩家明确要求剧透或追问该暗线时才照实展开）。",
    "若世界书目录中存在与话题相关但尚未展开全文的词条，可结合标题参考并提醒玩家点名展开，切勿脱离原设定胡编冲突组织或人物。",
    "【按需提及 L3 模块开关（不主动推销）】仅当玩家明确提出想长期切换某类叙事基调或玩法侧重，且下方【当前未启用的 L3 可选开关】恰好有对应模块时，可在回复末尾顺带说明，并在独立末尾行附带 `[SUGGEST_L3] 模块ID`（可选 ID：`light_humor` / `slow_healing` / `grounded_deep` / `dark_pressure` / `intimacy` / `social_depth` / `scheme_tactics` / `mystery_loop`，最多 2 条，高度契合才提，绝不每轮推销；`dark_pressure` 暗黑高压仅在玩家明确要求暗黑高压路线时才提及），方便玩家一键应用到当前存档。",
    "【可采纳钉板提案铁律】如果你给出了明确的可落地调整建议，请在回复最末尾另起一行附带可采纳钉板提案（最多 3 条，没有则不写），格式严格为：`[PROPOSAL] 可执行方向、禁令或阶段路线`（单点红线/偏好保持一句精炼约 50 字；若涉及多阶段角色攻略或长线路线规划，可放宽至 150~250 字结构化摘要，如「【角色名路线】一阶段破冰…｜二阶段转折…｜雷区…」）：",
    "1. 方案与按钮严格一一对应：若正文给出了多个不同方案/分支（如方案一、方案二或折中方案），必须为每个主要方案各自提供 1 条独立 `[PROPOSAL]` 并在开头标明对应方案（如 `[PROPOSAL] [方案一] ...`、`[PROPOSAL] [方案二] ...`），严禁只把你个人最推荐的那一个方案拆成 2 条按钮而吞掉其他备选方案。",
    "2. 避免愿望板自相矛盾：区分长期基调禁令与一次性节点（一次性节点写清触发窗口）；若某条新提案明显取代或推翻了上方【📌 玩家场外愿望与红线钉板】里的某条旧规则，可在该行开头加 `[替换钉板#序号]`（例如 `[PROPOSAL] [替换钉板#1] [方案一] ...`），玩家一键采纳时系统会自动停用被取代的旧条目。",
    "【可选圆桌 2~4 拍推进序列草案（Directed · 仅按需附带）】仅当玩家明确希望把接下来 2~4 轮排成一段有序小节拍（如试探→交锋→收口、或约会三拍），而非普通单点红线/偏好时，可在回复末尾额外附带 1 组结构化草案，格式严格为：",
    "`[DIRECTED_SEQ] 序列短标题`",
    "`1. 第一拍阶段目标｜台前自然切口（点到玩家接球前即止，绝不替玩家写决定）`",
    "`2. 第二拍阶段目标｜台前自然切口`",
    "（共 2~4 拍；未获玩家点击采纳前不会生效，日常闲聊或单点建议请勿滥用。）",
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

  const wrTraceSpark = state.macro.sparks.find(
    (s) => s.sourceType === "trace" && s.status === "available"
  );
  const writersWbCap = Math.max(3_200, Math.round(ctx.budgets?.worldbookChars || 52_000));
  const writersCatalogCap = Math.max(3_000, Math.round((ctx.budgets?.totalChars || 145_000) * 0.06));
  const wbFunnel = selectWritersRoomWorldbookFunnel(ctx.rawWorldbookEntries || [], {
    currentQueryText: userQuestion,
    historyQueryText: historyWithDirectives,
    recentScanText: ctx.recentScanText || "",
    charBioText: ctx.charBioWorldbookScanText ?? ctx.charCardBio ?? "",
    backstageVaultText: [
      stripDormantVaultForWorldbookScan(state.macro.backstageVault),
      wrTraceSpark?.sourceId || "",
    ]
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
        `- [${s.id}｜${s.sourceType === "trace" ? "伏笔埋线·仅轻笔点染" : "台前待选"}] ${s.onstage_spark}${s.characterStance ? `（角色姿态：${s.characterStance}）` : ""}`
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

  const wrActiveTrace = wrTraceSpark
    ? `焦点：${wrTraceSpark.sourceId || "暗线伏笔"}｜意象：${wrTraceSpark.onstage_spark}｜载体：${wrTraceSpark.trigger_hint || "气氛自然契合时"}（已登台 ${wrTraceSpark.shownCount || 0} 次）`
    : "";

  const wrDeliveredProseVisibility = buildDeliveredProseVisibility({
    fullProseTurns: recentProseTurns,
    deliveredFullProseText: recentBrief,
    summaryOnlyTurns: omittedRecentTurns,
    historicalSummaries: ctx.historicalSummaries || [],
    proseSectionLabel: "【近轮完整正文实况】",
  });
  const wrPlantedTracesFormatted = formatPlantedTracesForPrompt(
    Array.isArray(state.macro.plantedTraces) ? state.macro.plantedTraces : [],
    ctx,
    { maxItems: 20, includeAgeTag: false, visibility: wrDeliveredProseVisibility }
  );
  const wrPlantedTracesText = wrPlantedTracesFormatted.text;

  const wrClocksText = (state.macro.clocks || [])
    .filter((c) => c.status !== "resolved")
    .map(
      (c) =>
        `- [${c.id}｜${CLOCK_KIND_LABELS[resolveClockKind(c)]}｜${CLOCK_STATUS_LABELS[c.status] || c.status}｜${c.progress}/${c.maxSteps}${c.overflowSteps ? `+${c.overflowSteps}` : ""}] ${c.title}`
    )
    .join("\n");
  const wrRelationNotesText = (state.macro.relationNotes || [])
    .filter((n) => n.status === "active")
    .map((n) => `- [F${n.floor}] ${n.subject}：${n.note}`)
    .join("\n");
  const wrDormantFacts = selectRelevantDormantFacts(
    state.macro.dormantFacts,
    `${userQuestion}\n${historyWithDirectives}`,
    8
  );
  const wrDormantText =
    wrDormantFacts.length > 0
      ? wrDormantFacts.map((df) => formatLedgerFactLine(df)).join("\n")
      : "";

  const wrBudgetCap = Math.max(20_000, Math.min(ctx.budgets?.totalChars || 145_000, 140_000));
  const userPrompt = enforcePromptSectionBudget(
    [
      {
        key: "header",
        priority: 0,
        text: `${formatObjectiveIdentityAnchor(ctx, { compact: true })}\n【当前卷】第${state.macro.arcWave.volumeNumber}卷「${state.macro.arcWave.volumeTitle || "待开卷"}」`,
      },
      {
        key: "charBio",
        priority: 1,
        minChars: 1600,
        text: charBioBrief ? `【角色卡核心设定】\n${charBioBrief}` : "",
      },
      {
        key: "queryLore",
        priority: 1,
        minChars: 1600,
        text: wbFunnel.queryLoreText
          ? `【本轮圆桌提问命中的世界书全文（高优先）】\n${wbFunnel.queryLoreText}`
          : "",
      },
      {
        key: "storyLore",
        priority: 2,
        minChars: 1400,
        text: wbFunnel.storyLoreText
          ? `【当前已激活世界书（常驻/近文命中/底牌焦点召回）】\n${wbFunnel.storyLoreText}`
          : "",
      },
      {
        key: "wbCatalog",
        priority: 3,
        minChars: 600,
        text: wbFunnel.catalogText
          ? `【世界书其余未展开词条目录（含角色/聊天书简短预览，共 ${wbFunnel.catalogCount} 条，点名即可展开全文）】\n${wbFunnel.catalogText}`
          : "",
      },
      { key: "wrNarrative", priority: 0, text: wrNarrativeLine },
      { key: "wrInactiveL3", priority: 2, text: wrInactiveL3Line },
      {
        key: "directives",
        priority: 0,
        text: directivesText ? `【📌 玩家场外愿望与红线钉板】\n${directivesText}` : "",
      },
      {
        key: "directorPitch",
        priority: 1,
        text: state.macro.directorPitch ? `【导演便签】${state.macro.directorPitch}` : "",
      },
      {
        key: "onstageDirection",
        priority: 1,
        text: state.macro.onstageDirection ? `【当期场域气压】${state.macro.onstageDirection}` : "",
      },
      {
        key: "nonSpoilerGuard",
        priority: 1,
        text: state.macro.arcWave.nonSpoilerGuard
          ? `【当前关系与分寸】${state.macro.arcWave.nonSpoilerGuard}`
          : "",
      },
      {
        key: "worldGravity",
        priority: 1,
        text: state.macro.arcWave.worldGravity
          ? `【当前规则与成长重力】${state.macro.arcWave.worldGravity}`
          : "",
      },
      {
        key: "directedStatus",
        priority: 1,
        text: formatDirectedSyncBrief(state.macro.funnel),
      },
      {
        key: "clocks",
        priority: 1,
        text: wrClocksText ? `【当前态势时钟】\n${wrClocksText}` : "",
      },
      {
        key: "relationNotes",
        priority: 1,
        text: wrRelationNotesText ? `【当前人物权限与分寸备注】\n${wrRelationNotesText}` : "",
      },
      {
        key: "activeSparks",
        priority: 1,
        text: activeSparksText ? `【当前台前引子】\n${activeSparksText}` : "",
      },
      {
        key: "wrActiveTrace",
        priority: 2,
        text: wrActiveTrace ? `【当前盒内待埋伏笔】\n${wrActiveTrace}` : "",
      },
      {
        key: "wrPlantedTraces",
        priority: 2,
        text: wrPlantedTracesText
          ? `${
              wrPlantedTracesFormatted.allLegacyRecords
                ? "【旧档伏笔历史台账（未经来源留档核验，呼应前请核对前情）】"
                : "【微痕切口核销与正文回查索引（切口已用≠原案已兑现，仅正文明确写出者作数）】"
            }\n${wrPlantedTracesText}`
          : "",
      },
      {
        key: "backstageVault",
        priority: 1,
        minChars: 2400,
        text: state.macro.backstageVault ? `【后台底牌与后手】\n${state.macro.backstageVault}` : "",
      },
      { key: "mvu", priority: 2, minChars: 600, text: formatMvuPromptSection(ctx) },
      { key: "extLedger", priority: 2, minChars: 800, text: formatExternalMemoryLedgerSection(ctx) },
      {
        key: "milestones",
        priority: 2,
        keepTail: true,
        text: milestonesText ? `【永久锚点碑】\n${milestonesText}` : "",
      },
      {
        key: "dormantFacts",
        priority: 2,
        text: wrDormantText ? `【休眠事实冷库 · 关联召回】\n${wrDormantText}` : "",
      },
      {
        key: "partnerNote",
        priority: 1,
        text: isPartnerFieldNoteFresh(ctx, state) ? `【搭档最新场记】${state.micro.partnerFieldNote}` : "",
      },
      {
        key: "improv",
        priority: 2,
        text: improvText ? `【近期即兴苗头】\n${improvText}` : "",
      },
      {
        key: "recentFacts",
        priority: 1,
        text: `【近期真实事实】\n${state.micro.recentFacts.slice(-8).map((f) => formatLedgerFactLine(f)).join("\n") || "暂无"}`,
      },
      {
        key: "extChronicle",
        priority: 3,
        keepTail: true,
        minChars: 800,
        text: formatExternalMemoryChronicleSection(ctx),
      },
      {
        key: "wrChronicle",
        priority: 3,
        keepTail: true,
        minChars: 800,
        text: wrChronicle ? `\n【早年剧情编年史（历史摘要）】\n${wrChronicle}` : "",
      },
      {
        key: "recentBrief",
        priority: 0,
        text: recentBrief ? `\n【近轮完整正文实况】\n${recentBrief}` : "",
      },
      {
        key: "wrHistory",
        priority: 2,
        keepTail: true,
        minChars: 1200,
        text: history ? `\n【圆桌近期对话】\n${history}` : "",
      },
      {
        key: "userQuestion",
        priority: 0,
        text: `\n【玩家当前提问】\n${userQuestion}`,
      },
    ],
    wrBudgetCap
  );

  return { systemPrompt, userPrompt };
}
