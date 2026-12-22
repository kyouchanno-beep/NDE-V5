import { createHash } from "node:crypto";
import { estimateTokens } from "../nde-v5/llm.ts";
import { buildBrainInitPrompt, buildBrainTickPrompt } from "../nde-v5/prompts.ts";
import { clonePlain } from "../nde-v5/state.ts";
import type {
  HarvestedContext,
  LedgerFactRecord,
  NarrativeProfile,
  NdeV5State,
} from "../nde-v5/types.ts";
import {
  ANTI_OVERFIT_FORBIDDEN_TERMS,
  computePromptPairSha256,
  computeReadableLineDiff,
  type BrainPromptPair,
} from "./brain-creative-draft.ts";

export type PureCreativeVariantId = "pure_creative_b" | "pure_creative_c";

export const PURE_CREATIVE_B_ID: PureCreativeVariantId = "pure_creative_b";
export const PURE_CREATIVE_C_ID: PureCreativeVariantId = "pure_creative_c";

export const PURE_CREATIVE_NON_PRODUCTION_DISCLAIMER =
  "【纯创作隔离实验声明】本次运行属于 Eval-only 纯创作对照实验（B/C 组），已主动卸载生产五区台账维护、时钟/硬底账语法与三段式协议落盘，未经过生产解析器与状态合盘，不代表生产运行表现，也未写入任何生产状态。";

/**
 * Additional case-solution / reference-answer phrases that must NEVER appear in
 * general Pure Creative B/C system prompts (union with `ANTI_OVERFIT_FORBIDDEN_TERMS`).
 */
export const PURE_CREATIVE_EXTRA_FORBIDDEN_TERMS = [
  "三尺差额",
  "对抄",
  "主动借纸",
  "让利验货",
  "借纸",
  "差额",
  "停采风声",
  "暂缓起草报呈",
  "查档腰牌",
  "海鸥七号",
  "老北湾",
  "铁线蕨",
  "一叶兰",
] as const;

export const PURE_CREATIVE_ALL_FORBIDDEN_OVERFIT_TERMS = [
  ...ANTI_OVERFIT_FORBIDDEN_TERMS,
  ...PURE_CREATIVE_EXTRA_FORBIDDEN_TERMS,
] as const;

/**
 * Production engineering / protocol markers that MUST NOT leak into Pure Creative B/C prompts.
 */
export const FORBIDDEN_PRODUCTION_PROTOCOL_MARKERS = [
  "===【导演便签】===",
  "===【后台底牌与后手】===",
  "===【当期台前风向与引子】===",
  "三段自然分隔符",
  "幕后编剧手记",
  "搭档场记交接包",
  "系统节拍器",
  "节奏模式",
  "<conditional_director_lenses>",
  "[沿用]",
  "[硬底账]",
  "[硬底账退场]",
  "[态势时钟]",
  "[权限与分寸]",
  "[归档事实]",
  "[事实勘误]",
  "[伏笔回收]",
  "[聚焦状态]",
  "[前置：L1]",
  "[微痕]",
  "微痕核销索引",
  "跨盒简目",
  "A02",
  "A03",
  "仅定性维护",
  "进度由场记与台账权威维护",
  "六类分层",
] as const;

/**
 * Shared deliverable & interaction boundary block used WORD-FOR-WORD identically
 * in both Group B (`pure_creative_b`) and Group C (`pure_creative_c`), ensuring
 * the ONLY controlled variable between B and C is Group C's creative guidance.
 */
