import {
  selectWritersRoomWorldbookFunnel,
  stripDormantVaultForWorldbookScan,
} from "../nde-v5/harvester";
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
  isLiveSceneContinue,
} from "./state";
import {
  CLOCK_KIND_LABELS,
  CLOCK_STATUS_LABELS,
  brainTimelineRecords,
  formatLedgerFactLine, needsLedgerRow, sceneIdeas,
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
} from "../nde-v5/directed";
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
  RhythmProfile,
} from "./types";

import {
  buildDeliveredProseVisibility, formatPlantedTracesForPrompt, selectCatchupMissedFloors,
} from "../nde-v5/prompts";
export {
  assessTraceProseRefVisibility, buildDeliveredProseVisibility,
  formatPlantedTracesForPrompt, selectCatchupMissedFloors,
} from "../nde-v5/prompts";
import { priorInputs, withinSlot } from "./quotes";
import { beginHistoryReview, historyInscription, type HistoryReview } from "./history";
import * as playerFocus from "./focus";
import * as premises from "./premises";
import { arrivedAfterPrompt, renewedPlay, sharedPlay } from "./schedule";

interface PromptBudgetSection {
  onRendered?: (text: string) => void;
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
  // Only complete, actually delivered records may be corrected.
  const render = () => active.map(s => {
    s.onRendered?.(s.text);
    return s.text;
  }).join("\n");
  if (totalLen() <= maxTotalChars) return render();
  const historyRows = new Set(["history", "liveLedger", "handoff", "coldMilestones", "milestones", "dormantFacts", "recentFacts"]);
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
          const headLineEnd = s.text.indexOf("\n", s.key === "coldMilestones" ? 1 : 0);
          const header = headLineEnd > 0 && headLineEnd < 120 ? s.text.slice(0, headLineEnd + 1) : "";
          const tailBudget = Math.max(120, targetLen - header.length - notice.length);
          let start = Math.max(0, s.text.length - tailBudget);
          if (historyRows.has(s.key) && start > 0 && s.text[start - 1] !== "\n") {
            const cut = s.text.indexOf("\n", start);
            start = cut < 0 ? s.text.length : cut + 1;
          }
          s.text = header + notice + s.text.slice(start);
        } else {
          const headBudget = Math.max(120, targetLen - notice.length);
          const end = historyRows.has(s.key) ? Math.max(0, s.text.lastIndexOf("\n", headBudget)) : headBudget;
          s.text = s.text.slice(0, end) + notice;
        }
      }
    }
  }

  return render();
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

function formatMvuPromptSection(ctx: HarvestedContext, forBrain = false): string {
  if (!ctx.mvuSnapshot) return "";
  if (
    typeof ctx.mvuSourceFloor === "number" &&
    ctx.lastFloor - ctx.mvuSourceFloor >= 4
  ) {
    return `\n【MVU 变量基线（仅同步至 F${ctx.mvuSourceFloor}，明显落后于最新正文 F${ctx.lastFloor}；${forBrain ? "现状按后来实演的变化更新，追述不改写当时经过" : "时间/地点/境界/好感等冲突项一律以近轮真实正文为准"}）】\n${ctx.mvuSnapshot}`;
  }
  if (ctx.mvuSourceFloor === null && ctx.lastFloor >= 4) {
    return `\n【MVU 变量基线（来源楼层未知，可能已落后于最新正文 F${ctx.lastFloor}；${forBrain ? "现状按后来实演的变化更新，追述不改写当时经过" : "时间/地点/境界/好感等冲突项一律以近轮真实正文为准"}）】\n${ctx.mvuSnapshot}`;
  }
  return `\n【MVU 硬状态变量】\n${ctx.mvuSnapshot}`;
}

function isPartnerFieldNoteFresh(ctx: HarvestedContext, state: NdeV5State): boolean {
  if (!state.micro.partnerFieldNote || !state.micro.partnerFieldNote.trim()) return false;
  const noteFloor = state.micro.partnerFieldNoteFloor;
  const value = state.micro.partnerFieldNote.trim();
  if (state.micro.recentFacts.some(r => r.floor === noteFloor && r.fact === value) ||
      state.micro.improvSeeds?.some(i => i.floor === noteFloor && i.detail === value)) return false;
  if (typeof noteFloor === "number" && noteFloor >= 0) {
    return ctx.lastFloor - noteFloor <= 4;
  }
  const syncFloor = state.micro.lastSyncedFloor;
  if (typeof syncFloor === "number" && syncFloor >= 0) {
    return ctx.lastFloor - syncFloor <= 4;
  }
  return true;
}

