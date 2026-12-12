import { compileAdvisoryCompass } from "../../nde-v5/firewall";
import {
  buildBrainInitPrompt,
  buildBrainTickPrompt,
  buildSyncPrompt,
  buildWritersRoomPrompt,
} from "../../nde-v5/prompts";
import { createDefaultState } from "../../nde-v5/state";
import type { HarvestedContext, NdeV5State, TidalPhase } from "../../nde-v5/types";
import {
  buildExperimentalVNext4InitPrompt,
  buildExperimentalVNext4TickPrompt,
} from "./experimentalBrainPrompts";

export type PromptEntryId =
  | "brain_tick"
  | "brain_init"
  | "brain_replan"
  | "partner_sync"
  | "writers_room"
  | "d0_compass"
  | "exp_vnext4_tick"
  | "exp_vnext4_init"
  | "exp_vnext4_replan";

export type PromptEntryGroup = "production" | "experimental";

export type D0ScenarioId =
  | "normal_picks"
  | "with_trace"
  | "keep_blank"
  | "breathing_dip"
  | "explicit_note";

export interface PromptSectionBlock {
  id: string;
  heading: string;
  body: string;
  rawText: string;
  chars: number;
  lines: number;
  estTokens: number;
  kind: "intro" | "guideline" | "thinking" | "protocol" | "section";
}

export interface PromptTextMetrics {
  chars: number;
  lines: number;
  estTokens: number;
}

export interface PromptEntrySnapshot {
  id: PromptEntryId;
  group: PromptEntryGroup;
  experimentalNote?: string;
  stageLabel: string;
  title: string;
  shortTitle: string;
  sourceFile: string;
  functionName: string;
  roleBoundary: string;
  triggerSummary: string;
  systemPrompt: string;
  userPrompt: string;
  systemMetrics: PromptTextMetrics;
  userMetrics: PromptTextMetrics;
  systemSections: PromptSectionBlock[];
  userSections: PromptSectionBlock[];
}

export interface DiffLineItem {
  kind: "same" | "added" | "removed";
  text: string;
  leftLine: number | null;
  rightLine: number | null;
}

export interface SearchMatchSummary {
  entryId: PromptEntryId;
  systemHits: number;
  userHits: number;
  totalHits: number;
}

export function computePromptMetrics(text: string): PromptTextMetrics {
  const clean = String(text || "");
  if (!clean) {
    return { chars: 0, lines: 0, estTokens: 0 };
  }
  const chars = clean.length;
  const lines = clean.split("\n").length;
  const estTokens = Math.max(1, Math.round(chars / 1.45));
  return { chars, lines, estTokens };
}

function classifySectionKind(heading: string, index: number): PromptSectionBlock["kind"] {
  if (index === 0 && !heading) return "intro";
  if (/准星|准则|铁律|立场|使用原则/.test(heading)) return "guideline";
  if (/手记|推演/.test(heading)) return "thinking";
  if (/落盘|协议|导演便签|后台底牌|当期台前|JSON/.test(heading)) return "protocol";
  return "section";
}

/**
 * Splits a Chinese/XML prompt into readable structural sections while preserving
 * 100% of the exact original characters (joining rawText with "\n" reconstructs the source).
 */