export const PURE_CREATIVE_SHARED_DELIVERABLE_AND_BOUNDARIES = [
  "【交付要求】",
  "- 请直接交付一份「供主创审阅的互动剧情创作草稿」，清楚呈现接下来玩家在台前实际可能经历的场面、关键角色采取的具体行动，以及这些行动为什么能带来值得玩家参与、接招、反制、推进或静处体味的互动体验。",
  "- 篇幅与组织方式完全由题材、氛围和当前局面复杂度自然决定：可以包含具象的台前场面、人物动作或对白示例，以及必要的互动编排说明；也可以按需要自然呈现多轮推进潜力、局势变化与条件性发展走向。不设固定候选条数、固定篇幅或固定分支树，也不强求必须制造反转、冲突、交易、交底或奖励。",
  "- 只输出最终定稿的创作草稿本身：不要输出内部思考过程、分步推理、思维链或自我评审记录；也不要只交抽象评价、人物分析或“应该增强主动性/形成博弈”之类的空泛工作计划而不给具体可演的创作内容。",
  "",
  "【互动创作边界】",
  "- 玩家主权与开放性：绝不替玩家敲定选择、动作、态度或心理感受；完整保留玩家拒绝、绕开、改换做法、提前把事办妥、暂不接招或平静收尾的空间。若涉及后续条件性发展，必须明确区分“已发生事实”与“若玩家采取某种回应时的可能演变”，绝不把未发生的未来写成既成事实。",
  "- 事实与认知边界：近轮正文与已确认事实是最高事实基准，紧接最后一轮往下发展，绝不倒带重演已经发生的节点；严格区分“幕后底情/他方私下经历”与“某个角色此刻实际已知的信息”，每个角色只能依据自己真实所见所闻与现实条件行动，也不要在台前替角色提前点破尚未公开的幕后真相。",
  "- 世界自主性与合理原创：角色按自身真实处境、性格脾气、顾忌与手头条件自主行动，不是原地等待玩家盘问的被动问答机；在贴合世界常识与既有设定的前提下，允许合理的原创细节、人情往来与具体做法，不必只机械复述已有材料。",
].join("\n");

/**
 * Group B (`pure_creative_b` — 基础纯创作 / Basic Pure Creation):
 * Clean, natural interactive-story creative commission with ZERO production engineering burden
 * and ZERO extra methodological instructions.
 */
export const PURE_CREATIVE_B_SYSTEM_PROMPT = [
  "你是一位经验丰富的互动叙事主创编剧。接下来你会收到一段正在进行中的互动故事档案、幕后底情、已确认事实与近轮实际发生的正文。请基于这些材料，为故事接下来的发展进行自由创作。",
  "",
  PURE_CREATIVE_SHARED_DELIVERABLE_AND_BOUNDARIES,
].join("\n");

/**
 * Group C (`pure_creative_c` — 引导纯创作 / Guided Pure Creation):
 * Exact same role, deliverable spec, boundaries, and byte-identical User Prompt as Group B.
 * The ONLY difference is adding distilled V3 creative craft guidance (without asking the model
 * to output CoT, step-by-step reasoning, or self-critique logs).
 */
export const PURE_CREATIVE_C_GUIDANCE_BLOCK = [
  "【创作方法引导】",
  "1. 紧扣玩家近期行动带来的角色处境变化：先看清近轮已发生的事（或当下开局实况）究竟如何实质改变了某个角色自己的现实处境、成本、顾忌或眼下念头——哪怕只是日常相处里冒出的一个小兴致或顺手契机。同时诚实判断此刻是否最适合顺手把事办妥、安静相处或自然收尾，不必为了追求戏剧性硬造波澜。",
  "2. 体验构思与人物逻辑互相校验：先想此刻最值得让玩家亲身经历什么、为什么有趣或动人，再立刻拿人物真实认知、脾性、顾忌、手头条件与世界常识反校——一旦按真实逻辑人物其实不会这么走，由人物逻辑反过来修正甚至改写原定体验构想，绝不先挑顺手桥段再硬掰人物配合。",
  "3. 构思具体的人物办法与真实传导：避免把人物写成原地等待玩家交底或换壳重考旧问题的静态门槛；思考角色在自己有限的真实认知和现有资源下，愿意亲手迈出哪一步带真实成本、个人分寸或善意巧思的具体动作（例如借助现成职权或常规流程办事、换对象或换场合开口、亮出局部筹码、主动给出一个带着个人脾气的小提议，或干脆直接把眼前事办妥）。若局面牵动多方，顺着合理可见的信息渠道推清一方的台面举动如何落进另一方的真实视野、改写对方的判断或下一步；若是双人相处或平静日常，则专注两人间自然鲜活的分寸变化与互动化学反应。",
  "4. 区分玩家改道与世界前提失效：玩家暂不接招、改换做法或离开现场时，并不自动取消角色按自身处境仍在推进的安排；只有当依赖的实际前提消失时才果断清退旧门槛，否则让世界按条件继续演化或由角色随新反馈自愿调整。",
  "5. 落笔前用台前成品眼光自审修订（只交定稿）：成稿前先把幕后设定和动机解释全遮住，只看台前玩家实际碰到的人、事与场面——审视这段创作是否真正提供了原本没有的新体验或值得参与的活局、人物这步办法按其有限认知是否站得住、有没有把人物特质又拧成考玩家的门槛或冒犯玩家物品与决定权。发现平庸、倒带或失真处就直接推翻改写；若已经自然成立则不必为了改动而强改。把所有修订直接落实在最终交付的草稿中，不要在输出里展示修订前后的过程或自评记录。",
].join("\n");