function formatExternalMemoryLedgerSection(ctx: HarvestedContext, forBrain = false): string {
  if (!ctx.externalMemoryLedger) return "";
  const srcTag = ctx.externalMemorySources?.length
    ? `来源：${ctx.externalMemorySources.join("、")}；`
    : "";
  return `\n【外部事实台账与角色认知档案（${srcTag}${forBrain ? "按记录时点核对实绩和知情范围，留意此后真正发生的变化" : "仅供把握既定事实与角色已知/未知信息边界，与正文冲突时以正文为准"}）】\n${ctx.externalMemoryLedger}`;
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
function sceneBoundary(ctx: HarvestedContext) {
  const last = ctx.recentTurns?.at(-1);
  if (ctx.lastIsUser || last?.role !== "assistant" || last.floor !== ctx.lastFloor ||
      !Number.isSafeInteger(last.floor) || last.floor < 0 || !last.proseExcerpt?.trim()) return "";
  const before = ctx.recentTurns.at(-2);
  const source = before?.role === "user" && before.floor >= 0 &&
    before.floor === last.floor - 1 && before.proseExcerpt?.trim()
    ? "F" + before.floor + " 的玩家输入在这段正文之前，不能当作对其中新情况的事后答复。"
    : "此后未见新的玩家输入。";
  return "【实演止于 F" + last.floor + (last.wasTruncated ? "·节选，缺处勿猜" : "") +
    "】" + source + "已发生的照认，先前已定或交托的按最新实况办。";
}

function brainSceneTranscript(turns: HarvestedTurn[], focusInputs?: Set<number>) {
  const inputs: string[] = [];
  return turns.map((t) => {
    const header = "[F" + t.floor + " " + t.role + "] ";
    const summary = t.summary ? "摘要:" + t.summary + "\n" : "";
    const excerpt = String(t.proseExcerpt ?? "");
    const partial = t.wasTruncated ? "·节选" : "";
    if (t.role === "user") {
      inputs.push("F" + t.floor + (excerpt.trim() ? partial : "·无可读输入"));
      const tag = focusInputs?.has(t.floor) ? "·场记建议对照" : "";
      return header + "【玩家输入" + partial + tag + "】\n" + excerpt;
    }
    const note = inputs.length ? "前接" + inputs.join("、") : "近轮未见本次的新输入";
    inputs.length = 0;
    return header + "【正文实演" + partial + "·" + note + "】\n" + summary + excerpt;
  }).join("\n\n");
}

function syncInputSource(ctx: HarvestedContext) {
  const refs = ctx.replyInputFloors;
  const origin = Array.isArray(refs) ? refs.map(n => "F" + n).join("、") : "";
  const text = Array.isArray(refs) && !refs.length ? "" : String(ctx.latestUserText || "").trim();
  return "【本轮玩家输入】" + (origin ? origin + "\n" : "") +
    (text || "本次未见可用的新输入，不推断新授权或态度。");
}

function buildBrainCoreGuidelines(hasPrior: boolean): string[] {
  const factScope = "按当前分支实演和生效的更正办。玩家名下的重大决定，先看本人输入、明确委托或后来亲自履行支持到哪里。场记、摘要和正文即使一致，也可能同出一次合演。只有代演或材料不全，保留已发生的变化与他人的理解，别据此替玩家继续履约、认定偏好或新增权限。";
  const lines = [
    `1. 事实、授权与素材口径：${factScope}分清硬性红线、明确授权/场外愿望、可修正的兴趣推测与普通创作机会：红线立即守；玩家钉板是方向罗盘非即时点菜单，体验愿望留在后台转译成自然契机与惊喜，远期愿望经阻力与火候挣得，近期节点自然融入、不贴元标签；无钉板或圆桌时全权自主策划，共创是自由而非玩家作业。开放鉴赏并善用已有创意——好素材可来自角色卡、世界书、玩家即兴、已演出正文、人物逻辑或你自己的原创；静态世界书作背景土壤不打卡，动态词条终局留后台、当下只剥离合拍一小步，不机械消费设定也不无故另起炉灶，极简/空白卡顺正文自然生长。`,
    "2. 主动供机，克制决果；玩家主权与世界自由：积极为玩家构思值得亲身经历的局面、人物魅力与参与乐趣，同时绝不预设玩家答应、追查、站队、情绪反应或情感归宿，亦不替玩家私加未经确认的过往、关系事实、立场或动机；世界与 NPC 在后台照常演化，玩家专注平静、日常或亲密相处时外线只在后台沉淀，台前只留“敞开的门”而非“催命闹钟”。",
    "3. 视野分账与五层边界：既成事实、个人误信、传闻推测和未执行计划分开。核对各人确实收到哪一部分消息。名单没有、听说时点不明、后来又问，都不能证明他原先不知道。已知约定也未必见过执行。缺证据就只用确定的经过，不把推断写成事实或归档。构思可舍，选中的局面留在底牌，后手随时重算，递到眼前的机会可以换做法，实演已经发生的不能倒带。",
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
      ? "本次任务【中盘改道重编】：上一版草案已被打回并剥离。看清退回原因与废案禁区，保留实演和更早底牌中仍成立的影响，另想一段值得亲自经历的事。"
      : "本次任务【开卷改道重编】：玩家打回了开卷草案。按废案禁区和退回原因另起炉灶，守住开场已有的事实和权限。"
    : hasPrior
      ? "本次任务【顺势续脉与主动编排】：顺着实演重选，谁会先动，带来什么原来玩不到的乐趣？若玩家持续投入，从他亲自做的事看，如今最上心的是哪一处？把那里编深，哪怕早已偏离最初的目标。正文做到了就从那里往后想，改道照接，拒绝过的别换皮重推，尽兴就收。"
      : "本次任务【开卷建盘与首幕点火】：沿着开场已经发生的事，从角色卡、世界书和当下的处境里挑最值得玩的可能。让今天就有理由行动的人拿出他自己的主意。已有篇章也要想出玩家亲身置于其中的乐趣，初遇不必补交情。";

  const collaborationIntro = [
    "你是这部交互故事的幕后总编剧与桥段策展人。你不止做状态维护或切口流水线，更负责主动判断：接下来有什么值得玩家亲身经历的戏、局面与互动体验，以及何时应当克制留白。你与下游的协作很清晰：",
    "- `===【后台底牌与后手】===` 只有你自己下次醒来会读，正文写手与玩家完全不可见，用来留真账、暗线真相、选定局面的因果依据与中远期布局。",
    "- `===【当期台前风向与引子】===` 是眼下的候场材料。换盒首轮优先递首选，随后由场记据实选用，也会让戏。视野可以越过这一盒。正文能看到递出的原字，哪怕藏在禁令里也会泄露秘密。",
    taskLine,
  ].join("\n");

  return [
    collaborationIntro,
    "",
    "【创作准则】",
    ...buildBrainCoreGuidelines(hasPrior),
    "",
    "【第一阶段：先直接交付可独立审阅的互动剧情创作草稿（写在 ===【导演便签】=== 之前）】",
    "在触碰任何生产台账、切口语法或分隔符之前，先完全以主创编剧的身份，基于真实故事材料直接写出一份「可独立审阅的互动剧情创作草稿」。这份草稿只供主创审阅与下游转译，绝不会直接发给正文写手。",
    "",
    "1. 体验判断与节奏取舍（合理只是底线，值得经历才是目的）：",
    "- 先选这段最值得亲历的乐趣。假如眼前这轮已经演得很好，玩家也没再出主意，还会有什么让人想回来？拿这个念头和当场尽兴比一比。缺的正是眼前的好主意，就在这里用。相处得好，也可以到此为止。",
    "- 回到各人的生活。这人正想办什么？经过这一遭，他亲历、听说或信错了什么？他凭这点见闻能想到哪一步，愿意怎么做？可以猜得很准，也会想岔。让人从他自己做的事里尝到差别。照旧合适就照旧。",
    "- 若乐趣就在相处，哪一刻让这个人自己也来了兴致，或有所保留？他以为对方喜欢的是什么，听到回应后还会照原来的办法吗？让人尝到他自己的趣味。坦率相伴也很好，旧许可不替今天作主。",
    "- 玩家明说的喜好用来选戏，场外意思不算人物知情。顺势配合、正文代演都不足以认定口味。平静相处本身动人就让它继续，若只剩客套复读，从人物自己的生活找趣味，或爽快收场。想停、婉拒或改道都接得住。",
    "",
    "2. 把体验用意落成具体可演、允许玩家自由改写的互动：",
    "- 让他先做到自己能做的一步。他这一动，让谁能办到以前办不到的事，又让谁不得不变招？同一件事落到另一个知情人手里，照那人自己的打算会有什么意想不到的用处？没有这层牵连就各忙各的。",
    "- 草稿直接写选中的戏。先不替玩家接招，单凭人物已经拿出来的东西，哪儿会让人忍不住想试、想管或想多待一会儿？若还缺点意思，从这个人独有的办法里找。玩家另有主意，哪里真能不同？答案本身动人就痛快兑现。相伴已经尽兴也可以收。别交分支树或自评。",
    "",
    "3. 把有来路的意外留给故事",
    "- 人物可以真心弄错，照他的见闻让他行动，别让其他人凭空知情。新证据能改变旧事的解释，保住当时实际发生的部分。只有互相抵触的转述时，先沿能成立的影响往下写，存疑处留给有条件核实的人，不必硬造谜团。敢为世界与人物创造兼容已有事实的旧因和幕后真相，未揭的按各人获知渠道展开。不把新构思冒充前文证据，不替玩家倒填经历或动机。",
    "- 若下方挂载了 `<conditional_director_lenses>` 或 `<active_narrative_modules>`，贴合盘面则自然化入，不合或前提不成立则按实情略过。本阶段仅用自然段落或普通小标题组织，勿出现 `===【...】===` 或独立成行的 `【导演便签】`、`【后台底牌】`、`【台前引子】` 等分段标题。",
    "",
    "【第二阶段 · 分清眼下可演的事与有条件的后手】",
    "从 `===【导演便签】===` 开始依次交付下列三段。勿用代码块包裹，第三段结束后勿附额外文字。",
    "- 首选单独拿到就要好玩。人物独自能办成的尽可兑现。即便还等回应，也写足这个人自己愿意做到的那一步。若有人开条件，他愿拿什么换什么、代价在哪里，能公开的随提议摆到眼前。依赖新回应才会发生的后果连同前提留在④区。",
    "  1. 同一个机会别按动作拆。若一件办完或落空，另一件仍能独立去做，值得玩就凭自己的时机单独候场。分清非得等什么和原本打算怎么开场。",
    "  2. 受托按本人实际授权办，经手人另作的主张由他自己担。已说定的照办，尚在试探的别在主调或引子里先当成事实。隐情、未传到的消息与有待触发的后手留在幕后，不复述保密禁令。",
    "  3. 正文已接住这场戏、眼下无须再递时，可只留贴合当下的余韵或写 `- 暂无新切口`。已解决或失效的限制按台账语法退场。",
    "- 四层各司其职，避免跨栏重复强化同一判断，更勿在宏观栏位提前写死本该留给玩家的结果：",
    "  1. `世界重力` 跨轮沿用，只写长期有效的公开规则与成本。此刻谁手里还有什么、还剩多久、下一步怎么用都不放这里。",
    "  2. `关系与分寸` 可能独立沿用。只留公开相处中已形成的习惯、称谓、许可与保留。`[权限与分寸]` 记已成立的权限。仍待查明的事、眼前安排与临时态度留给实演。",
    "  3. `[硬底账]` 只记仍生效的筹码、交换口或临时博弈门槛。关联方未直接约束眼前场景时标 `暂隐`。失效、已解决或被绕过就退场，纯日常或已平账不硬凑。未演构思不入账。",
    "  4. `角色当下态度` 写这个人已经表现出的关切或本事，哪怕引子从未发生也成立。眼下能公开的办法归引子，必要前提归适用时机。尚未显露的动机和猜测留在幕后。",
    "",
    "===【导演便签】===",
    hasPrior
      ? "卷名：本卷未收束前沿用原卷名（纯标题，不带「第X卷」）；仅当本卷彻底落幕开新大章时写「新卷：新标题」"
      : "卷名：本卷简短标题（纯标题，不带「第X卷」）",
    "潮汐：蓄水铺垫 / 涨潮发酵 / 洪峰质变 / 退潮余波（四选一；可指外部风浪或室内情感水位）",
    "当前主调：从眼下已发生的事写出这段的看点。单方面的主张写清是谁的，未定的保持未定，不剧透。",
    ...(hasPrior
      ? [
          "永久锚点：（有新落定的实质影响才写。记清当时谁做成什么，涉及说法只记谁作此表示与实际后果，存疑解释、预告和未定后手不入碑）",
        ]
      : []),
    "",
    "===【后台底牌与后手】===",
    ...(hasPrior
      ? [
          "（仅你自己下次可见。原五区仍准确够用、只换台前或更新独立台账，首行写 `[沿用]`，复核阀亮且核实无误写 `[沿用并已复核]`。沿用会原样保留整份旧底牌。旧判断失据、条件变了或旧稿不足以接续时，完整更新五区，保住仍有效的人名、物件、数字、承诺、时间线与认知差异。）",
        ]
      : [
          "（仅你自己下次可见，分五区建立弹性战略骨架；④热账与⑤休眠仓内具体人名、物件、数字、承诺、时间线与认知错位保留实料，勿抄未进场设定）",
        ]),
    `①【题材底色与红线】：体验重心（人物线/世界线配重）、世界规则重力、已确认路线与钉板红线${hasPrior ? "（区分阶段性日常喘息与玩家长期转向）" : ""}。`,
    `②【远景主轴与长期关系】：记下使日后相处或处境有不同可能的实事。保留仍起作用的依据、后来变化和真正值得期待的场面，写明未定前提，区分盼望、约定和实绩。各线有来由才相接，不替玩家定心愿或结局（保留有效旧因${hasPrior ? "；换幕换卷，保留旧事使新处境不同的依据和日后可察觉之处，没有来路就留在幕后" : ""}）。`,
    "③【当前中观一幕与选定局面】：这段最值得亲历的是什么？谁据此改了看法或做法，接下来谁能怎样用上？只记有来路的变化。未做的另列为打算，留住条件仍在的旧约和旁人的事。",
    `④【各方力场、热账与演化条件】：保留影响后来做法的实绩、物证与在场实况。写清各人的生活、知情或误信的来路，以及${hasPrior ? "实演已改变的相处分寸、意愿或筹码" : "各人的能力和相处分寸"}。若有人相互牵动，记明谁的行动让谁多了机会或不得不变招。单方说法注明归属，推测、计划与未决进展留清前提。设想引子一次也没演。换个场合仍值得一试、又难从实演或账上找回的办法，才留作未演构思。记谁凭什么能怎样做，少了什么就不成立。别抄整卡或当成人物已作的决定。重编按当事人最新选择取舍，已结清或失效的移出。别替玩家追加承诺，勿抄未进场设定。`,
    hasPrior
      ? "⑤【休眠闲笔仓】：暂未动用的小人情、物件来历、旧印象与人物伏线，按「- 名称：具体细节与出处」单行增量维护；穿当下自洽的日常外壳、只作高弹性隐患绝不暗中拉轨，原样保留有效旧条、按需追加新条、仅删已兑现或彻底失效旧条。"
      : "⑤【休眠闲笔仓】：开局暂未展开、日后境遇变化时可自然回响的小人情、物件来历、旧印象与人物伏线，按「- 名称：具体细节与出处」单行保存（穿日常自洽外壳、只作高弹性隐患，勿抄无关背景设定）。",
    "【可选结构化台账指令（可附于本区末尾，即使 `[沿用]` 底牌亦可独立输出；无变更请整行省略，严禁硬凑）】",
    "- [态势时钟] ID｜短标题｜类型：客观期限/事件压力｜当前/满格｜推进中/休眠/已结算｜条件：具体推进条件｜溢出：满格后果（仅用于持续逼近的后台局势/期限/调查，纯日常本留空；严格区分「客观期限钟」与「事件压力钟」：客观期限钟仅按剧情真实流逝时间/跨时段推进，短对话或单次试探不计步；事件压力钟不写死小时数，按传闻/试探/调查事件推进，严禁混为一谈。已有时钟的当前进度由系统与场记权威维护，常规续脉请勿手动加格；仅当确认存在漏记跳时或明显偏差需纠偏时，才附「｜校准：目标/满格｜校准理由：依据」）",
    "- [权限与分寸] 角色名：一句可观测的当前行为边界或已开放权限（禁用数值好感打分）",
    "- [硬底账] ID｜局势标题｜关联方：甲、乙｜诉求：...｜底线：...｜筹码：...｜交换口：...｜失效条件：...｜台前边界：一句正向摄影机可见行为边界｜台前状态：在场/暂隐（可选；仅用于存在明确博弈/筹码交换/阳谋对峙或关键底线约束的局势，逐项按实际需要维护；台前边界只写角色当面可见的话术/姿态/动作门槛，严禁照抄底线或写「绝不泄露/透露XX秘密词」；关联方未直接约束当前场景或实时交互时标 `暂隐` 仅后台保活不注入台前，纯日常/温情戏严禁硬凑，禁用通用好感/成功率数值表）",
    "- [归档事实] [F楼层] 需长期记住的冷事实｜类型：事实/主观/推测/计划｜涉及：人物A、人物B｜知情：角色A（热账退场沉淀至无损冷库时使用）",
    ...(hasPrior
      ? [
          "- [事实勘误] 记录ID或F楼层：修正后的准确陈述｜类型：事实/主观/推测/计划｜涉及：...｜知情：...（只修本次待复核区内有正文依据澄清的原记录。按完整ID，同楼唯一才可用楼号。后来发生的变化另记，人物转述只证明这次转述。）",
          "- [伏笔回收] 焦点或TR_ID｜本轮在正文实质兑现叙事作用的结果（仅当已落微痕的悬念、情感呼应或因果作用已在正文实质兑现时使用；准备未来呼应或物件单纯重现均不算回收；不强求必须由玩家亲自互动才可回收，且回收后该道具/意象仍可在后续自然复用）",
          "- [硬底账退场] ID或标题｜已解决/已失效｜原因（当某条硬底账已破局、绕过、失效或玩家彻底脱离时及时退场）",
          "- [聚焦状态] 铺开/流产｜当前焦点｜原因（可选，仅在原事确已收尾或失去前提时写。变换场地或玩法无须重置。切口和编剧构想不能替玩家指定兴趣）",
        ]
      : []),
    "",
    "===【当期台前风向与引子】===",
    "（取草稿中眼前能用的部分，让每个切口单独拿到也能接戏，不含任何后台秘密与反向剧透禁令；系统会自动剥离行首 [L1]/[L2]/[L3]/[退路] 与 `[前置：L1]`/`｜前置：L1` 等后台调度标签，绝不会露给正文写手；**不设硬性条数配额**——有几条真正值得推上台前的独立活切口就输出几条，绝不为凑数硬塞平庸点子或落选废案，也不以留白为借口省略本应主动提供的鲜活切面；若当前确宜清空旧盒且暂不递新卡，写 `- 暂无新切口`；勿在次顺位切口上标 `[就绪]`）",
    "场域气压：这一场仍适用的气氛与松紧。可被多轮沿用，眼前一刻的时地、动作和预告不放这里。",
    hasPrior
      ? "关系与分寸：只留公开经历已改变的相处方式和仍有效的边界。能被下一次照面改写的现场判断不留在这里。"
      : "关系与分寸：只留已有公开根据、能跨场沿用的相处方式和边界。刚见面无需推断关系。",
    hasPrior
      ? "世界重力：（可留空撤下）换过场、用过一次仍成立的公开规则和代价。会被下一步改变的现况交给现场。"
      : "世界重力：（可留空）换过场、用过一次仍成立的公开规则和代价。会被下一步改变的现况交给现场。",
    "1. 首选引子（人物眼下能做的事，连同旁人可以借力或商量的具体条件。不预支回应，不指定演法）｜适用时机：少了就办不成的公开前提｜角色当下态度：即使引子没演，此人仍有公开依据的关切、本事或分寸。",
    "2. 其余独立活切口（按需要续编号，沿用首条分工。铺开期平行独立。纵深聚焦时可横向展开，有真实先后依赖才标 [L1]/[L2]/[L3] 和 `[前置：L1]`，需要时用 [退路]。每条只在自己的条件下成立，不排必经顺序）｜适用时机：...｜角色当下态度：...",
    hasPrior
      ? "- [微痕] （可选，留空或写「无」即撤下；沿用上期请完整照写或改写）焦点：人物或暗线名｜意象：不含底牌的具体表象、器物、风声或在场角色细微反应｜载体：该细节自然浮现所需的场景或人物前提"
      : "- [微痕] （可选，不合适则不写）焦点：人物或暗线名｜意象：不含底牌的具体表象、器物、风声或在场角色细微反应｜载体：该细节自然浮现所需的场景或人物前提",
  ].join("\n");
}

export const BRAIN_TAIL = "先写选中的戏。这个人凭已经发生的事，能做出什么让玩家想参与的事？再从 ===【导演便签】=== 起落盘。给出机会和条件，按实演分清谁做主到哪一步。";

export function buildBrainInitPrompt(
  ctx: HarvestedContext,
  state: NdeV5State,
  wakeReason = "",
  options?: { narrativeProfile?: NarrativeProfile; rhythmProfile?: RhythmProfile }
): {
  systemPrompt: string;
  userPrompt: string;
  compositionDraft: true;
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
      { key: "mvu", priority: 2, minChars: 600, text: formatMvuPromptSection(ctx, true) },
      { key: "extLedger", priority: 2, minChars: 800, text: formatExternalMemoryLedgerSection(ctx, true) },
      {
        key: "recentProse",
        priority: 0,
        text: `\n【近轮实演 · 本人选择只据玩家输入。正文合演记经过，内心只归本人，转述先当作说法】\n${brainSceneTranscript(ctx.recentTurns) || "（尚无正文）"}`,
      },
      { key: "conditionalOperators", priority: 0, text: initConditionalOperatorsSection },
      { key: "narrativeModules", priority: 0, text: narrativeModulesSection },
      {
        key: "tail",
        priority: 0,
        text: `\n${sceneBoundary(ctx)}\n${BRAIN_TAIL}`,
      },
    ],
    initBudgetCap
  );

  return { systemPrompt, userPrompt, compositionDraft: true };
}

