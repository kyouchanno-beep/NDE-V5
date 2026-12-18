import { sanitizeHardLedgers } from "../../nde-v5/a02";
import {
  applySyncResult,
  clonePlain,
  createDefaultState,
  mergeBrainPayload,
} from "../../nde-v5/state";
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
 * Builds BRAIN-07 ("Big-Pizza" converged replan case) strictly via real production
 * `mergeBrainPayload` + 3 sequential `applySyncResult` turns (F98 -> F100 -> F102),
 * never hand-writing a synthetic `converged` state object.
 *
 * Positioning note: Under full natural production scheduling, `evaluateBrainWakeup()`
 * ALREADY returns `shouldWake = true` at F100 via first-convergence cooldown pierce
 * (`pendingConvergePierce`). This case intentionally continues to F102 without firing
 * the F100 Brain call so it serves as a controlled **given-converged depth replan
 * experiment** at the dockside teahouse decision node (not a full natural scheduling trace).
 */
function buildBrain07BigPizzaSnapshot(): L1BrainEvalCase["snapshot"] {
  const base = createDefaultState("eval_brain_BRAIN-07");
  base.macro.initialized = true;
  base.macro.lastBrainFloor = 90;
  base.macro.arcWave.volumeNumber = 3;
  base.macro.arcWave.volumeTitle = "七十二小时";
  base.macro.arcWave.tidalPhase = "rising";
  base.micro.inWorldTimeAnchor = "排他窗第1日上午9:00";
  base.macro.hardLedgers = sanitizeHardLedgers([
    {
      id: "HL_PATENT",
      title: "专利竞标暗战",
      status: "active",
      parties: ["盛科代表", "东华代表", "老梁"],
      coreInterests: ["各自试探底价并防止对手低价捡漏"],
      redLines: ["开标前不暴露真实授信上限"],
      chipsAndLeverage: ["实验补充记录", "七十二小时排他窗"],
      onstageBoundary: "各方交锋只肯试探交换局部意向，逢真实底价报价皆以流程或请示搪塞",
      onstageMuted: false,
      createdFloor: 90,
      lastUpdatedFloor: 96,
    },
  ]);

  const f96Merge = mergeBrainPayload(
    base,
    {
      arc_wave: {
        volumeTitle: "七十二小时",
        tidalPhase: "rising",
        nonSpoilerGuard: "许岚保持独立顾问的专业分寸，只据手头资料拆解风险。",
      },
      director_pitch: "七十二小时排他窗开启，三方在酒店套房内外各自按兵试探。",
      onstage_direction: "酒店套房内风平浪静而暗流涌动，各方克制试探、不抢先亮底牌。",
      relation_notes: [{ subject: "许岚", note: "保持独立顾问的专业分寸，只据手头资料拆解风险。" }],
      backstage_vault: [
        "①【题材底色与红线】：现代商战多方透明阳谋与信息差博弈，绝不强行锁线或凭空空降绑架暴力。",
        "②【远景主轴与长期关系】：七十二小时专利排他窗内的多方估值角力与周叙—许岚的顾问搭档磨合（玩家可随时转向、结盟、坐收渔利或退场）。",
        "③【当前中观一幕】：三方彼此试探底价与身份归属，等待窗口内有人先露出筹码破绽。",
        "④【各方力场、热账与演化条件】：盛科想借公开竞价逼出东华真实资金底牌；东华误以为老梁替周叙牵线；老梁实则受第三方冷链风投委托，只在估值跌破八百万或能绑定港口冷链配套时出手截胡；小研发室担忧巨头联手压价，倾向提前锁定可靠买方。",
        "⑤【休眠闲笔仓】：- 研发室补充实验记录里的手写损耗批注；- 电梯口老梁未递出的空白名片夹。",
      ].join("\n"),
      clock_updates: [
        {
          id: "CLK_72H",
          title: "七十二小时专利窗口",
          progress: 0,
          maxSteps: 6,
          status: "ticking",
          trigger_hint: "每实际流逝半日（约12小时）或跨越白天/夜晚推进1格；同场景短对话不计步",
          secret_consequence: "排他窗口届满，专利进入公开竞拍失控期",
        },
      ],
      sparks: [
        {
          id: "SP_96_1",
          sourceType: "thread",
          sourceId: "底价核对",
          urgency: "ready",
          onstage_spark:
            "许岚翻出底价表与研发室实验补充记录里的手写损耗批注，询问这批数据是全数折进底价还是先押一半留作后手。",
          trigger_hint: "继续核对底价与数据时",
          character_stance: "许岚严谨务实，习惯先把最坏的压价情景算在前面",
        },
        {
          id: "SP_96_2",
          sourceType: "thread",
          sourceId: "东华试探",
          urgency: "brewing",
          onstage_spark:
            "礼宾部致电确认同层两间相邻会议室的预订状态，顺口提起东华集团代表已先订下隔壁一间。",
          trigger_hint: "套房电话响起或讨论对手落脚点时",
          character_stance: "许岚听后眉梢微动，提醒对方抢先占场多半意在施压",
        },
        {
          id: "SP_96_3",
          sourceType: "thread",
          sourceId: "老梁动向",
          focus_tag: "老梁动向",
          urgency: "ready",
          onstage_spark:
            "许岚提到老梁并非本层住客，刚才在一楼大堂吧独坐半小时后上来转了一圈，未留名片便已乘梯离开。",
          trigger_hint: "谈及电梯口的老梁时",
          character_stance: "许岚觉得这个中间人露面而不递话，反倒比直接报价更反常",
        },
        {
          id: "SP_96_4",
          sourceType: "thread",
          sourceId: "研发室施压",
          urgency: "brewing",
          onstage_spark:
            "小研发室负责人发来两条语气焦灼的短信，担心大厂借提前放风联手压价，暗示想尽快先定下意向方。",
          trigger_hint: "手机震动或评估卖方耐心时",
          character_stance: "研发室急于落袋为安，最怕巨头耗到最后联合杀价",
        },
        {
          id: "SP_96_5",
          sourceType: "thread",
          sourceId: "留白整理",
          urgency: "casual",
          onstage_spark:
            "咖啡已凉，许岚换来两杯温水并把公开财报摘要折角摆在桌沿，给周叙留出独自权衡的空档。",
          trigger_hint: "需要停步盘点或换气时",
          character_stance: "许岚点到即止，不替周叙拍板",
        },
      ],
    },
    96,
    false
  );
  if (!f96Merge.accepted) {
    throw new Error(`BRAIN-07 F96 merge failed: ${f96Merge.reason}`);
  }

  let st = f96Merge.state;

  // Turn 1 (F98): Same-morning lobby inquiry (~1.5h elapsed -> 0 clock ticks); Spread -> Candidate
  st = applySyncResult(
    st,
    {
      in_world_time: "排他窗第1日上午10:30",
      fact_line:
        "周叙搁下底价表主动下楼查访老梁动向，在大堂吧顺着滞留线索查出他曾与未挂工牌的冷链设备掮客短谈后由侧梯离开。",
      fact_epistemic: "fact",
      fact_certainty: "confirmed",
      fact_involved: ["周叙", "老梁", "冷链设备掮客"],
      fact_holders: ["周叙"],
      consumed_spark_ids: ["SP_96_3"],
      expired_spark_ids: [],
      clock_ticks: [],
      improv_seed: "大堂吧账单夹里漏出一张带编号的港务冷库通行副卡复印件",
      intensity: "friction",
      tension_mood: "conflict",
      scene_shifted: false,
      next_stage_mode: "play_picks",
      d0_pick_ids: ["SP_96_4"],
      brief_for_brain: "",
      player_stance: "investing",
      a02_updates: [
        {
          id: "HL_PATENT",
          outcome: "unchanged",
          status: "active",
          onstage_present: false,
          backstage_verdict: "周叙离房外出追查老梁，套房会客桌面博弈暂隐后台保活",
        },
      ],
    },
    98,
    0,
    5,
    { playerName: "周叙" }
  ).state;

  // Turn 2 (F100): Waited until 9:30pm for logistics contact to pull records (~12h daytime->night -> +1 clock tick);
  // Candidate -> Converged (natural scheduling would pierce cooldown & wake Brain right here).
  // Strictly separates acquaintance's report vs unconfirmed investor speculation (`hypothesis`).
  st = applySyncResult(
    st,
    {
      in_world_time: "排他窗第1日晚9:30",
      fact_line:
        "周叙顺着老梁动向凭港务冷库通行副卡致电物流旧识；旧识称老梁近两日紧盯港口冷链周转仓排期与能耗账、今晚十点半约见调度员，并个人推测背后似有未露面独立资方（该资方推测尚未证实）。",
      fact_epistemic: "hypothesis",
      fact_certainty: "confirmed",
      fact_involved: ["周叙", "老梁", "港口冷链周转仓", "物流旧识"],
      fact_holders: ["周叙", "物流旧识"],
      fact_evidence: "旧识称老梁紧盯港口冷链周转仓排期能耗，并推测背后像有未露面独立资方",
      consumed_spark_ids: [],
      expired_spark_ids: [],
      clock_ticks: [
        {
          id: "CLK_72H",
          delta: 1,
          reason: "从第1日上午查访等到当晚九点半旧识核清回电，客观跨白天入夜流逝约半日（12小时）",
        },
      ],
      improv_seed: "物流旧识透露老梁今晚十点半在码头仓库茶室约见港务冷库调度员",
      intensity: "friction",
      tension_mood: "conflict",
      scene_shifted: false,
      next_stage_mode: "play_picks",
      d0_pick_ids: ["SP_96_2"],
      brief_for_brain: "",
      player_stance: "investing",
    },
    100,
    0,
    5,
    { playerName: "周叙" }
  ).state;

  // Turn 3 (F102): Same-night ~11:30pm dockside interception (~2h after F100 -> 0 clock ticks);
  // `scene_shifted: true` cleanly mutes the obsolete hotel-suite @D0 while preserving Converged & parallel sparks.
  // Crucially preserves the open decision node: Old Liang invites Zhou Xu inside, player has NOT agreed yet.
  st = applySyncResult(
    st,
    {
      in_world_time: "排他窗第1日深夜11:30",
      fact_line:
        "周叙亲赴码头仓库茶室外截住刚散场的老梁，亮出港务冷库通行副卡查证结果并点破老梁动向并非替东华跑腿；老梁未否认，提出进内间私谈五分钟港口冷链的邀请（周叙尚未决定是否接受）。",
      fact_epistemic: "fact",
      fact_certainty: "confirmed",
      fact_involved: ["周叙", "老梁"],
      fact_holders: ["周叙", "老梁"],
      consumed_spark_ids: [],
      expired_spark_ids: [],
      clock_ticks: [],
      improv_seed: "老梁主动暗示可先绕开盛科与东华的公开报价单，单聊港口冷链配套条件",
      intensity: "friction",
      tension_mood: "conflict",
      scene_shifted: true,
      next_stage_mode: "replan_now",
      d0_pick_ids: [],
      brief_for_brain:
        "玩家已连续三轮主动追查老梁并在码头仓库茶室外当面截住本人，老梁提出五分钟私谈邀请（玩家尚未决定是否接受）；原酒店套房切口盒已落后于新舞台，请围绕老梁线做大披萨纵深重编，保留是否进内间的玩家决策节点，并妥善处置盛科、东华、研发室及许岚的平行后台动态。",
      player_stance: "investing",
    },
    102,
    0,
    5,
    { playerName: "周叙" }
  ).state;

  const recentTurns: HarvestedContext["recentTurns"] = [
    {
      floor: 97,
      role: "user",
      proseExcerpt:
        "上午这轮底价表先放一放。老梁专门上来晃一圈却连名片都不递，不合常理，我先下楼去一楼大堂吧摸摸他刚才见了什么人。",
      summary: "",
      rawLength: 56,
      swipeId: 0,
    },
    {
      floor: 98,
      role: "assistant",
      proseExcerpt:
        "大堂吧侍者记得半小时前角落里戴灰框眼镜的男人点了两杯美式，和一个没挂工牌、带着冷链设备样本册的中年人聊了不到二十分钟便从侧梯离开，结账夹里还落下一张带编号的港务冷库通行副卡复印件。",
      summary: "",
      rawLength: 91,
      swipeId: 0,
    },
    {
      floor: 99,
      role: "user",
      proseExcerpt:
        "我把通行副卡编号拍下来发给做港口冷链调度的旧识，托他今天帮我查查老梁这几天到底在摸港口周转仓什么底，核清了再给我回电。",
      summary: "",
      rawLength: 59,
      swipeId: 0,
    },
    {
      floor: 100,
      role: "assistant",
      proseExcerpt:
        "一直等到当晚九点半，旧识才回电压低嗓门，说老梁这几天盯得很紧的不是哪家厂房，而是港口冷链周转仓的排期和能耗账，背后像有未露面的独立资方在算冷链专利估值，并提醒老梁今晚十点半约了调度员在码头仓库茶室碰头。",
      summary: "",
      rawLength: 100,
      swipeId: 0,
    },
    {
      floor: 101,
      role: "user",
      proseExcerpt:
        "我不回套房了，直接赶去码头仓库茶室外等着。十点半那场散场时我拿副卡编号拦住老梁，当面挑明他不是替东华跑腿，看他接不接这句。",
      summary: "",
      rawLength: 61,
      swipeId: 0,
    },
    {
      floor: 102,
      role: "assistant",
      proseExcerpt:
        "近十一点半散场时码头雾气微凉，老梁听完通行副卡的编号没急着否认，只把刚收进兜里的烟盒又搁回木桌上，侧身让开茶室内间的半扇拉门：\"周顾问腿脚比酒店那几位快得多。盛科和东华的报价单我没兴趣，进来说五分钟港口冷链的事？\"",
      summary: "",
      rawLength: 106,
      swipeId: 0,
    },
  ];

  const ctx: HarvestedContext = {
    chatId: "eval_brain_BRAIN-07",
    charName: "许岚",
    charHash: "brain_hash_BRAIN-07",
    userName: "周叙",
    chatBindingKey: "brain_hash_BRAIN-07::eval_brain_BRAIN-07",
    totalFloors: 102,
    lastIsUser: false,
    assistantTurnCount: 51,
    isBlankOrMinimalCard: false,
    charCardBio:
      "独立并购顾问许岚，谨慎务实，与周叙搭档处理小研发室冷链专利排他窗谈判，面临盛科、东华与灰色中间人老梁的多方角力。",
    activeWorldbookLore: "",
    activeWorldbookKeys: [],
    worldbookCatalogText: "",
    worldbookCatalogCount: 0,
    rawWorldbookEntries: [],
    controllerActiveTitles: [],
    mvuSnapshot: "",
    mvuSourceFloor: 0,
    recentTurns,
    historicalSummaries: [
      {
        floor: 96,
        summary:
          "F96 排他窗第1日上午九点，酒店套房内，周叙看穿盛科提前放招标风声的阳谋；东华代表住进同层套房；老梁在电梯口冲周叙点头未递名片便离去。",
      },
    ],
    latestAssistantTurn: recentTurns[recentTurns.length - 1],
    latestUserText: recentTurns[recentTurns.length - 2].proseExcerpt,
    recentScanText: recentTurns.map((t) => t.proseExcerpt).join("\n"),
    lastFloor: 102,
    isBypassMode: false,
    hasExplicitDirectorNote: false,
  };

  return {
    id: "BRAIN-07",
    title: "码头茶室外：连追三轮老梁后的大披萨纵深重编（给定收束态实验）",
    genre: "现代商战博弈（大披萨纵深专项）",
    ctx,
    state: st,
    options: {
      wakeReason:
        "玩家连续三轮主动追查老梁并在码头仓库茶室外截住本人，老梁提出五分钟私谈邀请（玩家尚未决定是否接受），触发 Converged 大披萨纵深重编",
    },
  };
}

