import { compileAdvisoryCompass } from "../../nde-v5/firewall";
import {
  buildBrainInitPrompt,
  buildBrainTickPrompt,
  buildSyncPrompt,
  buildWritersRoomPrompt,
} from "../../nde-v5/prompts";
import { computeDirectivesSig, createDefaultState } from "../../nde-v5/state";
import type { HarvestedContext, NdeV5State, TidalPhase } from "../../nde-v5/types";
import {
  buildExperimentalVNext4InitPrompt,
  buildExperimentalVNext4TickPrompt,
} from "./experimentalBrainPrompts";

export type PromptEntryId =
  | "brain_tick"
  | "brain_init"
  | "brain_init_replan"
  | "brain_replan"
  | "partner_sync"
  | "writers_room"
  | "d0_compass"
  | "exp_vnext4_tick"
  | "exp_vnext4_init"
  | "exp_vnext4_init_replan"
  | "exp_vnext4_replan";

export type PromptEntryGroup = "production" | "experimental";

export type D0ScenarioId =
  | "normal_picks"
  | "with_trace"
  | "decelerate"
  | "keep_blank"
  | "breathing_dip"
  | "explicit_note"
  | "directed_beat"
  | "a02_boundary";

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
    const emojiMatch = trimmed.match(/^((?:🧭|🌊|⚖️?|💡|🍃|🎬|⚔️?)【[^】]{2,36}】)\s*(.*)$/);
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
  state.macro.appliedDirectivesSig = computeDirectivesSig(state.directives);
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
  } else if (d0Scenario === "decelerate") {
    state.micro.nextD0Action = "decelerate";
    state.micro.nextD0PickIds = [];
    state.micro.nextDecelerateLens = "air_aftermath";
    state.micro.nextNonEventAnchor = "炭盆里半截松枝发出轻响，茶水刚好落回微温";
    state.micro.nextDecelerateReason = "连场试探刚过，给室内空气与双方反应留一拍回甘";
  } else if (d0Scenario === "keep_blank") {
    state.micro.nextD0Action = "keep_blank";
    state.micro.nextD0PickIds = [];
  } else if (d0Scenario === "breathing_dip") {
    state.micro.nextD0Action = "pick";
    state.micro.nextD0PickIds = ["SP_4_1"];
    state.micro.tensionHistory = [
      { floor: 4, level: "friction", mood: "conflict" },
      { floor: 5, level: "peak", mood: "conflict" },
      { floor: 6, level: "friction", mood: "conflict" },
    ];
  } else if (d0Scenario === "explicit_note") {
    state.micro.nextD0Action = "pick";
    state.micro.nextD0PickIds = ["SP_4_1"];
  } else if (d0Scenario === "directed_beat") {
    state.micro.nextD0Action = "auto";
    state.micro.nextD0PickIds = [];
    state.macro.funnel = {
      mode: "directed",
      candidate: null,
      converged: null,
      recentClosedFocuses: [],
      directed: {
        id: "DIR_DEMO_1",
        title: "夜审旧账",
        status: "active",
        currentBeatIndex: 0,
        deferCount: 0,
        createdFloor: 6,
        activatedFloor: 6,
        lastUpdatedFloor: 6,
        beats: [
          {
            id: "BEAT_1",
            index: 0,
            goal: "借城南旧账的松烟墨迹试探沈清秋反应，迫使她正面回应库房旧灰",
            onstageCue: "可借递茶或翻页的自然停顿引出墨迹细节",
            status: "active",
          },
          {
            id: "BEAT_2",
            index: 1,
            goal: "趁雨夜独处敲定双方暂时的合作边界与交换条件",
            onstageCue: "借烛火渐暗的自然空档谈清彼此底线",
            status: "pending",
          },
        ],
      },
    };
  } else if (d0Scenario === "a02_boundary") {
    state.micro.nextD0Action = "pick";
    state.micro.nextD0PickIds = ["SP_4_1"];
    state.macro.hardLedgers = [
      {
        id: "HL_DEMO_1",
        title: "茶庄暗账交锋",
        status: "active",
        parties: ["沈清秋", "陆尘"],
        coreInterests: ["保住茶庄暗账秘密", "查明十年前盐引旧案"],
        redLines: ["未见十年前盐引实证前绝不承认私账来源", "陆尘不暴露官府背景"],
        chipsAndLeverage: ["陆尘袖口库房旧灰", "账本松烟墨印"],
        exchangeTerms: ["以城南坏账核销换取枯井印泥匣口风"],
        invalidationTriggers: ["任一方亮出盐政司实证或外人闯入打破私谈"],
        onstageBoundary:
          "沈清秋表面笑意温和，但在没有看到实证前寸步不让，面对直接逼问只会四两拨千斤转移话头。",
        createdFloor: 4,
        lastUpdatedFloor: 6,
        staleBoxes: 0,
      },
    ];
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
 * Generates live snapshots of all 7 production NDE V5.3.2 prompts directly from
 * `nde-v5/prompts.ts` & `nde-v5/firewall.ts`, plus preview-only experimental Brain drafts
 * isolated in `src/utils/experimentalBrainPrompts.ts` (never bundled into `NDE-V5.3.2.json`).
 */
export function buildLivePromptCatalog(d0Scenario: D0ScenarioId = "normal_picks"): PromptEntrySnapshot[] {
  const ctx = buildSampleHarvestContext();
  const baseState = buildSampleState();
  const replanState = buildSampleState({ replan: true });

  const expVault = [
    "①【题材底色与红线】：慢热克制的江南古风悬疑商战与情感拉扯（内轨试探 5 / 外轨商战旧案 5）；不靠生硬误会与突然摊牌强推冲突。",
    "②【远景主轴与长期关系】：借青霜茶庄旧账引出十年前盐引翻案；沈清秋与陆尘从互相提防的主客，逐步在共担风险中建立同盟信任。",
    "③【当前中观一幕】：雨夜对账的双向摸底与试探；当一方拿住库房旧灰或松烟墨账页实证、迫使表面体面松动时自然收束结算。",
    "④【各方力场、热账与演化条件】：[酝酿中] 沈清秋已留意陆尘袖口旧灰但暂按兵不动，意在借城南账页反向试探；[火候已齐待推进] 城南盐商欠茶庄旧账且正暗中打听库房印泥匣下落。",
    "⑤【休眠闲笔仓】：\n- 柜角盐引残角：压在账房柜角茶罐底的半张发黄盐引，朱砂印褪成暗褐（F4 埋下，陆尘尚未察觉）\n- 后院枯井印泥匣：十年前盐政司翻案遗留物，封存在青霜茶庄后院枯井下",
  ].join("\n");
  const expBaseState = structuredClone(baseState);
  expBaseState.macro.backstageVault = expVault;
  const expReplanState = structuredClone(replanState);
  expReplanState.macro.backstageVault = expVault;
  const expInitReplanState = structuredClone(replanState);
  expInitReplanState.macro.initialized = false;
  expInitReplanState.macro.backstageVault = "";
  expInitReplanState.macro.coldMilestones = [];
  expInitReplanState.macro.rejectedDrafts = [
    {
      floor: 0,
      summary: "开卷初稿 · 安排刺客雨夜破门搜茶庄",
      reason: "开局太猛太狗血，想要雨夜对账慢火试探的温润开局",
      timestamp: 1,
    },
  ];

  const brainInit = buildBrainInitPrompt(ctx, expBaseState, "开局首次宏观建盘");
  const brainInitReplan = buildBrainInitPrompt(ctx, expInitReplanState, "玩家打回开卷初稿重编");
  const brainTick = buildBrainTickPrompt(ctx, expBaseState, "周期刷新与顺势续脉");
  const brainReplan = buildBrainTickPrompt(
    ctx,
    expReplanState,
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
    "- 受 Sync 场记的三轨路由（`play_picks` / `decelerate` / `climax_blank`）、新钉板暂缓护栏与 `scene_shifted` 开关控制。",
  ].join("\n");

  const expVNext4Tick = buildExperimentalVNext4TickPrompt(ctx, expBaseState, "周期刷新与顺势续脉");
  const expVNext4Init = buildExperimentalVNext4InitPrompt(ctx, expBaseState, "开局首次宏观建盘");
  const expVNext4InitReplan = buildExperimentalVNext4InitPrompt(
    ctx,
    expInitReplanState,
    "玩家打回开卷初稿重编"
  );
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
      stageLabel: "线上 V5.3.3 · 核心主循环",
      title: "总编剧 · 顺势续脉（Tick）",
      shortTitle: "总编剧 · 顺势续脉",
      sourceFile: "nde-v5/prompts.ts",
      functionName: "buildBrainTickPrompt()",
      roleBoundary: "常驻 M01/M02/M03 对称深挖提问 + L3 基调×加强工具箱 + 三维度节奏偏好 + 五区高保真底牌 + 按需 A02 定性硬底账立法",
      triggerSummary: "每 N 轮自动唤醒 / 场记触发 replan_now / 玩家手动唤醒",
      systemPrompt: brainTick.systemPrompt,
      userPrompt: brainTick.userPrompt,
    }),
    makeEntry({
      id: "brain_init",
      group: "production",
      stageLabel: "线上 V5.3.3 · 开卷",
      title: "总编剧 · 开卷建盘（Init）",
      shortTitle: "总编剧 · 开卷建盘",
      sourceFile: "nde-v5/prompts.ts",
      functionName: "buildBrainInitPrompt()",
      roleBoundary: "纯净开卷入口：定题材配重、顺应三维度节奏偏好、立五区底牌与首盒活引子（零中盘旧账串台）",
      triggerSummary: "新聊天首次开卷初始化时触发一次",
      systemPrompt: brainInit.systemPrompt,
      userPrompt: brainInit.userPrompt,
    }),
    makeEntry({
      id: "brain_init_replan",
      group: "production",
      stageLabel: "线上 V5.3.3 · 开卷打回",
      title: "总编剧 · 开卷改道重编（Init+Replan）",
      shortTitle: "总编剧 · 开卷打回",
      sourceFile: "nde-v5/prompts.ts",
      functionName: "buildBrainInitPrompt(replan)",
      roleBoundary: "开卷首稿打回态：直接点破旧开局病灶并彻底换路数，绝不混入永久锚点或中盘交接包",
      triggerSummary: "开局首稿在导演台被玩家点击「打回重编」时触发",
      systemPrompt: brainInitReplan.systemPrompt,
      userPrompt: brainInitReplan.userPrompt,
    }),
    makeEntry({
      id: "brain_replan",
      group: "production",
      stageLabel: "线上 V5.3.3 · 中盘打回",
      title: "总编剧 · 中盘改道重编（Tick+Replan）",
      shortTitle: "总编剧 · 中盘打回",
      sourceFile: "nde-v5/prompts.ts",
      functionName: "buildBrainTickPrompt(replan)",
      roleBoundary: "剥离被否决旧草案、注入废案禁区，跳过常态巡检并仅继承更早期有效热账与休眠闲笔",
      triggerSummary: "中盘阶段玩家在导演台点击「打回重编」时触发",
      systemPrompt: brainReplan.systemPrompt,
      userPrompt: brainReplan.userPrompt,
    }),
    makeEntry({
      id: "partner_sync",
      group: "production",
      stageLabel: "线上 V5.3.3 · 每轮路由",
      title: "副导演兼场记 · 每轮核销与三轨路由",
      shortTitle: "场记 · 每轮核销",
      sourceFile: "nde-v5/prompts.ts",
      functionName: "buildSyncPrompt()",
      roleBoundary: "零后台剧透 · L0 稀疏门控（普通 Spread 回合零额外字段；按需挂载 player_stance / directed_step / a02_updates 与 Anti-Retcon 事实承接）",
      triggerSummary: "每轮正文生成结束后由小模型执行（Continue 续写自动补跑），按场景稀疏挂载扩展字段",
      systemPrompt: partnerSync.systemPrompt,
      userPrompt: partnerSync.userPrompt,
    }),
    makeEntry({
      id: "writers_room",
      group: "production",
      stageLabel: "线上 V5.3.3 · 玩家共创",
      title: "编剧圆桌 · 同行对谈",
      shortTitle: "编剧圆桌 · 对谈",
      sourceFile: "nde-v5/prompts.ts",
      functionName: "buildWritersRoomPrompt()",
      roleBoundary: "与玩家直聊剧作构思，感知当前 L3 基调与 Directed 状态，按需输出钉板提案或 2~4 拍 [DIRECTED_SEQ] 授权序列草案",
      triggerSummary: "玩家在「编剧圆桌」标签页主动发消息时触发",
      systemPrompt: writersRoom.systemPrompt,
      userPrompt: writersRoom.userPrompt,
    }),
    makeEntry({
      id: "d0_compass",
      group: "production",
      stageLabel: "线上 V5.3.3 · 零剧透注入",
      title: "台前灵感罗盘 · @D0 注入文本",
      shortTitle: "台前 · @D0 注入",
      sourceFile: "nde-v5/firewall.ts",
      functionName: "compileAdvisoryCompass()",
      roleBoundary: "物理剥离底牌与反向禁令 + Directed 确认节拍单核注入 + A02 零剧透台前边界 + 七级优先权兼容",
      triggerSummary: "每次状态更新后实时编译并同步至酒馆 @D0 注入槽",
      systemPrompt: d0Text,
      userPrompt: d0UserContext,
    }),
    makeEntry({
      id: "exp_vnext4_tick",
      group: "experimental",
      experimentalNote: "隔离实验沙盒 · 未写入 NDE-V5.3.3.json 成品（供后续 V5.3.x 战略骨架草案预研）",
      stageLabel: "实验沙盒 · 续脉",
      title: "实验沙盒 · 常规续脉（Tick）",
      shortTitle: "沙盒 · 续脉",
      sourceFile: "src/utils/experimentalBrainPrompts.ts",
      functionName: "sandbox(hasPrior=true, isRejected=false)",
      roleBoundary: "隔离预研沙盒：后续 V5.3.x 改动可先在此处对比审阅再合入正式包",
      triggerSummary: "仅在 Prompt 预览工坊对比审阅，不影响线上 5.3.3 脚本运行",
      systemPrompt: expVNext4Tick.systemPrompt,
      userPrompt: expVNext4Tick.userPrompt,
    }),
    makeEntry({
      id: "exp_vnext4_init",
      group: "experimental",
      experimentalNote: "隔离实验沙盒 · 未写入 NDE-V5.3.3.json 成品（供后续 V5.3.x 草案预研）",
      stageLabel: "实验沙盒 · 开卷",
      title: "实验沙盒 · 开卷建盘（Init）",
      shortTitle: "沙盒 · 开卷",
      sourceFile: "src/utils/experimentalBrainPrompts.ts",
      functionName: "sandbox(hasPrior=false, isRejected=false)",
      roleBoundary: "隔离预研沙盒：纯净开卷入口，供后续草案对比审阅",
      triggerSummary: "仅在 Prompt 预览工坊对比审阅，不影响线上 5.3.3 脚本运行",
      systemPrompt: expVNext4Init.systemPrompt,
      userPrompt: expVNext4Init.userPrompt,
    }),
    makeEntry({
      id: "exp_vnext4_init_replan",
      group: "experimental",
      experimentalNote: "隔离实验沙盒 · 未写入 NDE-V5.3.3.json 成品（开卷打回正交态）",
      stageLabel: "实验沙盒 · 开卷打回",
      title: "实验沙盒 · 开卷打回（Init+Replan）",
      shortTitle: "沙盒 · 开卷打回",
      sourceFile: "src/utils/experimentalBrainPrompts.ts",
      functionName: "sandbox(hasPrior=false, isRejected=true)",
      roleBoundary: "隔离预研沙盒：开卷首稿打回态",
      triggerSummary: "仅在 Prompt 预览工坊对比审阅，不影响线上 5.3.3 脚本运行",
      systemPrompt: expVNext4InitReplan.systemPrompt,
      userPrompt: expVNext4InitReplan.userPrompt,
    }),
    makeEntry({
      id: "exp_vnext4_replan",
      group: "experimental",
      experimentalNote: "隔离实验沙盒 · 未写入 NDE-V5.3.3.json 成品（中盘打回正交态）",
      stageLabel: "实验沙盒 · 中盘打回",
      title: "实验沙盒 · 中盘打回（Tick+Replan）",
      shortTitle: "沙盒 · 中盘打回",
      sourceFile: "src/utils/experimentalBrainPrompts.ts",
      functionName: "sandbox(hasPrior=true, isRejected=true)",
      roleBoundary: "隔离预研沙盒：中盘改道重编态",
      triggerSummary: "仅在 Prompt 预览工坊对比审阅，不影响线上 5.3.3 脚本运行",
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