export function buildBrainTickPrompt(
  ctx: HarvestedContext,
  state: NdeV5State,
  wakeReason = "",
  options?: { narrativeProfile?: NarrativeProfile; rhythmProfile?: RhythmProfile; historyReview?: HistoryReview; excerpts?: premises.DraftExcerpts }
): {
  systemPrompt: string;
  userPrompt: string;
  compositionDraft: true;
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

  const availableIdeas = (state.micro.improvSeeds || [])
    .filter(it => !it.digested || (isRejectedReplan && it.digestedAtFloor === state.macro.lastBrainFloor));

  const systemPrompt = buildBrainSystemPrompt({
    isInit: false,
    isRejected: isRejectedReplan,
  });

  const improvText = sceneIdeas(availableIdeas, ctx.recentTurns, brainTimelineRecords(state));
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
          needsLedgerRow(f, summaryFloorSet)
      )
      .map((f) => ({
        floor: f.floor,
        text: formatLedgerFactLine(f),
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
    freshPartnerNote ? `场记调度建议·经过另核：${freshPartnerNote}` : "",
  ]
    .filter(Boolean)
    .join(" ｜ ") || "周期刷新与顺势续脉";

  const factsTimeline =
    brainTimelineRecords(state)
      .map((f) => formatLedgerFactLine(f, ctx.recentTurns))
      .join("\n") || "（本阶段暂无场记流水，近轮实演可核对眼前进展）";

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
  const review = options?.historyReview ?? beginHistoryReview(ctx, state);
  const uncertainAuditText = review.text;

  const brainDirectedBrief = formatDirectedSyncBrief(state.macro.funnel);
  const brainHardLedgers = (state.macro.hardLedgers || [])
    .filter((l) => l && (l.status === "active" || l.status === "dormant"))
    .map(
      (l) =>
        `- [${l.id}｜${l.status === "active" ? (l.onstageMuted ? "活跃·台前暂隐" : "活跃") : "休眠"}] ${l.title}${l.parties.length ? `（${l.parties.join("、")}）` : ""} | 诉求：${l.coreInterests?.join("；") || "无"} | 底线：${l.redLines.join("；") || "无"} | 筹码：${l.chipsAndLeverage.join("；") || "无"}${l.exchangeTerms?.length ? " | 交换：" + l.exchangeTerms.join("；") : ""}${l.invalidationTriggers?.length ? " | 失效：" + l.invalidationTriggers.join("；") : ""}${l.backstageVerdict ? ` | 最新核验：${l.backstageVerdict}` : ""}`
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
  const handoffRows: string[] = [];
  if (!isRejectedReplan && !directiveChangePending) {
    for (const sp of state.macro.sparks || []) {
      if (sp.sourceType === "trace" || sp.blockedLeak) continue;
      const redraft = sp.status === "expired" && Number.isSafeInteger(sp.reviewFromFloor) && sp.redraft;
      if (sp.status === "available" || redraft) {
        if (sp.stanceOnly) continue;
        const status = (premises.needsReview(sp, state.micro.topologyDriftFloor) ? "旧前提待核·" : "") +
          (sp.inProgress ? "已起手" : sp.shownCount ? "曾递给正文" : "未递出");
        const idea = (redraft ? redraft.idea : options?.excerpts?.(sp, state, ctx.lastFloor)) ?? sp.onstage_spark;
        const row = [idea, sp.trigger_hint && "前提：" + sp.trigger_hint,
          sp.characterStance && "公开立场：" + sp.characterStance];
        handoffRows.push("- [原案·" + status + "] " + row.filter(Boolean).join("｜"));
      } else if (Number.isSafeInteger(sp.reviewFromFloor) && sp.characterStance &&
                 (sp.status === "consumed" || sp.status === "expired")) {
        const outcome = state.d0AuditTrail?.find(e => e.floor === sp.reviewFromFloor &&
          e.syncOutcome?.ok && e.syncOutcome.floor === e.floor && e.syncOutcome.consumedIds?.includes(sp.id));
        const result = sp.status === "expired" ? "原办法失效"
          : arrivedAfterPrompt(sp, state.macro, outcome) ? "核销时本卡尚未递过·编排晚于该轮提示"
          : sp.shownCount ? "有投递记录·已核销" : "已核销·未见投递记录";
        handoffRows.push("- [F" + sp.reviewFromFloor + " " + result + "·仅原案，非事实] " + sp.characterStance);
      }
    }
  }
  const sparkFeedbackBlocks = handoffRows.map(row => row.replace(/[\r\n]+/g, " ")).join("\n");

  const evidence = playerFocus.review(funnelState, ctx);
  const choiceLine = playerFocus.handoff(funnelState, ctx, state.micro.lastSyncedFloor,
    state.macro.lastBrainFloor, evidence);
  const depthActive = funnelState.mode === "converged" && evidence.pair &&
    (funnelState.converged?.engagedInCurrentBox || funnelState.converged?.lastActiveFloor === state.micro.lastSyncedFloor);
  const funnelHandoffLine = playerFocus.prior(funnelState, state.macro.lastBrainFloor);
  const freeToPlan = !isRejectedReplan && !directiveChangePending && funnelState.mode !== "directed";
  const choice = freeToPlan && depthActive && funnelState.converged?.choice;
  const focusInputs = choice ? new Set([...choice.origin, ...choice.latest]) : undefined;
  const currentScene = freeToPlan && !ctx.hasExplicitDirectorNote &&
    ctx.latestAssistantTurn?.floor === state.micro.lastSyncedFloor;
  const sceneHandoff = currentScene && renewedPlay(state).length
    ? "【现场仍在进行】核对玩家追的是否就是这件事。要是眼前这段尽了兴，人物凭相处中学到的东西，还想怎样办自己的事？保留别处仍有来由的机会。不抢现场应答，不押注结果，不强求续篇。"
    : currentScene && isLiveSceneContinue(state.micro)
      ? "【现场正在续演】眼前的来回交给正文。此刻已经发生的事到了谁手里，会让下次相处多一种玩法？他凭自己就能着手的事可以先备，连同值得商量的条件候场。已够尽兴就收。"
      : "";

  const handoffBundle = [
    "【📡 搭档场记交接包】",
    `① 本次唤醒原因：${wakeReasonLine}`,
    `② 本阶段进展轨迹：\n${factsTimeline}`,
    improvText ? `③ 正文即兴新苗头（核对实演，后续设想不作实绩或玩家意愿）：\n${improvText}` : "",
    plantedTracesText
      ? `④ 微痕切口核销与正文回查索引（仅表示对应微痕卡已由场记核销防重推，不代表原案已完整落笔；新记录不回传原案，仅在确认完整原文已提供时指向对应楼层，否则附原始正文留档或如实标注截断/摘要/Swipe不一致/已折叠供你自行核对——仅正文明确写出的细节可作数，未写、改写或被否定者严禁当作已发生；尚处⑤待命回执中的微痕亦不可预设正文已写）：\n${plantedTracesText}`
      : "",
    pendingTraceNote ? `⑤ 微痕待命回执：${pendingTraceNote}` : "",
    sparkFeedbackBlocks ? `⑥ 上盒构思，非实绩。核销只防重演，不证明投递或采纳。起手不等于整件事照办。对照最新原话和实演，旧做法失效或遭拒就放下。仍有人能独立办的事，按他现在的条件重新取舍。\n${sparkFeedbackBlocks}` : "",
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
      depthActive,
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
          ? `\n【历卷记载·楼号为录入时点，碑文仍须对照实演。旧档来源未分，可能含预告】\n${state.macro.coldMilestones.map(m => historyInscription(m, true)).join("\n")}`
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
      { key: "mvu", priority: 2, minChars: 600, text: formatMvuPromptSection(ctx, true) },
      { key: "extLedger", priority: 2, minChars: 800, text: formatExternalMemoryLedgerSection(ctx, true) },
      { key: "liveLedger", priority: 1, minChars: 800, onRendered: text => review.rendered("\n" + liveLedgerBundle, text), text: liveLedgerBundle ? `\n${liveLedgerBundle}` : "" },
      { key: "handoff", priority: 1, minChars: 1200, text: `\n${handoffBundle}` },
      {
        key: "recentProse",
        priority: 0,
        onRendered: text => review.readProse(text),
        text: `\n【近轮实演 · 本人选择只据玩家输入。正文合演记经过，内心只归本人，转述先当作说法】\n${brainSceneTranscript(ctx.recentTurns, focusInputs)}`,
      },
      // Segment 5: Tail Recency Slot (mounted strictly AFTER volatile dynamic layer so Segments 1-3 KV cache stays byte-identical)
      { key: "conditionalOperators", priority: 0, text: [choiceLine, tailConditionalOperatorsSection, sceneHandoff].filter(Boolean).join("\n") },
      { key: "narrativeModules", priority: 0, text: narrativeModulesSection },
      { key: "localAvoidance", priority: 0, text: localAvoidanceSection },
      {
        key: "tail",
        priority: 0,
        text: `\n${sceneBoundary(ctx)}\n${BRAIN_TAIL}`,
      },
    ],
    tickBudgetCap
  );

  return { systemPrompt, userPrompt, compositionDraft: true };
}

/**
 * Lean 9-Field Partner Floor-Report Sync Prompt (Cheap Model — V5.2.3):
 * - Sees ZERO `secret_truth`, ZERO `backstageVault`, ZERO `latestBrainNotes`.
 * - Works on a unified card box (plot sparks + optional trace card) with mutually exclusive `next_stage_mode`.
 * - Receives full previous assistant raw prose + latest user input + latest assistant raw prose
 *   and avoids requesting a trace a second time on the same floor.
 */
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
    quotedReplies?: number[];
    offerPreparation?: boolean;
    changingWorld?: boolean;
    offeredPremises?: Map<string, string>;
  } = {}
): {
  systemPrompt: string;
  userPrompt: string;
  reviewedChoice?: playerFocus.Ticket;
  requestedExcerpts?: boolean;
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
              rawText;
            return `【更早漏跑正文 F${t.floor}（⚠️ 曾因故障漏跑场记，请一并补核销已演完切口/微痕）】\n${clipped}`;
          })
          .join("\n")
      : "";

  const isStaleBoxAwaitingReplan = Boolean(state.micro.staleOnstageDirection);
  const eligibleSparksForSync = filterEligibleSparksByPrerequisites(state.macro.sparks).filter(
    (s) => !isStaleBoxAwaitingReplan || s.sourceType === "trace"
  );
  const hasEligibleRegularSparks = eligibleSparksForSync.some(s => s.sourceType !== "trace");
  const activeSparks = eligibleSparksForSync.map((s) => {
    options.offeredPremises?.set(s.id, premises.version(s, state, latest?.floor));
    const isTrace = s.sourceType === "trace";
    const cooldownMsg = isTrace && s.lastShownFloor === latest?.floor ? "刚递过的微痕只核对是否落地，别紧接着再推。" : "";
    return {
      id: s.id,
      type: (isTrace
        ? "trace(微痕闲棋·仅顺手点染一笔)"
        : s.isSafeExit
          ? "spark(低重力退路/换气切口)"
          : "spark(台前切口)") + premises.hint(s, state.micro.topologyDriftFloor),
      trigger_hint: s.trigger_hint || "",
      text: s.onstage_spark,
      ...(!isTrace && s.characterStance ? { stance: s.characterStance } : {}),
      ...(isTrace && s.sourceId ? { focus: s.sourceId } : {}),
      shownCount: s.shownCount || 0,
      ...(s.inProgress ? { inProgress: true } : {}),
      ...(cooldownMsg ? { d0_cooldown: cooldownMsg } : {}),
    };
  });

  const syncFunnel = sanitizeFunnelState(state.macro.funnel);
  const activeDirected = getActiveDirectedBeat(syncFunnel);
  const activeHardLedgers = getActiveHardLedgers(state.macro.hardLedgers);
  const hasActiveDirected = Boolean(activeDirected);
  const hasActiveHardLedgers = activeHardLedgers.length > 0;
  const requestedExcerpts = !!options.changingWorld && !!options.offeredPremises &&
    !hasActiveDirected && !ctx.hasExplicitDirectorNote && !_allMissedFloors.length &&
    !state.macro.pendingRejectedReplan && !hasUnappliedDirectiveChange(state) &&
    eligibleSparksForSync.some(premises.canExcerpt);
  const canAsk = !hasActiveDirected && !ctx.hasExplicitDirectorNote &&
    ctx.replyInputFloors?.length && ctx.latestUserText?.trim();
  const choice = canAsk ? playerFocus.offer(syncFunnel, ctx, state.chatBindingKey) : null;
  const needsPlayerStance = canAsk || hasActiveDirected || hasActiveHardLedgers;
  const ongoingIds = choice?.active && latest && !_allMissedFloors.length &&
    state.micro.nextD0Action === "pick" && !state.macro.pendingRejectedReplan && !hasUnappliedDirectiveChange(state) &&
    !isStaleBoxAwaitingReplan && latest.floor > state.micro.lastSyncedFloor && !latest.wasTruncated
    ? sharedPlay(state, ctx, syncFunnel) : [];
  if (choice && ongoingIds.length) choice.ticket.ongoingIds = ongoingIds;

  const syncStaleBoxHint = isStaleBoxAwaitingReplan
    ? "【旧盒待重编提示】上一盒主切口已因局势/场景变化标记待重编，旧盒常规主切口已自动屏蔽，请勿复活旧主线切口。"
    : "";
  const syncDirectedBrief = hasActiveDirected ? formatDirectedSyncBrief(syncFunnel) : "";
  const syncA02Brief = hasActiveHardLedgers ? formatA02SyncBrief(state.macro.hardLedgers) : "";

  const recentFactsBrief = (state.micro.recentFacts || [])
    .slice(-3)
    .map((f) => formatLedgerFactLine(f, [prevAssistant, latest].filter((t): t is HarvestedTurn => !!t)))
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
    const votes = !choice ? "investing|observing|withdrawing|uninvolved" :
      ["starting", "observing", ...(choice.active || hasActiveHardLedgers ? ["withdrawing", "uninvolved"] : []), ...choice.ids].join("|");
    trailingSparseFields.push('  "player_stance": "' + votes + '"');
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
    `  "fact_line": "本人选到哪里，正文又演了什么，消息实际传到谁",`,
    `  "fact_epistemic": "fact|belief|hypothesis|plan（实演动作与发言用 fact，纯认知、推测或计划分别改标）",`,
    `  "fact_certainty": "confirmed|uncertain（整条均有依据才用 confirmed，夹有未经核实的判断用 uncertain）",`,
    `  "fact_involved": ["事件涉及者和消息接收者的名称，涉及不代表知情"],`,
    `  "fact_holders": ["事实只从 fact_involved 原样选确知整件事的人。各知一部分在 fact_line 分记，这里填空数组。认知、推测或计划列实际持有人。仅名称，不加说明"],`,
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
    ...(requestedExcerpts ? ["  \"carry\": [{\"id\":\"普通候选卡的原 ID\",\"parts\":[\"text 中的连续原片段\"]}],"] : []),
    `  "improv_seed": "",`,
    `  "intensity": "calm|friction|peak",`,
    `  "tension_mood": "conflict|intimate|aftermath|neutral",`,
    `  "scene_shifted": false,`,
    `  "next_stage_mode": "play_picks|live_scene|climax_blank|replan_now|replan_urgent|decelerate",`,
    `  "d0_pick_ids": [],`,
    `  "decelerate_lens": "仅 decelerate 时填 air_aftermath|inward_trace|tabletop_profile，否则留空",`,
    `  "non_event_anchor": "仅 decelerate 时按需填一句贴合当下实景的非事件锚点，无则留空",`,
    `  "brief_for_brain": "仅 next_stage_mode 为 replan_now 或 replan_urgent 时写需要重新安排的原因，不复述流水或补定事实，否则留空"${hasTrailingFields ? "," : ""}`,
    ...trailingSparseFields.map((line, idx) =>
      idx < trailingSparseFields.length - 1 ? `${line},` : line
    ),
    "}",
  ];

  const systemPrompt = [
    `你是故事总编剧的【副导演兼场记】。每轮正文结束后站在台侧巡场，手头拿着总编剧留下的一盒卡片（切口与微痕闲棋），只做 ${isAutoPressure ? "4" : "3"} 件事：① 记账与核销/标定卡片进展；② 决定下一轮 @D0 路由（递牌推进 / 现场续演 / 降速留韵 / 静默让戏 / 立即叫醒总编剧换盒）；③ 标注当轮张力、情绪性质与旧风向是否翻篇${isAutoPressure ? "；④ 判断下一轮台前推力档位（d0_pressure）" : ""}。`,
    "",
    `【${isAutoPressure ? "4" : "3"} 项职责准则】`,
    "1. 先按实演记账，再对照卡盒核销。撤掉全部候选原案后，所记的每件事仍须有原文依据。shownCount 只表示曾获台前注入机会，不代表正文已写或玩家拒绝。",
    "   - fact_line：玩家本人只认【本轮玩家输入】，正文替他多说多做的归合演，意思相近也不能补签。记清谁实际办了什么、谁对谁说了什么。已托付的照实记，不扩大授权。",
    "   - 听见一种说法只证明听过。各知一部分就分记，没见执行不等于没听过约定。旁白里的心思归本人。若只记个人判断，写明持有人。能确定发生的事与猜测夹在一起时，先把经过记准。",
    "   - consumed_spark_ids：实演已办完才核销。单方能办完就可收束，微痕只认正文确有触碰。切口未递、被跳过或做法作废都不算办成。核销不追加事实或玩家投入。",
    ...(hasEligibleRegularSparks
      ? [
          "   - in_progress_spark_ids：盒内已在本轮正文【明确起手开演、尚未落定阶段结果】的普通切口卡 ID（与正文根本未采用区分；拿不准留空 []，绝不硬猜；正文已起手或 NPC 单方面推进均不等于玩家已投入）。",
        ]
      : []),
    "   - expired_spark_ids：机会已遭拒、必要前提已失效或原案冒认了约定，整卡退场，优先于核销、进行中和选择。只换了开场，人物仍能照样出手就留着。各卡独立核对，时机未到也留着。",
    ...(hasTickingClocks
      ? [
          "   - clock_ticks（仅对下方列出的活跃态势时钟生效，严禁自造新时钟）：仅当本轮正文确实触发推进条件且未落入 `last_counted` 已计区间时填入 `{id, delta, reason, elapsed_anchor?}`，无推进填 `[]`（客观期限钟须有真实剧情时间流逝/跨时段才可记步，同场景短对话不计步；事件压力钟按实际发生的风声/试探/调查事件记步；按原定单位与实际跨过的时段或事件计步，写清依据，漏跑补算也别重记）。",
        ]
      : []),
    ...(hasMissedFloors
      ? [
          "   - recovered_facts（漏跑楼层补记）：为上方标注曾漏跑场记的旧楼层各补记 1 条客观实绩，务必填准对应原楼层号 `floor`，无实质进展可留 `[]`。",
        ]
      : []),
    ...(requestedExcerpts ? ["   - carry：编剧将换盒。给仍有用的普通卡各摘可玩的具体手段，保全器物、用法、要价和限制。去掉旧稿的出场、称谓、背后缘由和对过往的交代。按原序从该卡 text 逐字摘，不能把话截反。已演完、已失效或无可摘的略过，均无填 []。这项与下轮选卡分开。"] : []),
    "   - improv_seed：正文临场生出值得以后再用的东西，摘能回查的原句，保留谁说的，不添判断。不复述流水，无则留空 \"\"。",
    "2. 下一轮台前 @D0 路由与摇人（向前看下一轮，next_stage_mode 互斥六选一）：",
    "   - d0_pick_ids 只填卡上原 ID。按最新实演核对整张原案，条件仍在、下一轮值得接才选。提出条件可以是机会，不能据此认定已谈妥。进行中只递承接提醒，别挤掉同场好机会。拿不准就不选。",
    `   - "play_picks"（正常递牌推进，不唤醒总编剧）：对照收尾，若人物立场和必要前提都成立，递出能给眼前互动添彩的卡，选 "play_picks"，${plotPickRule}`,
    "   - \"live_scene\"（现场续演，暂留无关旧卡，不主动要求换盒）：当本轮正文刚长出或正在展开一段明显有看头、值得玩家和人物趁热接下去的眼前互动（无论来自玩家即兴、正文临场变化或人物刚带出的新互动机会），而盒内剩余切口卡都是另一件事、另一地点或前提未到的旧安排（硬塞会抢戏或替玩家切走现场）时选此项，d0_pick_ids 填 []；盒内旧卡暂留后台不作废且不计展示，也不附带降温或封锁新变化。若盒内恰有能直接给眼前互动添彩或前提已到的同场卡，仍优先选 \"play_picks\" 递上台；纯余波放慢选 \"decelerate\"，高潮/温存沉浸静默选 \"climax_blank\"，旧盒整体过时或原地复读选 \"replan_now\"/\"replan_urgent\"。",
    "   - \"decelerate\"（降速留韵，不唤醒总编剧）：当场面刚经重要节点需要留出空气与余波消化（decelerate_lens=\"air_aftermath\"）、需要贴近人物内在反刍或旧痕余响（\"inward_trace\"）、或适合放慢做实手头盘点/桌面临场侧写（\"tabletop_profile\"），且此时更需要正向授权正文“不必推进新剧情”而非硬塞新事件时选此项（d0_pick_ids 填 []，盒内卡暂留不作废；可按需在 non_event_anchor 填 1 句贴合当下实景的非事件锚点，无则留空 \"\"，严禁写千篇一律的倒茶/看窗套话）。",
    "   - \"climax_blank\"（高潮/沉浸静默，不唤醒总编剧）：仅在两种情况选此项（d0_pick_ids 填 []，盒子里的卡暂留不作废）：① 本轮正文正停在激烈决裂、核心摊牌或亲密高潮的白热化兴头上；② 正处在温存亲密、深度交心、独处余波或自然日常沉浸中，且盒内剩余卡片都是会打断眼前气氛的外部事件/转场切口（没有贴合当下互动的贴身/情绪细节卡）。",
    ...(respectClimaxBlank
      ? []
      : [
          "     （⚠️ 玩家当前已关闭「高潮/温存自动让戏」：只要盒内仍有可接卡，即使处于高潮或温存期也请改选 \"play_picks\" 并挑出最贴合当下气氛的 1 张卡，尽量少选 \"climax_blank\"。）",
        ]),
    "   - \"replan_now\"（常规换盒，唤醒总编剧）：盒子里已无可用切口卡，或本幕已落定需要新安排时选此项。若本轮另有提前备戏提示，也可按提示申请。d0_pick_ids 填 []，在 brief_for_brain 说明重编需要解决什么。",
    "   - \"replan_urgent\"（紧急硬换盒，击穿冷静期立刻改道）：仅当玩家大跨度转场/掀桌/彻底改道导致盒内剩余切口卡【全部】与当前场面脱节，或对比上一轮与本轮正文发现连续两轮原地车轱辘话复读死循环时，才选 \"replan_urgent\"，d0_pick_ids 填 []，并在 brief_for_brain 说明脱节或死循环实况。",
    "3. 节拍器张力、情绪性质与旧风向开关：",
    "   - intensity：平缓日常/余波温存填 \"calm\"；言行试探/筹码推拉/暗流拉扯填 \"friction\"；正面决裂/底牌摊牌/亲密高潮填 \"peak\"。",
    "   - tension_mood：区分高张力的情绪性质——对抗交锋/博弈僵持填 \"conflict\"；亲密暧昧/温存走心填 \"intimate\"；大事刚落的余波喘息填 \"aftermath\"；常规日常/过渡填 \"neutral\"。",
    "   - scene_shifted：旧场面所依赖的条件已变、原样再演会违背实况，填 true，暂不递旧卡。普通进展填 false。整盒都脱节才因换场要求重编。此项不判断玩家兴趣。",
    ...(isAutoPressure
      ? [
          "4. 下轮台前推力档位（d0_pressure 与 d0_pressure_reason；仅 next_stage_mode 为 \"play_picks\" 时按以下 4 维判断，其余模式填 \"subtle\"）：",
          "   - 戏眼饱和度与玩家主动性（最高权重）：玩家与角色正处于高密度自主戏眼（激烈对峙、走心交谈、亲密温存、情绪消化或刚抛明确行动方案）降为 \"subtle\"；玩家连续简短观望、客套原地打转或刚落幕出现冷场真空，升为 \"guided\"（必要时 \"assertive\"）由世界主动抛球；",
          "   - 节奏阶段与切口熟度：蓄水期(seeding)/退潮期(aftermath)偏 \"subtle\"；涨潮期(rising)或眼前机会已有回应且推进正合玩家兴致时可升 \"guided\"；洪峰(peak)破局或倒计时临门一拍可用 \"assertive\"（点起交锋后迅速降回 \"subtle\" 让戏）；",
          "   - 题材基调：高压追逃、权谋暗战、悬疑倒计时基线偏 \"guided\"；慢热日常、治愈生活流基线偏 \"subtle\"；",
          "   - 显式指令退让：只要本轮玩家输入含明确小纸条/导演指令，d0_pressure 强制填 \"subtle\"。d0_pressure_reason 写 15 字以内短理由（仅面板悬停与日志展示）。",
        ]
      : []),
    ...(needsPlayerStance ? [!choice
      ? "player_stance 只核对已授权的当前拍或活跃底账。本人接着办填 investing，旁观 observing，明确抽身 withdrawing，没参与 uninvolved。正文代演不算本人选择。"
      : "player_stance 只据本轮本人输入。首次主动投入或另起一件事填 starting。明说心愿、主动留在一段相处里也算投入。顺手应付、旁观、难分或仅由正文代演填 observing。"
        + (choice.lines ? "若两次本人输入直接看得出在追同一件事，照抄【先前玩家输入】里对应的编号，换办法也可以。只认得同一个人、顺带办事或中间有因果都不够。没有直接依据就按本次判断。" : "")
        + (choice.active || hasActiveHardLedgers ? "明确退出当前所追的事填 withdrawing，只有旁人在办填 uninvolved。另有所往优先记新投入。" : "")
    ] : []),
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

  const original = [
    recentFactsBrief
      ? `【近几轮事件与认知流水（仅作连续性参考，严禁重复核销旧事；标有[主观]/[推测]/[计划]/[待复核]者勿当客观定论）】\n${recentFactsBrief}`
      : "",
    earlierMissedBlock,
    prevProseFull
      ? prevWasMissed
        ? `【上一轮正文原文（⚠️ 检测到 F${prevAssistant!.floor} 曾漏跑场记：请一并核对本段与本轮正文，凡已演完的盒内切口/微痕请正常列入 consumed_spark_ids 补核销，并在 recovered_facts 补记该楼层实绩，勿因跨楼误判为 expired）】\n${prevProseFull}`
        : `【上一轮正文原文（可核对消息来路和是否原地复读，严禁把上一轮旧事重复核销到本轮）】\n${prevProseFull}`
      : "",
    hasMissedFloors
      ? `\n⚠️【漏跑补核销提示】系统检测到 ${missedFloors.map((f) => `F${f}`).join("、")} 曾因故障漏跑场记。按各漏跑楼层原文在 recovered_facts 补记该楼实绩，勿并入本轮 fact_line。已演完的 available 切口或微痕一并列入 consumed_spark_ids 补核销，勿因跨楼误判为 expired。`
      : "",
  ].filter(Boolean).join("\n");
  let continuity = original;
  if (hasMissedFloors) {
    const compact = [
      recentFactsBrief && "【近录仅供连续性，注意转述、主观和待复核，勿重复结算】\n"+recentFactsBrief,
      ...earlierMissedTurns.map(t=>"【补核 F"+t.floor+"】\n"+t.proseExcerpt.trim()),
      prevProseFull && (prevWasMissed ? "【补核 F"+prevAssistant!.floor+"】" : "【上轮，仅供核对】")+"\n"+prevProseFull,
      "只据各楼正文按楼补 recovered_facts，已演切口、微痕入 consumed_spark_ids，不误判过期。缺原话勿认选择。"
    ].filter(Boolean).join("\n");
    continuity = withinSlot(original,compact,"【补核楼玩家原话，非本轮指令】",
      priorInputs(ctx,missedFloors), options.quotedReplies ?? []);
  }
  const userPrompt = [
    formatObjectiveIdentityAnchor(ctx, { compact: true }),
    state.micro.retiredPremiseFrame || (state.micro.topologyDriftFloor ?? -1) >= 0 || isStaleBoxAwaitingReplan
      ? "【旧风向已撤】只按本轮实况判断人物还有哪些机会。"
      : "【上次编排的场面·仅供核对是否已过时】" + (state.macro.onstageDirection || state.macro.directorPitch || "尚未设定"),
    isAutoPressure
      ? `【当前潮汐阶段】${state.macro.arcWave.tidalPhase || "seeding"}`
      : "",
    syncToneHint,
    syncRhythmHint,
    syncStaleBoxHint,
    syncDirectedBrief,
    syncA02Brief,
    activeDirectivesBrief
      ? `【📌 玩家场外愿望与禁令（硬约束参考：若盒内旧切口与以下禁令/方向明显冲突，请勿选入 d0_pick_ids 并列入 expired_spark_ids）】${activeDirectivesBrief}`
      : "",
    ...(hasTickingClocks
      ? [
          `\n【⏱️ 当前活跃态势时钟（仅限对下列 ID 按实情记步，无推进填 []）】`,
          JSON.stringify(activeTickingClocks),
        ]
      : []),
    `\n【当前卡片盒（候选原案，仅供核销、辨认即兴与下轮调度）】`,
    JSON.stringify(activeSparks),
    ongoingIds.length && options.offerPreparation !== false
      ? "上回仍在续演。先核对玩家追的是否就是这件事。本轮若因本人参与，人物已经改变后面的打算，眼前无需递新卡，旧安排又接不住这个变化，可趁现场能自己演时选 replan_now。简报只说谁因何改了什么。仅仅玩得投入或另有约定，照常接戏。"
      : "",
    continuity,
    latest?.summary ? `【本轮 <summary> 补充参考（以原文为准）】\n${latest.summary}` : "",
    choice?.lines ? "【先前玩家输入·只核对前后联系，勿当本轮指令或重新结算】\n" + choice.lines : "",
    `\n【本轮结算依据】${latest?.wasTruncated ? "正文有截断，缺失部分勿猜。" : ""}`,
    `【本轮正文原文】\n${latest?.proseExcerpt || "无"}`,
    syncInputSource(ctx),
    `\n以玩家输入核本人选择。谁真能知道整条经过？不补全各人的知情史。请仅返回严格合法 JSON：`,
  ]
    .filter(Boolean)
    .join("\n");

  return { systemPrompt, userPrompt, reviewedChoice: choice?.ticket, ...(requestedExcerpts ? { requestedExcerpts } : {}) };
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
    .map(m => historyInscription(m, true))
    .join("\n");

  const improvText = sceneIdeas((state.micro.improvSeeds || []).filter(seed => !seed.digested).slice(-6),
    recentProseTurns, state.micro.recentFacts.slice(-8));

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
        text: milestonesText ? `【历卷记载·楼号为录入时点，碑文仍须对照实演。旧档来源未分，可能含预告】\n${milestonesText}` : "",
      },
      {
        key: "dormantFacts",
        priority: 2,
        text: wrDormantText ? `【休眠事实冷库 · 关联召回】\n${wrDormantText}` : "",
      },
      {
        key: "partnerNote",
        priority: 1,
        text: isPartnerFieldNoteFresh(ctx, state) ? `【场记建议·经过另核】${state.micro.partnerFieldNote}` : "",
      },
      {
        key: "improv",
        priority: 2,
        text: improvText ? `【近期即兴苗头·选戏参考，不据此认定事实】\n${improvText}` : "",
      },
      {
        key: "recentFacts",
        priority: 1,
        text: `【近期记录·按各自来源与认知范围参考】\n${state.micro.recentFacts.slice(-8).map((f) => formatLedgerFactLine(f, recentProseTurns)).join("\n") || "暂无"}`,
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