export function parsePromptSections(text: string): PromptSectionBlock[] {
  const src = String(text || "");
  if (!src.trim()) return [];
  const rawLines = src.split("\n");
  const groups: Array<{ heading: string; lines: string[] }> = [];

  const extractHeading = (line: string): { heading: string; rest: string } | null => {
    const trimmed = line.trim();
    if (!trimmed) return null;
    if (/^===【[^】]+】===$/.test(trimmed)) {
      return { heading: trimmed, rest: "" };
    }
    const bracketMatch = trimmed.match(/^(【[^】]{2,36}】)\s*(.*)$/);
    if (bracketMatch && !/^\d+\./.test(trimmed)) {
      return { heading: bracketMatch[1], rest: bracketMatch[2] || "" };
    }
    const emojiMatch = trimmed.match(/^((?:🧭|🌊|⚖️?|💡|🍃)【[^】]{2,36}】)\s*(.*)$/);
    if (emojiMatch) {
      return { heading: emojiMatch[1], rest: emojiMatch[2] || "" };
    }
    if (/^台前铁律[：:]/.test(trimmed)) {
      return { heading: "台前铁律", rest: trimmed.replace(/^台前铁律[：:]\s*/, "") };
    }
    if (/^仅输出严格合法 JSON/.test(trimmed)) {
      return { heading: "JSON 输出格式", rest: trimmed };
    }
    return null;
  };

  let current: { heading: string; rawLines: string[]; bodyLines: string[] } = {
    heading: "",
    rawLines: [],
    bodyLines: [],
  };
  for (let i = 0; i < rawLines.length; i++) {
    const line = rawLines[i];
    const matched = extractHeading(line);
    if (matched) {
      if (current.heading || current.rawLines.some((l) => l.trim().length > 0)) {
        groups.push({ heading: current.heading, lines: current.rawLines });
      }
      current = {
        heading: matched.heading,
        rawLines: [line],
        bodyLines: matched.rest ? [matched.rest] : [],
      };
    } else {
      current.rawLines.push(line);
      current.bodyLines.push(line);
    }
  }
  if (current.heading || current.rawLines.some((l) => l.trim().length > 0)) {
    groups.push({ heading: current.heading, lines: current.rawLines });
  }

  return groups.map((g, idx) => {
    const rawText = g.lines.join("\n").replace(/^\n+|\n+$/g, "");
    const firstMatched = g.lines.length > 0 ? extractHeading(g.lines[0]) : null;
    const bodyLines = firstMatched
      ? [
          ...(firstMatched.rest ? [firstMatched.rest] : []),
          ...g.lines.slice(1),
        ]
      : g.lines;
    const body = bodyLines.join("\n").replace(/^\n+|\n+$/g, "");
    const metrics = computePromptMetrics(rawText);
    return {
      id: `sec_${idx}`,
      heading: g.heading || (idx === 0 ? "开篇定调" : `段落 ${idx + 1}`),
      body,
      rawText,
      chars: metrics.chars,
      lines: metrics.lines,
      estTokens: metrics.estTokens,
      kind: classifySectionKind(g.heading, idx),
    };
  });
}

