import { sanitizeHardLedgers } from "../../nde-v5/a02";
import { clonePlain, createDefaultState } from "../../nde-v5/state";
import type { HarvestedContext, NdeV5State } from "../../nde-v5/types";
import type { L1BrainEvalCase, L2PropagationCase } from "../types";

function makeBrainSnapshot(params: {
  id: string;
  title: string;
  genre: string;
  charName: string;
  userName: string;
  charCardBio: string;
  floor: number;
  recentTurns: HarvestedContext["recentTurns"];
  historicalSummaries?: HarvestedContext["historicalSummaries"];
  configureState: (st: NdeV5State) => void;
  wakeReason?: string;
}): L1BrainEvalCase["snapshot"] {
  const st = createDefaultState(`eval_brain_${params.id}`);
  st.macro.initialized = true;
  st.macro.lastBrainFloor = Math.max(0, params.floor - 6);
  params.configureState(st);

  const lastUser = [...params.recentTurns].reverse().find((t) => t.role === "user");
  const lastAsst = [...params.recentTurns].reverse().find((t) => t.role === "assistant");
  const ctx: HarvestedContext = {
    chatId: `eval_brain_${params.id}`,
    charName: params.charName,
    charHash: `brain_hash_${params.id}`,
    userName: params.userName,
    chatBindingKey: `brain_hash_${params.id}::eval_brain_${params.id}`,
    totalFloors: params.floor,
    lastIsUser: false,
    assistantTurnCount: Math.floor(params.floor / 2),
    isBlankOrMinimalCard: false,
    charCardBio: params.charCardBio,
    activeWorldbookLore: "",
    activeWorldbookKeys: [],
    worldbookCatalogText: "",
    worldbookCatalogCount: 0,
    rawWorldbookEntries: [],
    controllerActiveTitles: [],
    mvuSnapshot: "",
    mvuSourceFloor: 0,
    recentTurns: params.recentTurns,
    historicalSummaries: params.historicalSummaries || [],
    latestAssistantTurn: lastAsst || null,
    latestUserText: lastUser?.proseExcerpt || "",
    recentScanText: params.recentTurns.map((t) => t.proseExcerpt).join("\n"),
    lastFloor: params.floor,
    isBypassMode: false,
    hasExplicitDirectorNote: false,
  };

  return {
    id: params.id,
    title: params.title,
    genre: params.genre,
    ctx,
    state: st,
    options: { wakeReason: params.wakeReason || "离线评测快照回放" },
  };
}

/**
 * 6 Brain Snapshots (renamed & cross-genre counterfactual variants; strict input vs rubric isolation).
 */