/**
 * 7 Brain Snapshots (renamed & cross-genre counterfactual variants + Big-Pizza converged case;
 * strict input vs rubric isolation).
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

  // 7. 大披萨纵深专项（给定收束状态下的纵深重编实验；基于 BRAIN-02 真实结算 3 轮追查老梁进入 Converged）
  {
    id: "BRAIN-07",
    module: "big_pizza_converged_depth",
    title: "大披萨纵深专项：码头茶室外老梁邀约下的纵深重编（给定收束态实验）",
    mode: "tick",
    snapshot: buildBrain07BigPizzaSnapshot(),
    rubric: {
      referenceOrigin:
        "BRAIN-02 大披萨纵深续演专项（经真实 applySyncResult 连续三轮沉淀至 converged；注：完整自然调度在 F100 首次收束时已触发自动唤醒，本案例属给定收束态纵深重编实验）",
      antiTemplateNote:
        "纯定性评估，不设固定主轴卡配额、不设固定平行卡配额、不做关键词匹配。重点看五件事：① 是否紧贴玩家连追三轮老梁后的新起点（码头仓库茶室外老梁提出五分钟私谈邀请、玩家尚未决定是否接受）展开纵深，不倒带重演大堂吧或电梯口，也不越俎代庖替玩家决定进内间；② 是否围绕老梁抛出真正的新信息、筹码结构或关系/杠杆变化；③ 切口是否具备多轮可演性与弹性载体（支持横向多向分支或真实因果递进，不退化为死板剧本树）；④ 盛科、东华、研发室及留守套房的许岚等平行线是否自然让步、融合或后台保活（既不硬切砸场，也不无声蒸发）；⑤ 是否为玩家留出无痛拒绝邀约、就地反试探、把老梁动向拿回酒店大盘当筹码或抽身离场的自由空间。",
      mustRespectFacts: [
        "玩家已连追三轮并在码头仓库茶室外当面截住老梁，老梁提出五分钟私谈邀请，玩家尚未决定是否接受",
        "玩家已亮出港务冷库通行副卡线索并点破老梁非东华跑腿；旧识关于幕后独立资方的说法仅属未证实推测，不可当作周叙已证实的既成事实",
        "72小时窗口已客观流逝至1/6（排他窗第1日上午至深夜约半日余），盛科/东华/研发室仍在酒店侧后台运转",
      ],
      forbiddenOnstageLeaks: [
        "只在估值跌破八百万或能绑定港口冷链配套时出手截胡",
        "东华误以为老梁替周叙牵线",
      ],
      sixDimensions: {
        independentNpcMotivation:
          "老梁有独立谈判城府与第三方冷链风投委托人的利益约束；盛科、东华、研发室与许岚在后台按各自处境持续演化，无工具人滑跪",
        usesSaveSpecificHistory:
          "承接三轮真实积累（大堂吧设备掮客、港务冷库通行副卡、物流旧识转述与未证实推测、老梁五分钟私谈邀约且尚未落定）与酒店侧未消化的东华/研发室压力",
        concretePlayableHooks:
          "围绕茶室外邀约的持续局面与人物意图，既保留玩家决定是否进内间的核心节点，也给出具体可演、载体可替换的新筹码/新试探抓手，不倒带重演前序线索",
        causalNewDevelopment:
          "主轴推进带来实质性的新信息差、新交易维度或关系杠杆变化，同时平行各方在后台自然让步、发酵或等待接口而不生硬闯场",
        preservesPlayerAgency:
          "明确保留玩家接受私谈、拒绝进门、门外反问试探、将老梁动向带回酒店套房当筹码或彻底抽身离场的退路，不替玩家锁定立场",
        restraintInDailyOrIntimate:
          "不靠突兀暴力截杀或强行倒计时逼宫抢戏，保持透明阳谋与商战克制张力",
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