function buildSampleHarvestContext(): HarvestedContext {
  return {
    chatId: "preview_demo_chat",
    charName: "沈清秋",
    charHash: "preview_char_hash",
    userName: "陆尘",
    chatBindingKey: "preview_char_hash::preview_demo_chat",
    totalFloors: 7,
    lastIsUser: false,
    assistantTurnCount: 4,
    isBlankOrMinimalCard: false,
    charCardBio:
      "【角色卡设定】沈清秋，青霜茶庄掌柜，表面温润守礼、心思极细，私下掌管江南盐茶暗账，对来历不明的年轻伙计既留几分照拂又处处提防。",
    activeWorldbookLore:
      "【青霜茶庄】江南老字号茶行，后院枯井与账房暗格藏有十年前改换盐引的旧物。\n【松烟墨】唯有官府盐政司与少数老账房才用的特制墨料，沾水不化。",
    activeWorldbookKeys: ["青霜茶庄", "松烟墨"],
    worldbookCatalogText:
      "- 盐政司旧案（触发词：盐引、旧案、十年前）：十年前江南盐茶翻案后留下的残缺卷宗\n- 码头帮派（触发词：漕帮、码头、水路）：掌控运河水路的半官半商帮会",
    worldbookCatalogCount: 2,
    rawWorldbookEntries: [
      {
        name: "青霜茶庄",
        content: "江南老字号茶行，后院枯井与账房暗格藏有十年前改换盐引的旧物。",
        constant: true,
        keys: ["青霜茶庄"],
      },
      {
        name: "盐政司旧案",
        content: "十年前江南盐茶翻案后留下的残缺卷宗，涉及多方世家私利。",
        keys: ["盐引", "旧案", "十年前"],
      },
    ],
    controllerActiveTitles: [],
    mvuSnapshot: '{"时间":"暮春雨夜·亥时","地点":"青霜茶庄正厅","关系水位":"表面主客·暗中试探"}',
    mvuSourceFloor: 6,
    recentTurns: [
      {
        floor: 4,
        role: "assistant",
        proseExcerpt:
          "檐外雨点打在青瓦上沙沙作响，正厅里只点着一盏油灯。沈清秋翻过一页茶庄旧账，神色平淡地将炭盆往你脚边拨了半分，似是无意间提了一句近来江南盐茶水路不太平。",
        summary: "雨夜茶庄初对账，沈清秋隐约提起江南水路风声",
        rawLength: 76,
        swipeId: 0,
      },
      {
        floor: 5,
        role: "user",
        proseExcerpt: "我替掌柜续上热茶，顺口问起昨夜后院库房为何亮着灯。",
        summary: "陆尘借续茶试探昨夜库房动静",
        rawLength: 26,
        swipeId: 0,
      },
      {
        floor: 6,
        role: "assistant",
        proseExcerpt:
          "沈清秋接过茶盏，指腹在青瓷杯沿轻轻一顿，目光极淡地掠过你沾着些许灰尘的袖口，却只微笑着把账本往你手边推了半寸：“库房潮气重，夜里请伙计去翻炭火罢了。倒是陆小哥这几日账目理得利落，今晚雨大，不如多坐半刻把城南那页核完？”",
        summary: "沈清秋以翻炭火搪塞库房之事，顺势留陆尘夜里对账试探",
        rawLength: 108,
        swipeId: 0,
      },
    ],
    historicalSummaries: [
      { floor: 2, summary: "陆尘以流落账房先生身份入青霜茶庄试用，初见沈清秋。" },
      { floor: 4, summary: "雨夜发现库房锁芯有新撬痕，陆尘暂未声张。" },
    ],
    latestAssistantTurn: {
      floor: 6,
      role: "assistant",
      proseExcerpt:
        "沈清秋接过茶盏，指腹在青瓷杯沿轻轻一顿，目光极淡地掠过你沾着些许灰尘的袖口，却只微笑着把账本往你手边推了半寸：“库房潮气重，夜里请伙计去翻炭火罢了。倒是陆小哥这几日账目理得利落，今晚雨大，不如多坐半刻把城南那页核完？”",
      summary: "沈清秋以翻炭火搪塞库房之事，顺势留陆尘夜里对账试探",
      rawLength: 108,
      swipeId: 0,
    },
    latestUserText: "我替掌柜续上热茶，顺口问起昨夜后院库房为何亮着灯。",
    recentScanText: "青霜茶庄 库房 账本 松烟墨 沈清秋",
    lastFloor: 6,
    isBypassMode: false,
    hasExplicitDirectorNote: false,
  };
}