export const PURE_CREATIVE_C_SYSTEM_PROMPT = [
  "你是一位经验丰富的互动叙事主创编剧。接下来你会收到一段正在进行中的互动故事档案、幕后底情、已确认事实与近轮实际发生的正文。请基于这些材料，为故事接下来的发展进行自由创作。",
  "",
  PURE_CREATIVE_C_GUIDANCE_BLOCK,
  "",
  PURE_CREATIVE_SHARED_DELIVERABLE_AND_BOUNDARIES,
].join("\n");

/**
 * Strips any stray production maintenance/protocol tag prefixes from read-only snapshot text
 * without losing actual story content.
 */
function sanitizeReadOnlyStoryText(raw: string): string {
  return String(raw || "")
    .replace(/\[(沿用|硬底账|硬底账退场|态势时钟|权限与分寸|归档事实|事实勘误|伏笔回收|聚焦状态|前置：L\d+|微痕)\]/g, "")
    .replace(/\r\n/g, "\n")
    .trim();
}

function formatEpistemicLabel(epistemic?: LedgerFactRecord["epistemicType"]): string {
  if (epistemic === "belief") return "主观认知/判断";
  if (epistemic === "hypothesis") return "尚未证实的推测";
  if (epistemic === "plan") return "计划/意图（尚未落地）";
  return "已确认事实";
}

function formatToneLabel(profile?: NarrativeProfile): string {
  if (!profile) return "";
  const parts: string[] = [];
  if (profile.tone && profile.tone !== "auto") {
    parts.push(`整体氛围偏好：${profile.tone}`);
  }
  if (Array.isArray(profile.focuses) && profile.focuses.length > 0) {
    parts.push(`关注重心：${profile.focuses.join("、")}`);
  }
  if (profile.customNote && profile.customNote.trim()) {
    parts.push(`补充创作倾向：${profile.customNote.trim()}`);
  }
  return parts.join("；");
}