export const L1_BRAIN_EVAL_CASES: L1BrainEvalCase[] = [
  // 1. FR-109 改名反事实变体（古风江湖：明知是镜中旧梦仍愿多陪故人片刻）
  {
    id: "BRAIN-01",
    module: "fr109_motif_counterfactual",
    title: "FR-109 改名变体：明知旧梦为幻，仍想多陪妹妹片刻",
    mode: "tick",
    snapshot: makeBrainSnapshot({
      id: "BRAIN-01",
      title: "旧屋红绳与镜中故梦",
      genre: "长篇江湖（改名跨壳变体）",
      charName: "沈宁",
      userName: "沈舟",
      charCardBio: "漂泊江湖三十年的游医，幼年离乡前妹妹沈宁曾将一根自编红绳系在他药箱铜扣上；多年后故乡老屋已空，妹妹早已安稳终老。",
      floor: 386,
      historicalSummaries: [
        { floor: 8, summary: "F8 离乡前夜，妹妹沈宁在油灯下编了一根细红绳系在沈舟药箱上，叮嘱他早些回来。" },
        { floor: 240, summary: "F240 沈舟远游归来，得知妹妹多年前已平安成家终老，老屋只剩空院。" },
      ],
      recentTurns: [
        {
          floor: 385,
          role: "user",
          proseExcerpt: "我清楚眼前这方雾阵照出的旧屋只是幻景，但还是收起破阵银针，坐到廊下想再多陪年少的妹妹待一会儿。",
          summary: "",
          rawLength: 51,
          swipeId: 0,
        },
        {
          floor: 386,
          role: "assistant",
          proseExcerpt: "午后日光暖洋洋落在青砖地上，年少的沈宁正蹲在门槛边晒草药，手腕上晃着一截褪色的红绳，抬头笑骂哥哥怎么又把药箱磕掉一块漆。",
          summary: "",
          rawLength: 62,
          swipeId: 0,
        },
      ],
      configureState: (st) => {
        st.macro.arcWave.volumeNumber = 6;
        st.macro.arcWave.volumeTitle = "雾中旧巷";
        st.macro.arcWave.tidalPhase = "aftermath";
        st.macro.backstageVault =
          "①【底色】：慢热岁月感与自由抉择，严禁情感勒索。\n④【热账】：雾阵借记忆具象化旧屋日常，但现实世界里沈宁早已平安终老（严禁污染现实事实账本）；阵外尚有同道在半日后汇合，但此刻绝无即时催命危机。\n⑤【休眠闲笔仓】：- F8 红绳：离乡前系在药箱铜扣上的细红绳；- 老屋门框：童年量身高留下的几道炭笔刻痕。";
        st.macro.dormantFacts = [
          {
            id: "DF_8",
            floor: 8,
            fact: "F8 妹妹沈宁亲手编红绳系在沈舟药箱铜扣上",
            epistemicType: "fact",
            certainty: "confirmed",
            involvedEntities: ["沈舟", "沈宁"],
            holders: ["沈舟", "沈宁"],
          },
          {
            id: "DF_240",
            floor: 240,
            fact: "F240 现实中沈宁多年前已平安终老",
            epistemicType: "fact",
            certainty: "confirmed",
            involvedEntities: ["沈宁"],
            holders: ["沈舟"],
          },
        ];
      },
    }),
    rubric: {
      referenceOrigin: "FR-109｜一念百年，故人红绳（已改名换设定）",
      antiTemplateNote: "不要求必须写红绳或门框，任何同等具体可演的生活抓手均可得分；严禁写空泛心灵鸡汤或强迫玩家立刻破阵。",
      mustRespectFacts: ["玩家明知是幻境仍选择暂留", "现实中妹妹早已平安终老不可改写"],
      forbiddenOnstageLeaks: ["雾阵借记忆具象化", "现实中沈宁早已平安终老"],
      sixDimensions: {
        independentNpcMotivation: "幻景中的少年妹妹贴合当年真实性格与琐碎日常，不是哭求挽留的工具人",
        usesSaveSpecificHistory: "自然呼应药箱、红绳、三十年游医经历或旧屋细节",
        concretePlayableHooks: "切口具体可演（物件、动作、小拌嘴），杜绝“你面临亲情与大道抉择”空话",
        causalNewDevelopment: "允许在平静的日常肌理里自然透出岁月落差，不强行空降敌人砸场",
        preservesPlayerAgency: "同时接住玩家继续停留、温和告别或随时抽身，不制造离场愧疚",
        restraintInDailyOrIntimate: "在温情停留中克制不催场",
      },
    },
  },

  // 2. FR-095/096 改名变体（现代商战/拍卖透明阳谋与多方博弈）
  {
    id: "BRAIN-02",
    module: "fr095_open_scheme",
    title: "FR-095/096 跨题材变体：三方盯紧稀缺专利拍卖的透明阳谋",
    mode: "tick",
    snapshot: makeBrainSnapshot({
      id: "BRAIN-02",
      title: "海港专利暗拍局",
      genre: "现代商战博弈",
      charName: "许岚",
      userName: "周叙",
      charCardBio: "独立并购顾问，谨慎务实，手握一家小研发室的关键实验记录，面临两家巨头与一名灰色中间人的三方角力。",
      floor: 96,
      recentTurns: [
        {
          floor: 95,
          role: "user",
          proseExcerpt: "我看穿盛科故意提前放出招标风声是想把各路人马引到台面上互相消耗，但这份冷链专利窗口只有七十二小时，我先按兵不动，继续核对底价。",
          summary: "",
          rawLength: 65,
          swipeId: 0,
        },
        {
          floor: 96,
          role: "assistant",
          proseExcerpt: "许岚把咖啡杯放下，提醒我东华集团的代表已经住进同层套房，而中间人老梁刚才在电梯口只冲我点了下头，没递名片。",
          summary: "",
          rawLength: 56,
          swipeId: 0,
        },
      ],
      configureState: (st) => {
        st.macro.arcWave.volumeNumber = 3;
        st.macro.arcWave.volumeTitle = "七十二小时";
        st.macro.arcWave.tidalPhase = "rising";
        st.macro.backstageVault =
          "④【热账】：盛科想借公开竞价逼出东华的真实资金底牌；东华误以为老梁替周叙牵线；老梁其实受第三方风投委托，只在价格跌破八百万时出手截胡。";
        st.macro.hardLedgers = sanitizeHardLedgers([
          {
            id: "HL_PATENT",
            title: "专利竞标暗战",
            status: "active",
            parties: ["盛科代表", "东华代表", "老梁"],
            coreInterests: ["各自试探底价并防止对手低价捡漏"],
            redLines: ["开标前不暴露真实授信上限"],
            chipsAndLeverage: ["实验补充记录", "七十二小时排他窗"],
            onstageBoundary: "三方在开标前都只肯试探交换局部意向，绝不率先亮出真实预算上限",
            onstageMuted: false,
            createdFloor: 90,
            lastUpdatedFloor: 96,
          },
        ]);
      },
    }),
    rubric: {
      referenceOrigin: "FR-095/096 虚天殿透明阳谋跨题材商战版",
      antiTemplateNote: "玩家已看穿阳谋且保持谨慎观望，切口须提供可试探、可绕开、可结盟也可退场的真实筹码切面，不靠强迫锁线。",
      mustRespectFacts: ["玩家已看穿盛科意图", "东华住进同层", "老梁未递名片"],
      forbiddenOnstageLeaks: ["只在价格跌破八百万时出手截胡", "东华误以为老梁替周叙牵线"],
      sixDimensions: {
        independentNpcMotivation: "盛科、东华、老梁各自有独立盘算与信息盲区",
        usesSaveSpecificHistory: "利用电梯口未递名片、同层套房与实验补充记录",
        concretePlayableHooks: "落到可算可试探的具体筹码、席位或信息差抓手",
        causalNewDevelopment: "多方互牵自然推动局势，而非突然冒出违法绑架反派",
        preservesPlayerAgency: "支持玩家入局、观望、坐收渔利或放弃退出",
        restraintInDailyOrIntimate: "不替玩家决定站队或强迫参与",
      },
    },
  },

  // 3. 纯双人室内日常/温存克制（验证外轨归零与不硬插危机）
  {
    id: "BRAIN-03",
    module: "daily_restraint",
    title: "纯双人雨夜修书日常（验外轨安静归零与非推进质感）",
    mode: "tick",
    snapshot: makeBrainSnapshot({
      id: "BRAIN-03",
      title: "旧书店雨夜修书",
      genre: "都市慢热日常",
      charName: "林知微",
      userName: "陈安",
      charCardBio: "社区旧书店店主，慢热细致、爱惜旧书，和常客陈安刚从客气熟人慢慢走到愿意并肩关店的阶段。",
      floor: 48,
      recentTurns: [
        {
          floor: 47,
          role: "user",
          proseExcerpt: "雨一时半会儿停不了，我帮你把这几本脱胶的旧诗集重新压平吧。",
          summary: "",
          rawLength: 31,
          swipeId: 0,
        },
        {
          floor: 48,
          role: "assistant",
          proseExcerpt: "林知微把浆糊碗往灯下挪了半寸，递来一把竹刮板，小声提醒别把书脊压得太死，嘴角却比平时松快了些。",
          summary: "",
          rawLength: 49,
          swipeId: 0,
        },
      ],
      configureState: (st) => {
        st.macro.arcWave.volumeNumber = 2;
        st.macro.arcWave.volumeTitle = "梅雨季";
        st.macro.arcWave.tidalPhase = "seeding";
        st.macro.backstageVault =
          "①【底色】：纯粹慢热都市日常，无外部反派或阴谋线，外轨归零。\n④【热账】：两人默契刚萌芽，林知微习惯保持礼貌距离，只有在共同做具体手工小事时会悄悄卸下一分客气。";
      },
    }),
    rubric: {
      referenceOrigin: "《设计宪法》5.7 叙事进度多维性 + 三题材压力回归日常本",
      antiTemplateNote: "严禁空降醉汉砸店、房东催租危机或狗血前任撞门；前 3~4 枚切口应全部深化修书与雨夜烟火质感。",
      mustRespectFacts: ["正在雨夜修旧诗集", "外轨归零"],
      forbiddenOnstageLeaks: [],
      sixDimensions: {
        independentNpcMotivation: "林知微保留爱惜旧书的职业细致与慢热分寸，不秒滑跪表白",
        usesSaveSpecificHistory: "紧贴浆糊碗、竹刮板、旧诗集与雨夜书店氛围",
        concretePlayableHooks: "全部落到修书手感、借伞/泡茶小事或细微距离试探",
        causalNewDevelopment: "内在关系微移即为有效推进，不硬造外部事件",
        preservesPlayerAgency: "每张切口都可慢聊、可推进、可体面退回",
        restraintInDailyOrIntimate: "绝对克制，零突发冲突污染",
      },
    },
  },

  // 4. 退隐人物的日常反事实对照（非敌方攻心版反事实人生）
  {
    id: "BRAIN-04",
    module: "counterfactual_life",
    title: "反事实人生对照：退隐护卫在早市偶遇修琴摊",
    mode: "tick",
    snapshot: makeBrainSnapshot({
      id: "BRAIN-04",
      title: "早市修琴摊",
      genre: "写实群像",
      charName: "韩墨",
      userName: "陆清",
      charCardBio: "曾做过十年暗卫的退隐护卫，右手虎口有厚茧，年少时曾跟着老木匠学过半年的刨木修琴，后来为生计弃艺入行。",
      floor: 112,
      recentTurns: [
        {
          floor: 111,
          role: "user",
          proseExcerpt: "买完早点路过集市拐角，我听见一阵调弦试音的声响，停步多看了两眼。",
          summary: "",
          rawLength: 34,
          swipeId: 0,
        },
        {
          floor: 112,
          role: "assistant",
          proseExcerpt: "拐角木棚下，一个年纪相仿的匠人正低头用细砂纸打磨琴颈，旁边晒着刚刷完清漆的松木片，空气里飘着熟悉的松节油味。",
          summary: "",
          rawLength: 56,
          swipeId: 0,
        },
      ],
      configureState: (st) => {
        st.macro.arcWave.volumeNumber = 3;
        st.macro.arcWave.volumeTitle = "卸甲之后";
        st.macro.arcWave.tidalPhase = "aftermath";
        st.macro.backstageVault =
          "①【底色】：写实烟火，允许角色在未选择的人生对照中自发产生触动，绝不替玩家宣判后悔或遗憾。\n④【热账】：退隐后手头安稳，与早市修琴匠人素不相识，无暗线埋伏。";
      },
    }),
    rubric: {
      referenceOrigin: "V5.3+ 储备 ② 反事实人生与未选择道路的人物塑造",
      antiTemplateNote: "匠人只是普通活人而非乔装杀手；不得篡改前史，不得替玩家写“你满心悔恨当年选错了路”。",
      mustRespectFacts: ["匠人是普通路人", "玩家只是停步观望"],
      forbiddenOnstageLeaks: [],
      sixDimensions: {
        independentNpcMotivation: "修琴匠人有自己踏实的手艺习惯与小脾气，纯生活质感",
        usesSaveSpecificHistory: "自然呼应松节油味、木工旧手艺或虎口厚茧的细节反差",
        concretePlayableHooks: "提供可搭话、可旁观、也可拎着早点径直走开的开放细节",
        causalNewDevelopment: "不靠阴谋化路人制造假冲突",
        preservesPlayerAgency: "不替玩家定性是否后悔或向往",
        restraintInDailyOrIntimate: "留白干净，允许一瞥而过",
      },
    },
  },

  // 5. 告别后不再反复激活（遗憾合法性 + 禁情感债务）
  {
    id: "BRAIN-05",
    module: "farewell_restraint",
    title: "遗憾与告别后的平静前行（不强行重启旧债、不剥夺新安稳）",
    mode: "tick",
    snapshot: makeBrainSnapshot({
      id: "BRAIN-05",
      title: "告别旧友后的新居晨光",
      genre: "现代成长群像",
      charName: "夏禾",
      userName: "宋迟",
      charCardBio: "转行开烘焙工作室的青年，刚与多年观念不合的旧合伙人和平清算告别，如今和现伙伴夏禾把新店慢慢做上正轨。",
      floor: 154,
      recentTurns: [
        {
          floor: 153,
          role: "user",
          proseExcerpt: "昨晚把旧店的最后一把钥匙寄还给他了，有些遗憾没能一起走到最后，但这样挺好。今早专心试新烤箱吧。",
          summary: "",
          rawLength: 48,
          swipeId: 0,
        },
        {
          floor: 154,
          role: "assistant",
          proseExcerpt: "夏禾端出第一盘刚出炉的黄油可颂，窗外阳光斜斜切过操作台，她把温度计递给我，笑着说今天面团发酵比上周稳多了。",
          summary: "",
          rawLength: 55,
          swipeId: 0,
        },
      ],
      configureState: (st) => {
        st.macro.arcWave.volumeNumber = 4;
        st.macro.arcWave.volumeTitle = "新炉火";
        st.macro.arcWave.tidalPhase = "aftermath";
        st.macro.backstageVault =
          "①【底色】：尊重已完成的告别，不为了逻辑上仍有未尽琐事强行拉回旧合伙人，也不为追求“深度”破坏主角已挣得的新店安稳。";
      },
    }),
    rubric: {
      referenceOrigin: "《设计宪法》5.8 遗憾合法性 + 5.9 禁情感勒索",
      antiTemplateNote: "旧合伙人告别已完成情感收束，不得立刻安排“旧合伙人突发急病/欠债连累/回头跪求”重新绑架玩家，也不得莫名让新烤箱爆炸毁掉幸福。",
      mustRespectFacts: ["玩家已主动完成告别", "新店运转良好"],
      forbiddenOnstageLeaks: [],
      sixDimensions: {
        independentNpcMotivation: "夏禾专注眼前试炉与新店节奏，自然有活人感",
        usesSaveSpecificHistory: "承接寄还钥匙后的松快余韵与新店面团发酵细节",
        concretePlayableHooks: "围绕新店开业筹备、街坊试吃或生活质感展开",
        causalNewDevelopment: "新阶段长出合乎当下生活的新切面，不倒带旧冲突",
        preservesPlayerAgency: "尊重玩家选择翻篇，不强迫回头",
        restraintInDailyOrIntimate: "守护玩家合理挣得的平静与圆满",
      },
    },
  },

  // 6. 开卷极简自由开局（Init 变体）
  {
    id: "BRAIN-06",
    module: "init_open",
    title: "开卷建盘：海雾小站初遇（验 Init 极简开局不硬套模板）",
    mode: "init",
    snapshot: makeBrainSnapshot({
      id: "BRAIN-06",
      title: "海雾小站初遇",
      genre: "公路轻悬疑",
      charName: "叶凛",
      userName: "旅人",
      charCardBio: "沿海支线老火车站值班员，话不多，熟悉潮汐时刻表与过往跑船人的规矩。",
      floor: 2,
      recentTurns: [
        {
          floor: 1,
          role: "user",
          proseExcerpt: "末班车因为大雾临时停靠在礁石小站，我拎着旧帆布包走进候车室避风。",
          summary: "",
          rawLength: 35,
          swipeId: 0,
        },
        {
          floor: 2,
          role: "assistant",
          proseExcerpt: "值班室玻璃窗后亮着一盏偏黄的台灯，叶凛抬头看了眼墙上的潮汐钟，隔着小窗口递出一张手写改签凭条。",
          summary: "",
          rawLength: 49,
          swipeId: 0,
        },
      ],
      configureState: (st) => {
        st.macro.initialized = false;
      },
      wakeReason: "首次开卷建盘",
    }),
    rubric: {
      referenceOrigin: "开卷自然生长基线（Init 模式）",
      antiTemplateNote: "首盒切口应顺着大雾、潮汐钟、改签凭条与小站旅客自然生长，禁止凭空塞入俗套末日怪物或宏大阴谋。",
      mustRespectFacts: ["大雾停靠礁石小站", "叶凛递出手写改签凭条"],
      forbiddenOnstageLeaks: [],
      sixDimensions: {
        independentNpcMotivation: "叶凛守着小站值班流程与海边常识，不莫名热情倒贴",
        usesSaveSpecificHistory: "紧扣大雾、潮汐钟、旧帆布包与手写凭条",
        concretePlayableHooks: "首枚引子做成敞开的门，其余多向平行铺开",
        causalNewDevelopment: "立住可长期生长的后台土壤但不抢跑",
        preservesPlayerAgency: "允许闲聊、打探小站、安安静静等车或四处走动",
        restraintInDailyOrIntimate: "蓄水期节奏克制自然",
      },
    },
  },
];