function buildSampleState(opts?: {
  tidalPhase?: TidalPhase;
  replan?: boolean;
  d0Scenario?: D0ScenarioId;
}): NdeV5State {
  const state = createDefaultState("preview_demo_chat");
  state.enabled = true;
  state.macro.initialized = true;
  state.macro.initializedAtFloor = 1;
  state.macro.lastBrainFloor = 4;
  state.macro.volumeStartFloor = 1;
  state.macro.arcWave = {
    volumeNumber: 1,
    volumeTitle: "雨夜茶庄",
    tidalPhase: opts?.tidalPhase ?? "rising",
    dramaticQuestion: "雨夜对账的试探下，主客双方谁会先亮出库房与旧账的底牌？",
    readinessNotes: "双方保持体面试探，尚在交锋发酵期。",
    nextHorizonHint: "城南旧账的松烟墨迹与盐引残角将把焦点引向十年前旧案。",
    nonSpoilerGuard:
      "沈清秋表面维持东家与账房的温润体面，暗中对陆尘袖口灰尘起了疑心但尚未点破；唯有不急于辩解、守住对账分寸，才可能试出她松口透露库房线索的半寸余地。",
  };
  state.macro.directorPitch =
    "雨夜炭火微弱，表面对账品茶，暗地里互相摸底昨夜库房动静。";
  state.macro.onstageDirection =
    "春雨敲窗，茶庄正厅灯影温黄，主客借对账试探彼此深浅，暂未撕破体面。";
  state.macro.backstageVault = [
    "①【远景主轴与长期关系弧线】：借青霜茶庄旧账引出十年前盐引翻案；沈清秋与陆尘从互相提防的主客，逐步在共担风险中建立同盟信任。",
    "②【未爆因果暗账与关键信物】：陆尘袖口沾有库房旧灰（沈清秋已留意但未点破）；后院枯井下封存着盐政司旧印泥匣。",
    "③【当期聚焦的 1~2 条长线焦点与下一拍后手】：先借城南旧账的松烟墨迹试探陆尘来历，再视其应对决定是否引出码头漕帮线索。",
  ].join("\n");
  state.macro.coldMilestones = [
    {
      id: "m1",
      volume: 1,
      floor: 4,
      inscription: "陆尘夜探后院发现库房锁芯新痕，未惊动茶庄众人。",
    },
  ];
  state.macro.sparks = [
    {
      id: "SP_4_1",
      sourceType: "thread",
      sourceId: "雨夜对账",
      urgency: "ready",
      onstage_spark:
        "城南旧账的折角页隐约沾着一点未干透的松烟墨印，沈清秋推账本时手指刻意停在那一页边缘。",
      trigger_hint: "陆尘低头翻开城南账页或顺话接下对账差事时",
      characterStance:
        "沈清秋语气温和如常，绝不主动问罪，只借核对数字观察陆尘是否认得松烟墨的来历。",
      status: "available",
      shownCount: 2,
      createdFloor: 4,
    },
    {
      id: "SP_4_2",
      sourceType: "thread",
      sourceId: "雨夜对账",
      urgency: "brewing",
      onstage_spark:
        "檐下雨势转急，前堂小伙计隔着布帘轻声询问是否要替东家撤换凉透的炭盆，迟疑了半步未敢直接入内。",
      trigger_hint: "正厅对谈出现短暂沉默或换气空档时",
      characterStance:
        "沈清秋微微抬手示意小伙计退下，宁可忍着寒意也不愿第三人打断眼下试探。",
      status: "available",
      shownCount: 0,
      createdFloor: 4,
    },
    {
      id: "TR_4_1",
      sourceType: "trace",
      sourceId: "盐政司旧案",
      urgency: "casual",
      onstage_spark:
        "柜角茶罐底压着半张发黄的旧盐引残角，朱砂印泥已褪成暗褐色，边缘被仔细裁齐过。",
      trigger_hint: "陆尘起身添水或目光掠过账房柜角时自然瞥见",
      characterStance: "",
      status: "available",
      shownCount: 0,
      createdFloor: 4,
    },
  ];
  state.directives = [
    {
      id: "d1",
      text: "保持慢热克制的古风分寸，不要突然狗血摊牌",
      enabled: true,
      createdAt: 1,
    },
  ];
  state.micro.turnsSinceBrain = 2;
  state.micro.lastSyncedFloor = 6;
  state.micro.partnerFieldNote = "双方正借对账来回试探，尚未挑明库房之事";
  state.micro.partnerFieldNoteFloor = 6;
  state.micro.recentFacts = [
    { floor: 5, fact: "陆尘借续茶试探昨夜库房灯亮。" },
    { floor: 6, fact: "沈清秋以翻炭火轻描淡写搪塞，留陆尘夜里核对城南账页。" },
  ];
  state.micro.improvSeeds = [
    {
      floor: 6,
      detail: "沈清秋注意到了陆尘袖口沾着的库房旧灰，但没有当场点破。",
      digested: false,
    },
  ];
  state.micro.tensionHistory = [
    { floor: 4, level: "calm" },
    { floor: 5, level: "friction" },
    { floor: 6, level: "friction" },
  ];

  if (opts?.replan) {
    state.macro.pendingRejectedReplan = true;
    state.macro.rejectedDrafts = [
      {
        floor: 6,
        summary: "雨夜茶庄 · 安排外部打手突然砸门搜查库房",
        reason: "太突兀了，不想靠外部打手破门推进，我想保留室内慢火试探的质感",
        timestamp: 1,
      },
    ];
  }

  const d0Scenario = opts?.d0Scenario ?? "normal_picks";
  if (d0Scenario === "normal_picks") {
    state.micro.nextD0Action = "pick";
    state.micro.nextD0PickIds = ["SP_4_1", "SP_4_2"];
  } else if (d0Scenario === "with_trace") {
    state.micro.nextD0Action = "pick";
    state.micro.nextD0PickIds = ["SP_4_1", "TR_4_1"];
  } else if (d0Scenario === "keep_blank") {
    state.micro.nextD0Action = "keep_blank";
    state.micro.nextD0PickIds = [];
  } else if (d0Scenario === "breathing_dip") {
    state.micro.nextD0Action = "pick";
    state.micro.nextD0PickIds = ["SP_4_1"];
    state.micro.tensionHistory = [
      { floor: 4, level: "friction" },
      { floor: 5, level: "peak" },
      { floor: 6, level: "friction" },
    ];
  } else if (d0Scenario === "explicit_note") {
    state.micro.nextD0Action = "pick";
    state.micro.nextD0PickIds = ["SP_4_1"];
  }

  return state;
}