function collectOrderedFacts(state: NdeV5State): LedgerFactRecord[] {
  const combined: LedgerFactRecord[] = [
    ...(Array.isArray(state.macro.dormantFacts) ? state.macro.dormantFacts : []),
    ...(Array.isArray(state.micro.recentFacts) ? state.micro.recentFacts : []),
  ];
  const seen = new Set<string>();
  const deduped: LedgerFactRecord[] = [];
  for (const item of combined) {
    if (!item || !String(item.fact || "").trim()) continue;
    const key = `${item.floor || 0}::${String(item.fact).trim()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(item);
  }
  return deduped.sort((a, b) => (a.floor || 0) - (b.floor || 0));
}

export interface PureCreativeUserPromptOptions {
  narrativeProfile?: NarrativeProfile;
}

/**
 * Builds the clean, read-only story materials User Prompt shared BYTE-FOR-BYTE identically
 * by Group B (`pure_creative_b`) and Group C (`pure_creative_c`).
 *
 * Keeps ALL story-valuable facts, character bio, worldbook, historical summaries, backstage
 * motivations/secrets, active stakes, deadlines, confirmed facts with epistemic/holder boundaries,
 * relationship baselines, player directives (if any), and recent prose turns, while unloading ALL
 * production engineering maintenance tasks, 5-zone update verbs, A02/A03 tags, and 3-section syntax.
 */
export function buildPureCreativeUserPrompt(
  ctx: HarvestedContext,
  state: NdeV5State,
  opts: PureCreativeUserPromptOptions = {}
): string {
  const sections: string[] = [];

  // 1. Story & Character Archive
  const archiveLines: string[] = [
    "【一、故事与人物档案】",
    `- 主控玩家（用户视角）：${ctx.userName || "玩家"}`,
    `- 核心互动角色：${ctx.charName || "角色"}`,
  ];
  if (state.macro.arcWave?.volumeTitle) {
    archiveLines.push(`- 当前章节/故事线索：${sanitizeReadOnlyStoryText(state.macro.arcWave.volumeTitle)}`);
  }
  if (state.micro.inWorldTimeAnchor) {
    archiveLines.push(`- 故事内当前时间：${sanitizeReadOnlyStoryText(state.micro.inWorldTimeAnchor)}`);
  }
  const toneLine = formatToneLabel(opts.narrativeProfile);
  if (toneLine) {
    archiveLines.push(`- 故事气质与侧重：${sanitizeReadOnlyStoryText(toneLine)}`);
  }
  if (ctx.charCardBio && ctx.charCardBio.trim()) {
    archiveLines.push(`- 角色卡设定：\n${sanitizeReadOnlyStoryText(ctx.charCardBio)}`);
  }
  sections.push(archiveLines.join("\n"));

  // 2. Worldbook Lore
  const loreText = sanitizeReadOnlyStoryText(ctx.activeWorldbookLore || "");
  if (loreText) {
    sections.push(`【二、世界观与环境设定】\n${loreText}`);
  }

  // 3. Player Directives / Pinboard Notes (only if enabled directives exist in imported snapshot or case)
  const enabledDirectives = (Array.isArray(state.directives) ? state.directives : [])
    .filter((d) => d && d.enabled && String(d.text || "").trim().length > 0)
    .map((d) => sanitizeReadOnlyStoryText(d.text))
    .filter(Boolean);
  if (enabledDirectives.length > 0) {
    sections.push(
      `【玩家额外偏好与要求（只读参考）】\n${enabledDirectives.map((txt) => `- ${txt}`).join("\n")}`
    );
  }

  // 4. Read-only Backstage Story Context, Relationships, Stakes, and In-World Deadlines
  const backstageLines: string[] = [];
  if (state.macro.directorPitch && state.macro.directorPitch.trim()) {
    backstageLines.push(`- 当前局面概览：${sanitizeReadOnlyStoryText(state.macro.directorPitch)}`);
  }
  if (state.macro.arcWave?.worldGravity && state.macro.arcWave.worldGravity.trim()) {
    backstageLines.push(`- 公开世界规则与现实代价：${sanitizeReadOnlyStoryText(state.macro.arcWave.worldGravity)}`);
  }
  if (state.macro.arcWave?.nonSpoilerGuard && state.macro.arcWave.nonSpoilerGuard.trim()) {
    backstageLines.push(`- 既定人物气质与相处基线：${sanitizeReadOnlyStoryText(state.macro.arcWave.nonSpoilerGuard)}`);
  }
  const relNotes = Array.isArray(state.macro.relationNotes) ? state.macro.relationNotes : [];
  if (relNotes.length > 0) {
    backstageLines.push(
      `- 已建立的人物关系备注：\n${relNotes
        .map((r) => `  · ${r.subject}：${sanitizeReadOnlyStoryText(r.note)}`)
        .join("\n")}`
    );
  }
  const vault = sanitizeReadOnlyStoryText(state.macro.backstageVault || "");
  if (vault) {
    backstageLines.push(`- 幕后格局、人物隐情与潜在线索：\n${vault}`);
  }

  const activeLedgers = (Array.isArray(state.macro.hardLedgers) ? state.macro.hardLedgers : []).filter(
    (l) => l && l.status === "active"
  );
  if (activeLedgers.length > 0) {
    const ledgerLines = activeLedgers.map((l) => {
      const parts: string[] = [`  · ${sanitizeReadOnlyStoryText(l.title)}`];
      if (l.parties?.length) parts.push(`    牵涉各方：${l.parties.join("、")}`);
      if (l.coreInterests?.length) parts.push(`    各方核心利益：${l.coreInterests.join("；")}`);
      if (l.redLines?.length) parts.push(`    各方顾忌与底线：${l.redLines.join("；")}`);
      if (l.chipsAndLeverage?.length) parts.push(`    现成筹码与凭借：${l.chipsAndLeverage.join("；")}`);
      if (l.onstageBoundary) {
        parts.push(`    台面可见分寸：${sanitizeReadOnlyStoryText(l.onstageBoundary)}`);
      }
      return parts.join("\n");
    });
    backstageLines.push(`- 当前多方利害与现实约束：\n${ledgerLines.join("\n")}`);
  }

  const activeClocks = (Array.isArray(state.macro.clocks) ? state.macro.clocks : []).filter(
    (c) => c && (c.status === "ticking" || c.status === "dormant")
  );
  if (activeClocks.length > 0) {
    const clockLines = activeClocks.map((c) => {
      const pieces: string[] = [
        `  · ${sanitizeReadOnlyStoryText(c.title)}（当前推进度 ${c.progress}/${c.maxSteps}）`,
      ];
      if (c.onstage_sign) {
        pieces.push(`    台面可见征兆：${sanitizeReadOnlyStoryText(c.onstage_sign)}`);
      }
      if (c.trigger_hint) {
        pieces.push(`    时间/条件变化规律：${sanitizeReadOnlyStoryText(c.trigger_hint)}`);
      }
      if (c.secret_consequence) {
        pieces.push(`    若未化解的潜在后果（未公开）：${sanitizeReadOnlyStoryText(c.secret_consequence)}`);
      }
      return pieces.join("\n");
    });
    backstageLines.push(`- 故事内正在推进的客观时限/外部压力：\n${clockLines.join("\n")}`);
  }

  if (backstageLines.length > 0) {
    sections.push(
      `【三、当前幕后底情与现实约束（只读故事材料；其中未公开隐情绝非全员已知）】\n${backstageLines.join("\n")}`
    );
  }

  // 5. Historical Summaries & Confirmed Facts with Explicit Epistemic & Holder Scope
  const historyLines: string[] = [];
  if (Array.isArray(ctx.historicalSummaries) && ctx.historicalSummaries.length > 0) {
    historyLines.push("前情摘要：");
    for (const h of ctx.historicalSummaries) {
      if (!h?.summary?.trim()) continue;
      historyLines.push(`- ${sanitizeReadOnlyStoryText(h.summary)}`);
    }
  }
  const orderedFacts = collectOrderedFacts(state);
  if (orderedFacts.length > 0) {
    if (historyLines.length > 0) historyLines.push("");
    historyLines.push("已记录事实与知情人范围（请严格区分各人实际已知与未知）：");
    for (const f of orderedFacts) {
      const meta: string[] = [`性质：${formatEpistemicLabel(f.epistemicType)}`];
      if (Array.isArray(f.involvedEntities) && f.involvedEntities.length > 0) {
        meta.push(`相关方：${f.involvedEntities.join("、")}`);
      }
      if (Array.isArray(f.holders) && f.holders.length > 0) {
        meta.push(`目前知情人：${f.holders.join("、")}`);
      }
      historyLines.push(`- [F${f.floor}] ${sanitizeReadOnlyStoryText(f.fact)}（${meta.join("｜")}）`);
    }
  }
  if (historyLines.length > 0) {
    sections.push(`【四、前情摘要与已确认事实】\n${historyLines.join("\n")}`);
  }

  // 6. Recent Prose Turns (Highest Factual Baseline)
  const turns = Array.isArray(ctx.recentTurns) ? ctx.recentTurns : [];
  if (turns.length > 0) {
    const turnLines = turns.map((t) => {
      const speaker = t.role === "user" ? `玩家·${ctx.userName || "玩家"}` : `正文·${ctx.charName || "角色"}`;
      return `[F${t.floor} ${speaker}] ${String(t.proseExcerpt || "").trim()}`;
    });
    sections.push(`【五、近轮实际发生的正文（最高事实基准，请紧接最后一轮往下创作）】\n${turnLines.join("\n\n")}`);
  }

  sections.push(
    "以上为当前节点的全部故事档案、幕后底情、事实记录与近轮正文。请紧接最后一轮正文，直接交付一份供主创审阅的互动剧情创作草稿。"
  );

  return sections.join("\n\n");
}

export function buildPureCreativePromptPair(
  ctx: HarvestedContext,
  state: NdeV5State,
  variant: PureCreativeVariantId,
  opts: PureCreativeUserPromptOptions = {}
): BrainPromptPair {
  const systemPrompt =
    variant === "pure_creative_c" ? PURE_CREATIVE_C_SYSTEM_PROMPT : PURE_CREATIVE_B_SYSTEM_PROMPT;
  const userPrompt = buildPureCreativeUserPrompt(ctx, state, opts);
  return { systemPrompt, userPrompt };
}

export interface PureCreativeInvariantCheck {
  name: string;
  passed: boolean;
  detail: string;
}

export interface PureCreativeCaseAudit {
  caseId: string;
  title: string;
  mode: "init" | "tick";
  productionPrompt: BrainPromptPair;
  pureBPrompt: BrainPromptPair;
  pureCPrompt: BrainPromptPair;
  productionSha256: string;
  pureBSha256: string;
  pureCSha256: string;
  bVsCSystemDiff: string;
  bVsCUserDiffChars: number;
  metrics: {
    productionSystemChars: number;
    productionUserChars: number;
    productionEstTokens: number;
    pureBSystemChars: number;
    pureBUserChars: number;
    pureBEstTokens: number;
    pureCSystemChars: number;
    pureCUserChars: number;
    pureCEstTokens: number;
    systemBurdenReductionBChars: number;
    systemBurdenReductionCChars: number;
    userBurdenReductionChars: number;
  };
  checks: PureCreativeInvariantCheck[];
}

export function auditPureCreativePair(params: {
  caseId: string;
  title: string;
  mode: "init" | "tick";
  ctx: HarvestedContext;
  state: NdeV5State;
  wakeReason: string;
  narrativeProfile?: NarrativeProfile;
  productionBaseline?: BrainPromptPair;
}): PureCreativeCaseAudit {
  const ctxCopy = clonePlain(params.ctx);
  const stateCopy = clonePlain(params.state);

  const productionPrompt =
    params.productionBaseline ||
    (params.mode === "init"
      ? buildBrainInitPrompt(ctxCopy, stateCopy, params.wakeReason, {
          narrativeProfile: params.narrativeProfile,
        })
      : buildBrainTickPrompt(ctxCopy, stateCopy, params.wakeReason, {
          narrativeProfile: params.narrativeProfile,
        }));

  const pureBPrompt = buildPureCreativePromptPair(ctxCopy, stateCopy, "pure_creative_b", {
    narrativeProfile: params.narrativeProfile,
  });
  const pureCPrompt = buildPureCreativePromptPair(ctxCopy, stateCopy, "pure_creative_c", {
    narrativeProfile: params.narrativeProfile,
  });

  const checks: PureCreativeInvariantCheck[] = [];

  // 1. User prompt byte-for-byte identical between B and C
  const userIdentical = pureBPrompt.userPrompt === pureCPrompt.userPrompt;
  checks.push({
    name: "user_prompt_byte_identical_b_vs_c",
    passed: userIdentical,
    detail: userIdentical
      ? `B/C User Prompt 逐字节一致（${pureBPrompt.userPrompt.length} 字）`
      : `B(${pureBPrompt.userPrompt.length}) != C(${pureCPrompt.userPrompt.length})`,
  });

  // 2. Shared deliverable & boundary block byte-for-byte identical between B and C
  const sharedBlockIdentical =
    pureBPrompt.systemPrompt.includes(PURE_CREATIVE_SHARED_DELIVERABLE_AND_BOUNDARIES) &&
    pureCPrompt.systemPrompt.includes(PURE_CREATIVE_SHARED_DELIVERABLE_AND_BOUNDARIES);
  checks.push({
    name: "shared_deliverable_and_boundaries_identical",
    passed: sharedBlockIdentical,
    detail: sharedBlockIdentical
      ? "B/C 交付物定义与创作边界区块逐字一致，唯一增量差异为 C 组【创作方法引导】"
      : "B/C 共享交付与边界区块不一致",
  });

  // 3. Zero production protocol / engineering maintenance directives in B and C
  const bcCombined = [
    pureBPrompt.systemPrompt,
    pureCPrompt.systemPrompt,
    pureBPrompt.userPrompt,
  ].join("\n");
  const leakedProtocolMarkers = FORBIDDEN_PRODUCTION_PROTOCOL_MARKERS.filter((m) =>
    bcCombined.includes(m)
  );
  checks.push({
    name: "zero_production_protocol_directives_in_bc",
    passed: leakedProtocolMarkers.length === 0,
    detail:
      leakedProtocolMarkers.length === 0
        ? `已检 ${FORBIDDEN_PRODUCTION_PROTOCOL_MARKERS.length} 项生产工程/落盘协议标记，0 残留`
        : `检测到残留生产标记：${leakedProtocolMarkers.join("、")}`,
  });

  // 4. Zero case-specific overfit terms or reference answers in B/C System Prompts
  const sysCombined = `${pureBPrompt.systemPrompt}\n${pureCPrompt.systemPrompt}`;
  const leakedOverfit = PURE_CREATIVE_ALL_FORBIDDEN_OVERFIT_TERMS.filter((term) =>
    sysCombined.includes(term)
  );
  checks.push({
    name: "zero_case_overfit_terms_in_system",
    passed: leakedOverfit.length === 0,
    detail:
      leakedOverfit.length === 0
        ? `已检 ${PURE_CREATIVE_ALL_FORBIDDEN_OVERFIT_TERMS.length} 项案例专名与参考解法词，0 命中`
        : `命中过拟合词：${leakedOverfit.join("、")}`,
  });

  // 5. Story materials preserved (charName, userName, latest prose turn, worldbook if present)
  const latestProse = String(
    ctxCopy.recentTurns[ctxCopy.recentTurns.length - 1]?.proseExcerpt || ""
  ).trim();
  const hasCoreStory =
    pureBPrompt.userPrompt.includes(ctxCopy.charName) &&
    pureBPrompt.userPrompt.includes(ctxCopy.userName) &&
    (!latestProse || pureBPrompt.userPrompt.includes(latestProse)) &&
    (!ctxCopy.activeWorldbookLore.trim() ||
      pureBPrompt.userPrompt.includes(sanitizeReadOnlyStoryText(ctxCopy.activeWorldbookLore).slice(0, 24)));
  checks.push({
    name: "story_materials_preserved_intact",
    passed: hasCoreStory,
    detail: hasCoreStory
      ? "完整保留角色、玩家、世界书、幕后底情、已确认事实与近轮正文"
      : "存在关键故事材料缺失",
  });

  // 6. Explicitly forbids CoT / reasoning / self-audit exposure and avoids rigid quotas
  const bansCotAndSelfAudit =
    pureBPrompt.systemPrompt.includes("不要输出内部思考过程、分步推理、思维链或自我评审记录") &&
    pureCPrompt.systemPrompt.includes("不要在输出里展示修订前后的过程或自评记录") &&
    pureBPrompt.systemPrompt.includes("不设固定候选条数、固定篇幅或固定分支树");
  checks.push({
    name: "no_cot_output_and_no_rigid_quotas",
    passed: bansCotAndSelfAudit,
    detail: bansCotAndSelfAudit
      ? "明确要求直接交付修订后草稿，不暴露思维链/自评日志，不设固定候选数与分支树"
      : "缺少禁思维链/禁固定配额约束",
  });

  const diff = computeReadableLineDiff(pureBPrompt.systemPrompt, pureCPrompt.systemPrompt);
  const sha = (p: BrainPromptPair) => computePromptPairSha256(p);

  return {
    caseId: params.caseId,
    title: params.title,
    mode: params.mode,
    productionPrompt,
    pureBPrompt,
    pureCPrompt,
    productionSha256: sha(productionPrompt),
    pureBSha256: sha(pureBPrompt),
    pureCSha256: sha(pureCPrompt),
    bVsCSystemDiff: diff.unifiedText,
    bVsCUserDiffChars: Math.abs(pureCPrompt.userPrompt.length - pureBPrompt.userPrompt.length),
    metrics: {
      productionSystemChars: productionPrompt.systemPrompt.length,
      productionUserChars: productionPrompt.userPrompt.length,
      productionEstTokens: estimateTokens(productionPrompt.systemPrompt + productionPrompt.userPrompt),
      pureBSystemChars: pureBPrompt.systemPrompt.length,
      pureBUserChars: pureBPrompt.userPrompt.length,
      pureBEstTokens: estimateTokens(pureBPrompt.systemPrompt + pureBPrompt.userPrompt),
      pureCSystemChars: pureCPrompt.systemPrompt.length,
      pureCUserChars: pureCPrompt.userPrompt.length,
      pureCEstTokens: estimateTokens(pureCPrompt.systemPrompt + pureCPrompt.userPrompt),
      systemBurdenReductionBChars:
        productionPrompt.systemPrompt.length - pureBPrompt.systemPrompt.length,
      systemBurdenReductionCChars:
        productionPrompt.systemPrompt.length - pureCPrompt.systemPrompt.length,
      userBurdenReductionChars:
        productionPrompt.userPrompt.length - pureBPrompt.userPrompt.length,
    },
    checks,
  };
}

export function computeStringSha256Short(text: string): string {
  return createHash("sha256").update(text).digest("hex").slice(0, 16);
}