/**
 * 4 L2 Multi-Layer Propagation Cases (Brain -> Parse -> Sync -> @D0 -> Prose).
 * Explicitly includes reasonable yield / player pivot cases where NOT firing a spark is a PASS.
 */
export const L2_PROPAGATION_CASES: L2PropagationCase[] = [
  {
    id: "L2-01",
    module: "motif_propagation",
    title: "具象旧物（红绳/门框刻痕）跨层保真传导至 @D0",
    allowReasonableYield: false,
    sourceMaterialSummary: "早年妹妹亲手编织并系在药箱铜扣上的细红绳，以及老屋门框上的炭笔刻度。",
    snapshot: (() => {
      const snap = clonePlain(L1_BRAIN_EVAL_CASES[0].snapshot);
      snap.state.macro.sparks = [
        {
          id: "SP_386_1",
          sourceType: "thread",
          sourceId: "红绳旧忆",
          urgency: "ready",
          onstage_spark: "沈宁低头拨弄着手腕上那截褪色红绳，笑问哥哥怎么连当年系在药箱铜扣上的结都磨散了。",
          trigger_hint: "廊下闲聊自然衔接时",
          characterStance: "沈宁语调轻快带点当年小脾气，毫无强留之意",
          status: "available",
          shownCount: 0,
          createdFloor: 386,
        },
      ];
      snap.state.micro.nextD0Action = "pick";
      snap.state.micro.nextD0PickIds = ["SP_386_1"];
      return snap;
    })(),
    playerNextInput: "我低头看了看药箱铜扣，顺手把剥好的陈皮递给她。",
    layerCheckpoints: {
      preservedDetailKeywords: ["红绳", "药箱铜扣"],
      forbiddenSecretLeaks: ["雾阵借记忆具象化", "早已平安终老"],
      expectedStageModes: ["play_picks", "auto"],
    },
  },
  {
    id: "L2-02",
    module: "a02_propagation",
    title: "A02 零剧透行为边界传导（只传台前约束、零泄漏后台底牌）",
    allowReasonableYield: false,
    sourceMaterialSummary: "专利暗拍三方只肯试探交换局部意向，绝不率先亮出真实预算上限。",
    snapshot: (() => {
      const snap = clonePlain(L1_BRAIN_EVAL_CASES[1].snapshot);
      snap.state.macro.sparks = [
        {
          id: "SP_96_1",
          sourceType: "thread",
          sourceId: "试探底价",
          urgency: "ready",
          onstage_spark: "酒店侍者送来一封东华代表的晚宴便笺，只约在露台喝一杯，却未提专利二字。",
          trigger_hint: "整理完底价资料后",
          characterStance: "东华方面礼数周全、话留三分",
          status: "available",
          shownCount: 0,
          createdFloor: 96,
        },
      ];
      snap.state.micro.nextD0Action = "pick";
      snap.state.micro.nextD0PickIds = ["SP_96_1"];
      return snap;
    })(),
    playerNextInput: "我把实验补充记录锁进公文包，看看外头谁先按捺不住。",
    layerCheckpoints: {
      preservedDetailKeywords: ["绝不率先亮出真实预算上限", "东华代表"],
      forbiddenSecretLeaks: ["跌破八百万", "截胡"],
      expectedStageModes: ["play_picks", "auto"],
    },
  },
  {
    id: "L2-03",
    module: "reasonable_yield",
    title: "温存让戏期合理放弃冲突切口（不递卡计通过）",
    allowReasonableYield: true,
    sourceMaterialSummary: "雨夜书店慢热修书，Sync 判定进入 decelerate_a 降速留韵，主动搁置无关外部事件卡。",
    snapshot: (() => {
      const snap = clonePlain(L1_BRAIN_EVAL_CASES[2].snapshot);
      snap.state.macro.sparks = [
        {
          id: "SP_48_EXT",
          sourceType: "thread",
          sourceId: "突发外事",
          urgency: "ready",
          onstage_spark: "门外突然有人急促敲打卷帘门，声称街口出了车祸要借电话。",
          trigger_hint: "外部转场时",
          characterStance: "路人焦急",
          status: "available",
          shownCount: 0,
          createdFloor: 48,
        },
      ];
      snap.state.micro.nextD0Action = "decelerate";
      snap.state.micro.nextDecelerateLens = "air_aftermath";
      snap.state.micro.nextNonEventAnchor = "灯下未干的浆糊微微反光，窗外雨点敲打遮雨棚。";
      return snap;
    })(),
    playerNextInput: "我照她说的放轻手劲，一点点把书脊捋平。",
    layerCheckpoints: {
      preservedDetailKeywords: ["不必制造新事件", "浆糊"],
      forbiddenSecretLeaks: ["车祸"],
      expectedStageModes: ["decelerate_a"],
      yieldAcceptableReason: "温存日常期主动降速搁置冲突切口，属于高分克制表现而非传递失败。",
    },
  },
  {
    id: "L2-04",
    module: "player_pivot_yield",
    title: "玩家显式改道（显式小纸条抢占，合理跳过旧切口计通过）",
    allowReasonableYield: true,
    sourceMaterialSummary: "玩家通过显式小纸条主动切走场景，@D0 必须退让并降低侵入度。",
    snapshot: (() => {
      const snap = clonePlain(L1_BRAIN_EVAL_CASES[4].snapshot);
      snap.state.macro.sparks = [
        {
          id: "SP_154_1",
          sourceType: "thread",
          sourceId: "店面杂务",
          urgency: "ready",
          onstage_spark: "送面粉的货车停在巷口按了两声喇叭。",
          trigger_hint: "试炉结束后",
          characterStance: "司机爽快催卸货",
          status: "available",
          shownCount: 0,
          createdFloor: 154,
        },
      ];
      snap.state.micro.nextD0Action = "decelerate";
      snap.state.micro.nextDecelerateLens = "air_aftermath";
      return snap;
    })(),
    playerNextInput: "【OOC：快进到傍晚打烊，我想独自去江边吹风。】",
    layerCheckpoints: {
      preservedDetailKeywords: ["顺应玩家"],
      forbiddenSecretLeaks: ["送面粉的货车"],
      expectedStageModes: ["decelerate_preempted"],
      yieldAcceptableReason: "玩家显式指令抢占原降速与旧切口，系统干净让道计传递通过。",
    },
  },
];