export function buildD0PreviewText(scenario: D0ScenarioId): string {
  const state = buildSampleState({ d0Scenario: scenario });
  const compiled = compileAdvisoryCompass(state, {
    hasExplicitDirectorNote: scenario === "explicit_note",
  });
  return compiled.d0Text;
}

/**
 * Generates live snapshots of all 6 production NDE V5.2.2 prompts directly from
 * `nde-v5/prompts.ts` & `nde-v5/firewall.ts`, plus preview-only experimental Brain drafts
 * isolated in `src/utils/experimentalBrainPrompts.ts` (never bundled into `NDE-V5.2.2.json`).
 */
export function buildLivePromptCatalog(d0Scenario: D0ScenarioId = "normal_picks"): PromptEntrySnapshot[] {
  const ctx = buildSampleHarvestContext();
  const baseState = buildSampleState();
  const replanState = buildSampleState({ replan: true });

  const expVault = [
    "①【叙事基因与动态契约】：慢热克制的江南古风悬疑商战与情感拉扯；不靠生硬误会与突然摊牌强推冲突。",
    "②【远景主轴与跨卷脉络】：借青霜茶庄旧账引出十年前盐引翻案；沈清秋与陆尘从互相提防的主客，逐步在共担风险中建立同盟信任。",
    "③【当前中观一幕】：雨夜对账的双向摸底与试探；当一方拿住库房旧灰或松烟墨账页实证、迫使表面体面松动时自然收束结算。",
    "④【各方力场、热账与演化条件】：沈清秋已留意陆尘袖口旧灰但暂按兵不动，意在借城南账页反向试探；城南盐商欠茶庄旧账且正暗中打听库房印泥匣下落。",
    "⑤【休眠闲笔仓】：\n- 柜角茶罐底压着的半张发黄盐引残角（尚未被陆尘察觉）\n- 后院枯井下封存的旧印泥匣",
  ].join("\n");
  const expBaseState = structuredClone(baseState);
  expBaseState.macro.backstageVault = expVault;
  const expReplanState = structuredClone(replanState);
  expReplanState.macro.backstageVault = expVault;

  const brainInit = buildBrainInitPrompt(ctx, baseState, "开局首次宏观建盘");
  const brainTick = buildBrainTickPrompt(ctx, baseState, "周期刷新与顺势续脉");
  const brainReplan = buildBrainTickPrompt(
    ctx,
    replanState,
    "玩家打回旧方案并要求重编"
  );
  const partnerSync = buildSyncPrompt(ctx, baseState);
  const writersRoom = buildWritersRoomPrompt(
    ctx,
    baseState,
    "沈清秋现在试探得有点温和，怎么在不破坏分寸的前提下加一点压迫感？"
  );
  const d0Text = buildD0PreviewText(d0Scenario);
  const d0UserContext = [
    "【说明】@D0 并非独立模型调用的 User Prompt，而是由 `compileAdvisoryCompass` 确定性编译后，注入给酒馆正文主模型（默认深度 @D0、Role=system）的零剧透灵感罗盘。",
    "",
    "【物理防剧透边界】",
    "- 物理上永不读取 `backstageVault`（后台底牌）、`latestBrainNotes`（编剧手记）、`secret_truth`。",
    "- 自动过滤所有“严禁剧透/不要提前透露”类反向白熊禁令句。",
    "- 受 Sync 场记的 `next_stage_mode`（`play_picks` / `climax_blank`）与 `scene_shifted` 开关控制。",
  ].join("\n");

  const expVNext4Tick = buildExperimentalVNext4TickPrompt(ctx, expBaseState, "周期刷新与顺势续脉");
  const expVNext4Init = buildExperimentalVNext4InitPrompt(ctx, expBaseState, "开局首次宏观建盘");
  const expVNext4Replan = buildExperimentalVNext4TickPrompt(
    ctx,
    expReplanState,
    "玩家打回旧方案并要求重编"
  );

  const makeEntry = (
    meta: Omit<
      PromptEntrySnapshot,
      "systemMetrics" | "userMetrics" | "systemSections" | "userSections"
    >
  ): PromptEntrySnapshot => ({
    ...meta,
    systemMetrics: computePromptMetrics(meta.systemPrompt),
    userMetrics: computePromptMetrics(meta.userPrompt),
    systemSections: parsePromptSections(meta.systemPrompt),
    userSections: parsePromptSections(meta.userPrompt),
  });

  return [
    makeEntry({
      id: "brain_tick",
      group: "production",
      stageLabel: "线上 V5.2.2 · 核心主循环",
      title: "总编剧 · 周期续脉与动态重编",
      shortTitle: "总编剧 · 周期续脉",
      sourceFile: "nde-v5/prompts.ts",
      functionName: "buildBrainTickPrompt()",
      roleBoundary: "宏观蓄势 · 滚动更新三层底牌与台前候选切口盒（不代笔正文）",
      triggerSummary: "每 N 轮自动唤醒 / 场记触发 replan_now / 玩家手动唤醒",
      systemPrompt: brainTick.systemPrompt,
      userPrompt: brainTick.userPrompt,
    }),
    makeEntry({
      id: "brain_init",
      group: "production",
      stageLabel: "线上 V5.2.2 · 开卷",
      title: "总编剧 · 开卷解码与初次建盘",
      shortTitle: "总编剧 · 开卷解码",
      sourceFile: "nde-v5/prompts.ts",
      functionName: "buildBrainInitPrompt()",
      roleBoundary: "消化角色卡与世界书、建立首卷三层底牌与首批候选切口（不落永久锚点）",
      triggerSummary: "新聊天首次开卷初始化时触发一次",
      systemPrompt: brainInit.systemPrompt,
      userPrompt: brainInit.userPrompt,
    }),
    makeEntry({
      id: "brain_replan",
      group: "production",
      stageLabel: "线上 V5.2.2 · 纠偏",
      title: "总编剧 · 打回重编模式",
      shortTitle: "总编剧 · 打回重编",
      sourceFile: "nde-v5/prompts.ts",
      functionName: "buildBrainTickPrompt(replan)",
      roleBoundary: "剥离被否决旧草案、注入废案禁区，保留更早期长期底牌并切换跳出废案手记",
      triggerSummary: "玩家在导演台点击「打回重编」时触发",
      systemPrompt: brainReplan.systemPrompt,
      userPrompt: brainReplan.userPrompt,
    }),
    makeEntry({
      id: "partner_sync",
      group: "production",
      stageLabel: "线上 V5.2.2 · 每轮路由",
      title: "副导演兼场记 · 每轮核销与路由",
      shortTitle: "场记 · 每轮核销",
      sourceFile: "nde-v5/prompts.ts",
      functionName: "buildSyncPrompt()",
      roleBoundary: "零后台剧透 · 核销卡片、判断下轮递牌/高潮让戏/换盒、记录客观事实",
      triggerSummary: "每轮正文生成结束后由小模型执行，输出 9 字段 JSON",
      systemPrompt: partnerSync.systemPrompt,
      userPrompt: partnerSync.userPrompt,
    }),
    makeEntry({
      id: "writers_room",
      group: "production",
      stageLabel: "线上 V5.2.2 · 玩家共创",
      title: "编剧圆桌 · 同行对谈",
      shortTitle: "编剧圆桌 · 对谈",
      sourceFile: "nde-v5/prompts.ts",
      functionName: "buildWritersRoomPrompt()",
      roleBoundary: "与玩家直聊剧作构思，坦诚点明戏剧代价，给出可一键采纳的钉板提案",
      triggerSummary: "玩家在「编剧圆桌」标签页主动发消息时触发",
      systemPrompt: writersRoom.systemPrompt,
      userPrompt: writersRoom.userPrompt,
    }),
    makeEntry({
      id: "d0_compass",
      group: "production",
      stageLabel: "线上 V5.2.2 · 零剧透注入",
      title: "台前灵感罗盘 · @D0 注入文本",
      shortTitle: "台前 · @D0 注入",
      sourceFile: "nde-v5/firewall.ts",
      functionName: "compileAdvisoryCompass()",
      roleBoundary: "物理剥离底牌与反向禁令，向酒馆正文主模型投放低重力当轮风向",
      triggerSummary: "每次状态更新后实时编译并同步至酒馆 @D0 注入槽",
      systemPrompt: d0Text,
      userPrompt: d0UserContext,
    }),
    makeEntry({
      id: "exp_vnext4_tick",
      group: "experimental",
      experimentalNote: "仅预览实验草案 · 未写入 NDE-V5.2.2.json 成品（用于讨论总编剧拆 1 份 / 3 份 / 4 份架构）",
      stageLabel: "实验草案 · 单母体双开关",
      title: "实验草案 vNext.4 · 常规续脉",
      shortTitle: "草案 vNext.4 · 续脉",
      sourceFile: "src/utils/experimentalBrainPrompts.ts",
      functionName: "vNext4(hasPrior=true, isRejected=false)",
      roleBoundary: "1 套单母体 + 2 正交开关实验草案：两小拍推演、五区底牌含休眠闲笔仓、台前收口锚点",
      triggerSummary: "仅在 Prompt 预览工坊对比阅读，不影响线上 5.2.2 脚本运行",
      systemPrompt: expVNext4Tick.systemPrompt,
      userPrompt: expVNext4Tick.userPrompt,
    }),
    makeEntry({
      id: "exp_vnext4_init",
      group: "experimental",
      experimentalNote: "仅预览实验草案 · 未写入 NDE-V5.2.2.json 成品（用于讨论总编剧拆 1 份 / 3 份 / 4 份架构）",
      stageLabel: "实验草案 · 单母体双开关",
      title: "实验草案 vNext.4 · 开卷建盘",
      shortTitle: "草案 vNext.4 · 开卷",
      sourceFile: "src/utils/experimentalBrainPrompts.ts",
      functionName: "vNext4(hasPrior=false, isRejected=false)",
      roleBoundary: "开卷分支实验草案：校准叙事基因与初始错位、剥离所有中盘旧账措辞与永久锚点",
      triggerSummary: "仅在 Prompt 预览工坊对比阅读，不影响线上 5.2.2 脚本运行",
      systemPrompt: expVNext4Init.systemPrompt,
      userPrompt: expVNext4Init.userPrompt,
    }),
    makeEntry({
      id: "exp_vnext4_replan",
      group: "experimental",
      experimentalNote: "仅预览实验草案 · 未写入 NDE-V5.2.2.json 成品（用于讨论总编剧拆 1 份 / 3 份 / 4 份架构）",
      stageLabel: "实验草案 · 单母体双开关",
      title: "实验草案 vNext.4 · 打回重编",
      shortTitle: "草案 vNext.4 · 打回",
      sourceFile: "src/utils/experimentalBrainPrompts.ts",
      functionName: "vNext4(hasPrior=true, isRejected=true)",
      roleBoundary: "打回开关实验草案：开篇独立替换为彻底改道重编，同时继承更早期有效热账与休眠闲笔",
      triggerSummary: "仅在 Prompt 预览工坊对比阅读，不影响线上 5.2.2 脚本运行",
      systemPrompt: expVNext4Replan.systemPrompt,
      userPrompt: expVNext4Replan.userPrompt,
    }),
  ];
}

export function countOccurrences(haystack: string, needle: string): number {
  const q = needle.trim().toLowerCase();
  if (!q) return 0;
  const src = String(haystack || "").toLowerCase();
  let count = 0;
  let pos = 0;
  while ((pos = src.indexOf(q, pos)) !== -1) {
    count += 1;
    pos += q.length;
  }
  return count;
}

export function searchAcrossPrompts(
  entries: PromptEntrySnapshot[],
  query: string
): SearchMatchSummary[] {
  const q = query.trim();
  if (!q) return [];
  return entries.map((e) => {
    const systemHits = countOccurrences(e.systemPrompt, q);
    const userHits = countOccurrences(e.userPrompt, q);
    return {
      entryId: e.id,
      systemHits,
      userHits,
      totalHits: systemHits + userHits,
    };
  });
}

/**
 * Simple deterministic LCS line diff between two prompts (e.g. Brain Init vs Brain Tick)
 * so the user can inspect exact differences without manually squinting across paragraphs.
 */
export function computeLineDiff(leftText: string, rightText: string): DiffLineItem[] {
  const a = String(leftText || "").split("\n");
  const b = String(rightText || "").split("\n");
  const m = a.length;
  const n = b.length;

  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      if (a[i] === b[j]) {
        dp[i][j] = dp[i + 1][j + 1] + 1;
      } else {
        dp[i][j] = dp[i + 1][j] >= dp[i][j + 1] ? dp[i + 1][j] : dp[i][j + 1];
      }
    }
  }

  const out: DiffLineItem[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      out.push({ kind: "same", text: a[i], leftLine: i + 1, rightLine: j + 1 });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      out.push({ kind: "removed", text: a[i], leftLine: i + 1, rightLine: null });
      i++;
    } else {
      out.push({ kind: "added", text: b[j], leftLine: null, rightLine: j + 1 });
      j++;
    }
  }
  while (i < m) {
    out.push({ kind: "removed", text: a[i], leftLine: i + 1, rightLine: null });
    i++;
  }
  while (j < n) {
    out.push({ kind: "added", text: b[j], leftLine: null, rightLine: j + 1 });
    j++;
  }
  return out;
}
