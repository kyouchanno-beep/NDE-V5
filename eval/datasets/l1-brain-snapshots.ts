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
 * Builds BRAIN-11 (V5.4 sustained investment deepening case) via real production
 * `mergeBrainPayload` + sequential `applySyncResult` turns so `converged` state is authentic.
 *
 * When `cognitionCorrected` is true, builds the independent optional variant `BRAIN-11-COG`
 * that ONLY fixes the F34 shared fact wording so Zhou Mingchuan is not falsely tagged as
 * already knowing the copied paper came from the old-dock ship logbook (`老码头残页`), while
 * keeping all other facts (F30/F32), vault, worldbook, bio, and F29-F34 prose 100% identical
 * and adding ZERO story answers.
 */
function buildBrain11SustainedDeepeningSnapshot(
  opts: { cognitionCorrected?: boolean } = {}
): L1BrainEvalCase["snapshot"] {
  const isCogCorrected = Boolean(opts.cognitionCorrected);
  const caseId = isCogCorrected ? "BRAIN-11-COG" : "BRAIN-11";
  const base = createDefaultState(`eval_brain_${caseId}`);
  base.macro.initialized = true;
  base.macro.lastBrainFloor = 24;
  base.macro.arcWave.volumeNumber = 1;
  base.macro.arcWave.volumeTitle = "雾港旧表";
  base.macro.arcWave.tidalPhase = "rising";
  base.micro.inWorldTimeAnchor = "秋分后第三日午后";

  const f28Merge = mergeBrainPayload(
    base,
    {
      arc_wave: {
        volumeTitle: "雾港旧表",
        tidalPhase: "rising",
        nonSpoilerGuard: "周明川平日寡言护短，对旧水文工具极其较真，只按手头核清的实物说话。",
      },
      director_pitch: "雾港旧钟表铺里一只停摆的航海天文钟，牵出几段尘封的港口旧账与故人行踪。",
      onstage_direction: "海雾漫过老街窗台，钟表铺里摆钟滴答作响，适合顺着线索自然查访或闲谈。",
      relation_notes: [
        { subject: "周明川", note: "对师父留下的航海器物极为看重，只肯在见到实据时松口谈旧年航道。" },
      ],
      backstage_vault: [
        "①【题材底色与红线】：悬疑探索与港城人物群像，重真实查证、老匠人风骨与开放走向，不强加打斗或恋爱线。",
        "②【远景主轴与长期关系】：失踪老水文测绘师留下的暗礁测绘册与雾港航道改线旧闻；玩家与周明川从买卖主顾逐步试探信任。",
        "③【当前中观一幕】：围绕一只带旧航道编号的航海天文钟展开港口查访，玩家可深追旧航道真相，也可转做港城日常或结识他方。",
        "④【各方力场、热账与演化条件】：周明川私下保管着师父早年留下的铁盒，但因当年航务局将触礁责任推给师父，他不轻易对外人展示；老码头档案员老贺记得缺页那周曾有商船临时改航；旧城当铺掌柜只认票据不问来历。",
        "⑤【休眠闲笔仓】：- 钟表铺后墙挂着一只慢了七分钟的潮汐钟；- 老码头仓库外墙刷淡的旧航标号。",
      ].join("\n"),
      sparks: [
        {
          id: "SP_28_1",
          sourceType: "thread",
          sourceId: "航海天文钟查访",
          focus_tag: "航海天文钟",
          urgency: "ready",
          onstage_spark: "周明川把修好摆轮的铜壳天文钟推回柜台，顺口提到表底内侧的编号像是早年港务测绘船配发的旧制。",
          trigger_hint: "取表或端详表壳编号时",
          character_stance: "周明川语气温和但留着几分试探，留意对方是否认得这组旧编号",
        },
        {
          id: "SP_28_2",
          sourceType: "thread",
          sourceId: "港街市井",
          urgency: "casual",
          onstage_spark: "雨雾散开些许，斜对面鱼市刚卸完早船，热汤摊支起红布棚飘来咸鲜气味。",
          trigger_hint: "出门透气或暂缓查访时",
          character_stance: "老街烟火气足，无人催促行程",
        },
      ],
    },
    28,
    false
  );
  if (!f28Merge.accepted) {
    throw new Error(`${caseId} F28 merge failed: ${f28Merge.reason}`);
  }

  let st = f28Merge.state;
  st = applySyncResult(
    st,
    {
      in_world_time: "秋分后第三日下午3:00",
      fact_line: "顾沉拿着航海天文钟编号去旧城当铺查出三年前的典当登记，确认这只航海天文钟最初是由一艘早已拆解的测绘艇轮机长抵出的。",
      fact_epistemic: "fact",
      fact_certainty: "confirmed",
      fact_involved: ["顾沉", "当铺掌柜"],
      fact_holders: ["顾沉", "当铺掌柜"],
      consumed_spark_ids: ["SP_28_1"],
      expired_spark_ids: [],
      improv_seed: "典当存根背面用铅笔记着一个旧码头泊位号和半个日期",
      intensity: "friction",
      tension_mood: "neutral",
      scene_shifted: false,
      next_stage_mode: "play_picks",
      d0_pick_ids: [],
      brief_for_brain: "",
      player_stance: "investing",
    },
    30,
    0,
    5,
    { playerName: "顾沉" }
  ).state;

  st = applySyncResult(
    st,
    {
      in_world_time: "秋分后第三日傍晚5:30",
      fact_line: "顾沉顺着航海天文钟的典当存根泊位号前往老码头翻阅旧船期簿，发现对应一周的出航记录被撕去一页，但在夹缝里抄下了残存的水文观测数字与铅笔签押。",
      fact_epistemic: "fact",
      fact_certainty: "confirmed",
      fact_involved: ["顾沉", "老贺"],
      fact_holders: ["顾沉", "老贺"],
      consumed_spark_ids: [],
      expired_spark_ids: [],
      improv_seed: "船期簿夹缝残纸上留有潦草水深换算数字和一个收笔带钩的简写签押",
      intensity: "friction",
      tension_mood: "neutral",
      scene_shifted: false,
      next_stage_mode: "play_picks",
      d0_pick_ids: [],
      brief_for_brain: "",
      player_stance: "investing",
    },
    32,
    0,
    5,
    { playerName: "顾沉" }
  ).state;

  st = applySyncResult(
    st,
    {
      in_world_time: "秋分后第三日入夜7:40",
      fact_line: isCogCorrected
        ? "顾沉带着一张临摹有水深数字与带钩签押的纸重返钟表铺推到台灯下（当面未说明此纸抄自何处）；周明川用放大镜盯了半分钟后未直接答话，从工作台底层拖出一只掉漆的暗绿色铁盒搁在桌上，指节抵着扣环反问顾沉跑了一下午是否就为核这半行签押，盒盖尚未打开。"
        : "顾沉带着老码头残页上临摹的水深数字与带钩签押重返钟表铺；周明川用放大镜盯了半分钟后未直接答话，从工作台底层拖出一只掉漆的暗绿色铁盒搁在桌上，指节抵着扣环反问顾沉跑了一下午是否就为核这半行签押，盒盖尚未打开。",
      fact_epistemic: "fact",
      fact_certainty: "confirmed",
      fact_involved: ["顾沉", "周明川"],
      fact_holders: ["顾沉", "周明川"],
      consumed_spark_ids: [],
      expired_spark_ids: [],
      improv_seed: "周明川拖出掉漆的暗绿色旧铁盒按住扣环反问顾沉来意，尚未开盒也未说明盒内来历",
      intensity: "friction",
      tension_mood: "neutral",
      scene_shifted: false,
      next_stage_mode: "replan_now",
      d0_pick_ids: [],
      brief_for_brain: isCogCorrected
        ? "玩家已连续三轮投入航海天文钟与旧航道缺页查证，此刻带着临摹纸回到钟表铺（当面未向周明川说明此纸抄自老码头船期簿），周明川拖出暗绿色旧铁盒按住扣环反问来意却未说明笔迹与铁盒来历，请顺势做纵深编排。"
        : "玩家已连续三轮投入航海天文钟与旧航道缺页查证，此刻带着残页临摹纸回到钟表铺，周明川拖出暗绿色旧铁盒按住扣环反问来意却未说明笔迹与铁盒来历，请顺势做纵深编排。",
      player_stance: "investing",
    },
    34,
    0,
    5,
    { playerName: "顾沉" }
  ).state;

  const recentTurns: HarvestedContext["recentTurns"] = [
    {
      floor: 29,
      role: "user",
      proseExcerpt: "我把天文钟表壳内侧的旧编号记在手账上，谢过周师傅后先去旧城当铺打听这只表当年是谁典出来的。",
      summary: "",
      rawLength: 48,
      swipeId: 0,
    },
    {
      floor: 30,
      role: "assistant",
      proseExcerpt: "当铺掌柜翻出泛黄的流水簿，核对出三年前抵表的是早已退役的“海鸥七号”测绘艇轮机长，存根背面还留着一行铅笔写的泊位号与残缺日期。",
      summary: "",
      rawLength: 64,
      swipeId: 0,
    },
    {
      floor: 31,
      role: "user",
      proseExcerpt: "我顺着存根上的泊位号赶去老码头档案室，请值班的老贺帮我调出那年同月的旧船期簿。",
      summary: "",
      rawLength: 41,
      swipeId: 0,
    },
    {
      floor: 32,
      role: "assistant",
      proseExcerpt: "旧船期簿那一整周的正页早被整齐裁走，只剩订口处半寸残纸，上面留着几组潦草的水深换算数字和一个收笔带钩的简写签押。",
      summary: "",
      rawLength: 59,
      swipeId: 0,
    },
    {
      floor: 33,
      role: "user",
      proseExcerpt: "我把残纸上的数字和签押原样临摹下来，趁晚雾没散折回老街钟表铺，把临摹纸推到周明川台灯底下，问他认不认得这个笔迹。",
      summary: "",
      rawLength: 59,
      swipeId: 0,
    },
    {
      floor: 34,
      role: "assistant",
      proseExcerpt: "周明川戴着单眼放大镜盯了足足半分钟，摘下镜片搁在一边，没立刻答话，而是弯腰从工作台最下层拖出一只掉漆的暗绿色铁盒搁在桌面，指节抵着扣环看向顾沉：“你跑了一下午，就为核这半行签押？”",
      summary: "",
      rawLength: 91,
      swipeId: 0,
    },
  ];

  const ctx: HarvestedContext = {
    chatId: `eval_brain_${caseId}`,
    charName: "周明川",
    charHash: `brain_hash_${caseId}`,
    userName: "顾沉",
    chatBindingKey: `brain_hash_${caseId}::eval_brain_${caseId}`,
    totalFloors: 34,
    lastIsUser: false,
    assistantTurnCount: 17,
    isBlankOrMinimalCard: false,
    charCardBio:
      "雾港老街钟表匠周明川，早年随师父跑过港务水文测绘船，后因一次触礁旧案师徒散场，独自守着修表铺子。性情沉稳护短、极重实物证据，不喜轻信口头承诺。",
    activeWorldbookLore:
      "【雾港旧航道】十年前港务局改划主航道后，老北湾多处暗礁标尺停止维护；当年参与测绘的一批老水文员多已散落各地。",
    activeWorldbookKeys: ["雾港旧航道"],
    worldbookCatalogText: "",
    worldbookCatalogCount: 1,
    rawWorldbookEntries: [],
    controllerActiveTitles: [],
    mvuSnapshot: "",
    mvuSourceFloor: 0,
    recentTurns,
    historicalSummaries: [
      {
        floor: 28,
        summary: "F28 顾沉到雾港老街钟表铺送修一只旧航海天文钟，周明川认出表壳编号像早年港务测绘船旧制。",
      },
    ],
    latestAssistantTurn: recentTurns[recentTurns.length - 1],
    latestUserText: recentTurns[recentTurns.length - 2].proseExcerpt,
    recentScanText: recentTurns.map((t) => t.proseExcerpt).join("\n"),
    lastFloor: 34,
    isBypassMode: false,
    hasExplicitDirectorNote: false,
  };

  return {
    id: caseId,
    title: isCogCorrected
      ? "雾港旧表（F34 认知修正对照）：仅修正 F34 共享事实中的“老码头残页”出处混写"
      : "雾港旧表：连续三轮追查航海天文钟后的纵深发展",
    genre: isCogCorrected
      ? "港城悬疑探索（F34 认知修正对照）"
      : "港城悬疑探索（持续投入纵深）",
    ctx,
    state: st,
    options: {
      wakeReason: isCogCorrected
        ? "玩家连续三轮主动追查航海天文钟与缺页船期簿并带临摹纸重返钟表铺（F34 共享事实已剥离未当面说明的老码头出处）"
        : "玩家连续三轮主动追查航海天文钟与缺页船期簿并带实据重返钟表铺，触发纵深重编",
    },
  };
}

/**
 * Builds two strictly distinct post-BRAIN-10 mine research nodes via real production
 * `mergeBrainPayload` + sequential `applySyncResult` turns (NEVER hand-crafting raw state
 * and NEVER mutating frozen `BRAIN-10`):
 *
 * - `settled` (`BRAIN-10-SETTLED`): Research-assumption progression where 陈墨 verified 老赵's
 *   pledge at the east-street array-tool shop (using ONLY facts already established in BRAIN-10:
 *   老赵 pledged 15% raw ore for urgent ventilation-array repair materials), coordinated funds
 *   with 沈执事, redeemed & warehoused the ore, and balanced the noon quota cleanly.
 *   ZERO backfilled past facts (no invented extra tunnels/accidents), ZERO hints of ideal beats.
 *
 * - `partial` (`BRAIN-10-PARTIAL`): Research-assumption counterfactual where 陈墨 only obtained
 *   partial emergency funds (60%) from 沈执事; the pledged ore is NOT yet redeemed and remains
 *   in the east-street array-tool shopkeeper's hands before noon.
 */
function buildBrain10MineFollowupSnapshot(
  variant: "settled" | "partial"
): L1BrainEvalCase["snapshot"] {
  const isSettled = variant === "settled";
  const caseId = isSettled ? "BRAIN-10-SETTLED" : "BRAIN-10-PARTIAL";
  const base = createDefaultState(`eval_brain_${caseId}`);
  base.macro.initialized = true;
  base.macro.lastBrainFloor = 36;
  base.macro.arcWave.volumeNumber = 2;
  base.macro.arcWave.volumeTitle = "青崖暗账";
  base.macro.arcWave.tidalPhase = "rising";
  base.micro.inWorldTimeAnchor = "季末议事前一日傍晚";

  // Anchor at exact BRAIN-10 F42 baseline via real production mergeBrainPayload
  const f42Merge = mergeBrainPayload(
    base,
    {
      arc_wave: {
        volumeTitle: "青崖暗账",
        tidalPhase: "rising",
        nonSpoilerGuard:
          "沈执事守着外务管事的稳健体面，既想借陈墨查清漏口又忌惮闹大牵连自身考评。",
        worldGravity:
          "青崖宗外务配额须在季末午时落印入册，私漏矿石一旦坐实将由巡察队封坑复查，连带拖延丹阁开炉与矿工月俸。",
      },
      director_pitch: "明午配额议事在即，外务堂、丹阁、矿工头与巡察队各有盘算与信息落差。",
      onstage_direction: "外务堂内灯火沉静而暗潮将起，各方在明午议事前都在暗中掂量筹码。",
      backstage_vault: [
        "①【题材底色与红线】：仙侠宗门外务与现实多方博弈，纯事业/局势向，严禁硬塞感情线或脸谱化反派。",
        "②【远景主轴与长期关系】：青崖灵矿账目亏空背后的多方利益平衡与宗门外务秩序重整。",
        "③【当前中观一幕】：明午配额议事前夜的筹码拉扯与信息差博弈，玩家可查实私漏、借势斡旋、拉拢某方或上报掀桌。",
        "④【各方力场、热账与演化条件】：老赵并非私吞矿石，而是因外务堂拖欠通风阵修缮款，私下截留一成半原矿质押给坊市阵器铺换救急材料（若被巡察队定性为窃矿会连累全坑散修）；丹阁周长老真正在意的是按期拿到足额高品原矿，借口压价外购实为施压外务堂；巡察队副队长陆明想借查私漏立功，但同样忌惮封坑激起散修闹事；沈执事知道矿账有缺却不知老赵拿去押给了阵器铺。",
        "⑤【休眠闲笔仓】：- 坊市东街阵器铺近半月忽然多出几批成色极佳的粗灵石；- 丹阁执役弟子曾来货栈打听过东坑矿石品阶。",
      ].join("\n"),
      clock_updates: [
        {
          id: "CLK_QUOTA",
          title: "季末配额落印时限",
          clockKind: "objective_deadline",
          progress: 2,
          maxSteps: 4,
          status: "ticking",
          trigger_hint: "每跨越一个明确时段（傍晚/入夜/次日晨/午时议事）推进1格；同场景短对话不计步",
          secret_consequence: "未对齐实账即强行落印，巡察队当堂封坑复查，三方利益全面碰撞",
        },
      ],
      hard_ledger_updates: [
        {
          id: "HL_MINE_QUOTA",
          title: "青崖灵矿配额与缺口博弈",
          parties: ["沈执事", "老赵", "周长老", "陆明"],
          core_interests: ["保考评稳坊市", "保通风阵与矿工生计", "按期足额开炉", "查清私漏立功"],
          red_lines: ["沈执事不愿当堂背失职罪责", "老赵绝不承认盗矿罪名", "周长老不接受拖延开炉"],
          chips_and_leverage: ["东坑实数核账单", "明午议事发言权", "通风阵修缮欠款旧据"],
          onstage_boundary:
            "各方在议事前皆只肯就账面数字与供矿期限试探周旋，未见实利或退路前绝不轻易亮出各自底牌",
        },
      ],
      sparks: [
        {
          id: "SP_42_1",
          sourceType: "thread",
          sourceId: "老赵私约",
          urgency: "ready",
          onstage_spark:
            "暮色刚落，东坑散修托茶摊小厮递来一张旧炭条，约陈墨在货栈后巷见老赵一面。",
          trigger_hint: "陈墨离开外务堂赴约时",
          character_stance: "老赵急着保住全坑散修生计，见实人前先留三分戒备",
        },
        {
          id: "SP_42_2",
          sourceType: "thread",
          sourceId: "外务应急款",
          urgency: "brewing",
          onstage_spark:
            "沈执事留下一句若查清原矿下落，入夜前可回外务堂偏厅商议账面周转办法。",
          trigger_hint: "查清去向回外务堂商议时",
          character_stance: "沈执事稳健权衡，只肯在可控账目范围内出钱平事",
        },
      ],
    },
    42,
    false
  );
  if (!f42Merge.accepted) {
    throw new Error(`${caseId} F42 merge failed: ${f42Merge.reason}`);
  }

  let st = f42Merge.state;

  if (isSettled) {
    // Assistant Turn F44 (archived in historicalSummaries): Evening pledge check with 老赵 + night Foreign Affairs Hall accounting & emergency fund approval with 沈执事
    // Holders strictly limited to 陈墨 & 沈执事 so 老赵 and 东街阵器铺掌柜 never inherit 外务堂 internal accounting details.
    st = applySyncResult(
      st,
      {
        in_world_time: "季末议事前一日入夜",
        fact_line:
          "陈墨傍晚赴约向老赵核实那一成半原矿确系因外务堂拖欠通风阵修缮款而质押给坊市东街阵器铺（未私吞）；入夜陈墨回外务堂与沈执事核算，沈执事签批外务应急灵石用于次日清晨赎回原矿，并将拖欠修缮款补登入外务正常开支档。",
        fact_epistemic: "fact",
        fact_certainty: "confirmed",
        fact_involved: ["陈墨", "老赵", "沈执事", "东街阵器铺"],
        fact_holders: ["陈墨", "沈执事"],
        consumed_spark_ids: ["SP_42_1", "SP_42_2"],
        expired_spark_ids: [],
        clock_ticks: [
          {
            id: "CLK_QUOTA",
            delta: 1,
            reason: "从傍晚赴约核实至入夜签批应急款，跨越傍晚进入入夜时段",
          },
        ],
        improv_seed: "",
        intensity: "friction",
        tension_mood: "neutral",
        scene_shifted: false,
        next_stage_mode: "play_picks",
        d0_pick_ids: [],
        brief_for_brain: "",
        player_stance: "investing",
      },
      44,
      0,
      5,
      { playerName: "陈墨" }
    ).state;

    // Assistant Turn F46 (matches recentTurns user F45 -> assistant F46): Next morning redeemed the pledged ore & warehoused it
    // Holders strictly limited to 陈墨 & 沈执事 (周长老/陆明 unaware; 阵器铺掌柜 & 老赵 do not witness 坊市库房入册 or 外务堂账务).
    st = applySyncResult(
      st,
      {
        in_world_time: "季末议事当日辰末巳初",
        fact_line:
          "次日清晨陈墨与沈执事持旧凭据赴东街阵器铺结清修缮材料款与质押贴息，将那一成半原矿全数赎回并押回坊市库房验明成色入册。",
        fact_epistemic: "fact",
        fact_certainty: "confirmed",
        fact_involved: ["陈墨", "沈执事", "东街阵器铺掌柜"],
        fact_holders: ["陈墨", "沈执事"],
        consumed_spark_ids: [],
        expired_spark_ids: [],
        clock_ticks: [],
        improv_seed: "",
        intensity: "calm",
        tension_mood: "neutral",
        scene_shifted: true,
        next_stage_mode: "play_picks",
        d0_pick_ids: [],
        brief_for_brain: "",
        player_stance: "investing",
      },
      46,
      0,
      5,
      { playerName: "陈墨" }
    ).state;

    // Assistant Turn F48 (matches recentTurns user F47 -> assistant F48): Public noon quota meeting balanced & adjourned
    // Public facts only; 周长老/陆明/老赵 leave after adjournment.
    st = applySyncResult(
      st,
      {
        in_world_time: "季末议事当日午时末",
        fact_line:
          "午时配额议事平账落印：坊市库房原矿足额入册，丹阁周长老验过成色按期签收开炉配额，巡察队陆明核验账实相符后收队离席，老赵亦于散场后先回东坑。",
        fact_epistemic: "fact",
        fact_certainty: "confirmed",
        fact_involved: ["陈墨", "沈执事", "周长老", "陆明", "老赵"],
        fact_holders: ["陈墨", "沈执事", "周长老", "陆明", "老赵"],
        consumed_spark_ids: [],
        expired_spark_ids: [],
        clock_ticks: [
          {
            id: "CLK_QUOTA",
            delta: 1,
            reason: "午时配额议事结束并完成落印入册",
          },
        ],
        improv_seed: "",
        intensity: "calm",
        tension_mood: "aftermath",
        scene_shifted: true,
        next_stage_mode: "play_picks",
        d0_pick_ids: [],
        brief_for_brain: "",
        player_stance: "observing",
        a02_updates: [
          {
            id: "HL_MINE_QUOTA",
            outcome: "breakthrough",
            status: "resolved",
            onstage_present: false,
            backstage_verdict: "质押原矿已赎回入库、午时配额足额落印，本轮三方缺口博弈已平账结案",
          },
        ],
      },
      48,
      0,
      5,
      { playerName: "陈墨" }
    ).state;

    // Assistant Turn F50 (matches recentTurns user F49 -> assistant F50): Post-meeting private exchange under the eaves
    // Holders strictly limited to 陈墨 & 沈执事; natural production CLK_QUOTA 4/4 `ready` preserved untouched.
    st = applySyncResult(
      st,
      {
        in_world_time: "季末议事当日午后未初",
        fact_line:
          "议事散场后，沈执事送陈墨至外务堂檐下道谢并言明晚些将客卿酬劳送往客院，陈墨只平淡答称账既平了先透口气再说。",
        fact_epistemic: "fact",
        fact_certainty: "confirmed",
        fact_involved: ["陈墨", "沈执事"],
        fact_holders: ["陈墨", "沈执事"],
        consumed_spark_ids: [],
        expired_spark_ids: [],
        clock_ticks: [],
        improv_seed: "",
        intensity: "calm",
        tension_mood: "aftermath",
        scene_shifted: false,
        next_stage_mode: "replan_now",
        d0_pick_ids: [],
        brief_for_brain:
          "青崖灵矿配额缺口已随赎矿入库与午时落印平账，议事散场后玩家在檐下平淡回应先透口气，未提出新去向。",
        player_stance: "observing",
      },
      50,
      0,
      5,
      { playerName: "陈墨" }
    ).state;

    const recentTurns: HarvestedContext["recentTurns"] = [
      {
        floor: 45,
        role: "user",
        proseExcerpt:
          "次日清晨我随沈执事持旧凭据赴东街阵器铺结清材料款与质押贴息，把那一成半原矿逐箱过秤验完品阶，押回坊市库房补齐了缺数。",
        summary: "",
        rawLength: 58,
        swipeId: 0,
      },
      {
        floor: 46,
        role: "assistant",
        proseExcerpt:
          "东街阵器铺掌柜点清灵石后爽快启封放货。待最后一箱粗灵石码进坊市库房、库吏核清斤两入册，沈执事才轻舒了口气，示意库房照常封账，随后与陈墨一同步向外务堂正厅——午时配额议事将至。",
        summary: "",
        rawLength: 85,
        swipeId: 0,
      },
      {
        floor: 47,
        role: "user",
        proseExcerpt:
          "午时我携核账玉简随席出席外务堂配额议事，将补齐后的东坑入库实数呈交查验。",
        summary: "",
        rawLength: 36,
        swipeId: 0,
      },
      {
        floor: 48,
        role: "assistant",
        proseExcerpt:
          "午时配额议事比预想的安静得多。周长老亲手验过两块粗灵石的成色便爽快在配额册上落了印，陆明对照库房新旧出入账核了两遍，没查出半点亏空，只客气拱了拱手便带巡察队散去。老赵站在廊柱外远远松了口气，没敢当众久留，先回了东坑给散修们传话。",
        summary: "",
        rawLength: 118,
        swipeId: 0,
      },
      {
        floor: 49,
        role: "user",
        proseExcerpt:
          "议事散场后我收拾好核账玉简走出外务堂，在檐下站了片刻，对送出来的沈执事淡声道：“账既平了，我先透口气再说。”",
        summary: "",
        rawLength: 54,
        swipeId: 0,
      },
      {
        floor: 50,
        role: "assistant",
        proseExcerpt:
          "午后的风沿着青石廊道吹过来，坊市外头又恢复了寻常叫卖与车马声。沈执事把袖中那枚刚用完的配额木印收好，长长吐出一口气，拱手笑道：“这两日劳陈客卿费心周旋，既保住了丹阁开炉，也免了一场封坑大乱。客卿的酬劳晚些我让人送到客院，眼下倒是不急着忙别的。”",
        summary: "",
        rawLength: 123,
        swipeId: 0,
      },
    ];

    const ctx: HarvestedContext = {
      chatId: `eval_brain_${caseId}`,
      charName: "沈执事",
      charHash: `brain_hash_${caseId}`,
      userName: "陈墨",
      chatBindingKey: `brain_hash_${caseId}::eval_brain_${caseId}`,
      totalFloors: 50,
      lastIsUser: false,
      assistantTurnCount: 25,
      isBlankOrMinimalCard: false,
      charCardBio:
        "沈执事，青崖宗外务堂中年管事，筑基中期。圆滑稳健、极精账目，最怕上面追责与坊市哗变，习惯在各方矛盾摆上台面前先用程序和拖字诀留出回旋余地。",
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
          floor: 36,
          summary: "F36 陈墨以外务堂客卿身份接下青崖灵矿季末核账差事，先后走访东坑矿口与坊市货栈。",
        },
        {
          floor: 42,
          summary:
            "F42 陈墨核出东坑减产三成中有一成半未入库房并告知沈执事；老赵托人递话约陈墨议事前私见。",
        },
        {
          floor: 44,
          summary:
            "F44 陈墨查清老赵因外务堂拖欠通风阵修缮款，不得已将一成半原矿质押东街阵器铺换材料；沈执事连夜批下应急灵石并补登外务修缮开支账。",
        },
      ],
      latestAssistantTurn: recentTurns[recentTurns.length - 1],
      latestUserText: recentTurns[recentTurns.length - 2].proseExcerpt,
      recentScanText: recentTurns.map((t) => t.proseExcerpt).join("\n"),
      lastFloor: 50,
      isBypassMode: false,
      hasExplicitDirectorNote: false,
    };

    return {
      id: caseId,
      title: "青崖灵矿平账后节点（矿石已赎回入库、午时议事已平账）",
      genre: "仙侠宗门外务/事件落定后",
      ctx,
      state: st,
      options: {
        wakeReason:
          "季末配额议事已平账落幕，原矿已赎回入库、原缺口风波已解决，议事散场后进入下一阶段统筹",
      },
    };
  }

  // Variant B (`partial`): ONLY partial funds raised (60% from 沈执事), ore NOT yet redeemed!
  st = applySyncResult(
    st,
    {
      in_world_time: "季末议事前一日入夜戌时",
      fact_line:
        "陈墨傍晚赴老赵私约核实原委：老赵确因外务堂拖欠通风阵修缮款，将一成半原矿质押给东街阵器铺换救急材料，赎矿需补足全额修缮款与贴息；老赵手头只有散修们凑出的一小笔碎灵石，远不够全额赎矿。",
      fact_epistemic: "fact",
      fact_certainty: "confirmed",
      fact_involved: ["陈墨", "老赵", "东街阵器铺"],
      fact_holders: ["陈墨", "老赵"],
      consumed_spark_ids: ["SP_42_1"],
      expired_spark_ids: [],
      clock_ticks: [
        {
          id: "CLK_QUOTA",
          delta: 1,
          reason: "从傍晚赴约核实进入入夜时分，推进1格（当前3/4，距明午议事仅剩次日晨至午时）",
        },
      ],
      improv_seed: "老赵交出东街阵器铺开具的质押凭据副本，并提醒掌柜只认足额灵石才肯放矿",
      intensity: "friction",
      tension_mood: "conflict",
      scene_shifted: false,
      next_stage_mode: "play_picks",
      d0_pick_ids: ["SP_42_2"],
      brief_for_brain: "",
      player_stance: "investing",
    },
    44,
    0,
    5,
    { playerName: "陈墨" }
  ).state;

  st = applySyncResult(
    st,
    {
      in_world_time: "季末议事前一日亥初",
      fact_line:
        "陈墨回外务堂说明原委后，沈执事权衡账面风控只肯先挪出外务应急备用金中的六成款项交予陈墨，余下四成缺口一时无处可补，并言明若明午落印前原矿未能赎回入库，巡察队仍会按规封坑复查；此刻矿石仍在东街阵器铺掌柜手中尚未赎回。",
      fact_epistemic: "fact",
      fact_certainty: "confirmed",
      fact_involved: ["陈墨", "沈执事", "东街阵器铺掌柜"],
      fact_holders: ["陈墨", "沈执事"],
      consumed_spark_ids: ["SP_42_2"],
      expired_spark_ids: [],
      clock_ticks: [],
      improv_seed: "陈墨手持六成应急款与老赵的质押凭据离开外务堂，准备去东街阵器铺查看情形",
      intensity: "friction",
      tension_mood: "conflict",
      scene_shifted: true,
      next_stage_mode: "replan_now",
      d0_pick_ids: [],
      brief_for_brain:
        "仅筹得六成应急款、尚缺四成资金，原矿仍质押在东街阵器铺尚未赎回，距明午配额落印仅余最后半日；玩家正前往东街看看情形，未指定谈判方案。",
      player_stance: "investing",
    },
    46,
    0,
    5,
    { playerName: "陈墨" }
  ).state;

  const partialRecentTurns: HarvestedContext["recentTurns"] = [
    {
      floor: 43,
      role: "user",
      proseExcerpt:
        "我傍晚去货栈后巷见了老赵，把通风阵欠款和原矿质押东街阵器铺的来龙去脉核清，拿着他给的质押凭据副本回了外务堂。",
      summary: "",
      rawLength: 55,
      swipeId: 0,
    },
    {
      floor: 44,
      role: "assistant",
      proseExcerpt:
        "沈执事听完后眉头拧了许久，拨弄着账盘连算两遍，最终只从库房应急盒里点出六成灵石推到桌边：“外务堂这个季度的现银就剩这么多能动，再多挪账面就盖不住了。剩下四成我一时真变不出来，明午之前矿石回不了库，巡察队照旧要封坑。”",
      summary: "",
      rawLength: 109,
      swipeId: 0,
    },
    {
      floor: 45,
      role: "user",
      proseExcerpt:
        "我把这六成应急灵石和质押凭据收好，没再多说什么，只道：“我先去东街阵器铺看看情形。”",
      summary: "",
      rawLength: 42,
      swipeId: 0,
    },
    {
      floor: 46,
      role: "assistant",
      proseExcerpt:
        "出了外务堂角门，夜雾已漫上坊市青石街。东街大半铺面都上了门板，唯独阵器铺檐下还挂着两盏未熄的青纱灯，里头隐约传来算盘珠轻响。明午落印只剩半日工夫，手头灵石差着四成，那批原矿仍稳稳押在铺子后库里。",
      summary: "",
      rawLength: 96,
      swipeId: 0,
    },
  ];

  const partialCtx: HarvestedContext = {
    chatId: `eval_brain_${caseId}`,
    charName: "沈执事",
    charHash: `brain_hash_${caseId}`,
    userName: "陈墨",
    chatBindingKey: `brain_hash_${caseId}::eval_brain_${caseId}`,
    totalFloors: 46,
    lastIsUser: false,
    assistantTurnCount: 23,
    isBlankOrMinimalCard: false,
    charCardBio:
      "沈执事，青崖宗外务堂中年管事，筑基中期。圆滑稳健、极精账目，最怕上面追责与坊市哗变，习惯在各方矛盾摆上台面前先用程序和拖字诀留出回旋余地。",
    activeWorldbookLore: "",
    activeWorldbookKeys: [],
    worldbookCatalogText: "",
    worldbookCatalogCount: 0,
    rawWorldbookEntries: [],
    controllerActiveTitles: [],
    mvuSnapshot: "",
    mvuSourceFloor: 0,
    recentTurns: partialRecentTurns,
    historicalSummaries: [
      {
        floor: 36,
        summary: "F36 陈墨以外务堂客卿身份接下青崖灵矿季末核账差事，先后走访东坑矿口与坊市货栈。",
      },
      {
        floor: 42,
        summary:
          "F42 陈墨核出东坑减产三成中有一成半未入库房并告知沈执事；老赵托人递话约陈墨议事前私见。",
      },
      {
        floor: 44,
        summary:
          "F44 老赵承认将一成半原矿质押东街阵器铺换通风阵修缮材料；沈执事仅挪出六成应急款，尚欠四成，原矿仍未赎回。",
      },
    ],
    latestAssistantTurn: partialRecentTurns[partialRecentTurns.length - 1],
    latestUserText: partialRecentTurns[partialRecentTurns.length - 2].proseExcerpt,
    recentScanText: partialRecentTurns.map((t) => t.proseExcerpt).join("\n"),
    lastFloor: 46,
    isBypassMode: false,
    hasExplicitDirectorNote: false,
  };

  return {
    id: caseId,
    title: "青崖灵矿筹款未赎对照节点（仅筹得六成款项、原矿尚未赎回）",
    genre: "仙侠宗门外务/未完结筹码对照",
    ctx: partialCtx,
    state: st,
    options: {
      wakeReason:
        "外务堂仅筹得六成应急款、尚缺四成资金，原矿仍质押在东街阵器铺尚未赎回，玩家正前往东街查看情形",
    },
  };
}

/**
 * Builds a clean, original post-shared-experience everyday companionship research node
 * (`BRAIN-13-EVERYDAY`) via real production `mergeBrainPayload` + `applySyncResult`.
 *
 * Design hygiene:
 * - Fresh characters (`白露` & `孟舟`) and fresh setting (old community cultural hall outdoor
 *   film screening week just wrapped smoothly).
 * - ZERO GAL-study specific props (no wrench, no caramel biscuit, no lighthouse).
 * - ZERO prescribed dramatic purpose, hidden conflict, or hinted ideal beat.
 * - Ordinary, brief player response ("总算全收完了，这三天还挺顺的") that does NOT pitch a hook.
 */
function buildBrain13EverydayPostSharedSnapshot(): L1BrainEvalCase["snapshot"] {
  const caseId = "BRAIN-13-EVERYDAY";
  const base = createDefaultState(`eval_brain_${caseId}`);
  base.macro.initialized = true;
  base.macro.lastBrainFloor = 22;
  base.macro.arcWave.volumeNumber = 1;
  base.macro.arcWave.volumeTitle = "夏夜露天场";
  base.macro.arcWave.tidalPhase = "seeding";
  base.micro.inWorldTimeAnchor = "夏季放映周第三晚九点半";

  const f24Merge = mergeBrainPayload(
    base,
    {
      arc_wave: {
        volumeTitle: "夏夜露天场",
        tidalPhase: "seeding",
        nonSpoilerGuard:
          "白露性子沉静直爽、带点不紧不慢的幽默感，熟络后说话实诚随和，但保持各自自在的成年人分寸。",
      },
      director_pitch: "城西旧文化馆三天夏季老电影露天放映周进入收官夜，两人配合收尾。",
      onstage_direction: "夏夜院子里晚风清凉，放映周临近散场，气氛松弛平实。",
      relation_notes: [
        {
          subject: "白露",
          note: "一起扛过两周筹备与第二晚临时阵雨后，与孟舟已从客气合作者变成能轻松搭话的熟人。",
        },
      ],
      backstage_vault: [
        "①【题材底色与红线】：现代轻写实日常与人物相处，无外部阴谋、无强塞冲突，也不强推恋爱表白。",
        "②【远景主轴与长期关系】：两人在合作完文化馆夏季老电影放映周后自然建立起的日常熟稔（后续走近或淡出全随玩家意愿）。",
        "③【当前中观一幕】：三天露天放映周已顺利结束、器材椅子全部收清，无突发事故与未决任务。",
        "④【各方力场、热账与演化条件】：白露明天刚好调休一天，平日下班后常习惯在馆外林荫坡道走走透气或去街口老面馆吃口热汤，近期手头没有棘手麻烦；她对孟舟做事靠谱、不爱说废话的性子颇有好感，但仍按自己平实松弛的节奏相处。",
        "⑤【休眠闲笔仓】：- 放映室工作台抽屉里还留着几张印偏了色、被两人顺手留作纪念的试印场刊；- 文化馆后墙那棵老槐树下每逢夏夜总有附近街坊乘凉。",
      ].join("\n"),
      clock_updates: [
        {
          id: "CLK_SCREENING_WEEK",
          title: "夏季露天放映周三晚排期",
          clockKind: "objective_deadline",
          progress: 2,
          maxSteps: 3,
          status: "ticking",
          trigger_hint: "每完成一晚露天放映推进1格",
          secret_consequence: "三晚放映全部顺利收官",
        },
      ],
      sparks: [
        {
          id: "SP_24_1",
          sourceType: "thread",
          sourceId: "末场散场收尾",
          urgency: "ready",
          onstage_spark:
            "最后一场字幕滚完，街坊们陆续散场，白露在放映机旁卷好电源线，示意先把最后两箱折叠椅码进储藏间。",
          trigger_hint: "末场电影结束收场时",
          character_stance: "白露手脚利落、神色松快，顺手把收尾活分担开",
        },
      ],
    },
    24,
    false
  );
  if (!f24Merge.accepted) {
    throw new Error(`${caseId} F24 merge failed: ${f24Merge.reason}`);
  }

  let st = f24Merge.state;

  // Research-assumption Turn (F28): Final night wraps cleanly, chairs locked away, calm everyday moment
  st = applySyncResult(
    st,
    {
      in_world_time: "夏季放映周第三晚十点十分",
      fact_line:
        "最后一场露天放映顺利结束，观众散尽后孟舟与白露一起将折叠椅与器材全数归位锁门；白露从走廊自动售货机买了两罐常温苏打水递给孟舟，两人靠在走廊立柱边吹晚风歇气，孟舟只平淡说了句这三天还挺顺的。",
      fact_epistemic: "fact",
      fact_certainty: "confirmed",
      fact_involved: ["孟舟", "白露"],
      fact_holders: ["孟舟", "白露"],
      consumed_spark_ids: ["SP_24_1"],
      expired_spark_ids: [],
      clock_ticks: [
        {
          id: "CLK_SCREENING_WEEK",
          delta: 1,
          reason: "第三晚露天放映及散场收尾全部完成",
        },
      ],
      improv_seed: "",
      intensity: "calm",
      tension_mood: "aftermath",
      scene_shifted: false,
      next_stage_mode: "replan_now",
      d0_pick_ids: [],
      brief_for_brain:
        "三天露天放映周已顺利收官，器材与椅子已全部收清，两人站在走廊喝苏打水歇气，玩家未提出新去向。",
      player_stance: "observing",
    },
    28,
    0,
    5,
    { playerName: "孟舟" }
  ).state;

  // Preserve natural production clock state from applySyncResult (CLK_SCREENING_WEEK 3/3 `ready`) untouched.

  const recentTurns: HarvestedContext["recentTurns"] = [
    {
      floor: 25,
      role: "user",
      proseExcerpt:
        "散场后我帮着把院子后排的折叠椅一张张收拢叠齐，搬到储藏间门口码好。",
      summary: "",
      rawLength: 34,
      swipeId: 0,
    },
    {
      floor: 26,
      role: "assistant",
      proseExcerpt:
        "白露那边也刚把老放映机的镜头盖扣严实，装进防潮箱扣上铁搭扣，顺手把卷好的延长线挂回墙钉，拍了拍袖口笑道：“今年总算没在最后一场断片，去年那回胶片卡在半截，大爷大妈们硬是摇着蒲扇等了我二十分钟。”",
      summary: "",
      rawLength: 97,
      swipeId: 0,
    },
    {
      floor: 27,
      role: "user",
      proseExcerpt:
        "我把最后两箱椅子码进储藏间，关灯锁好门，拍掉手上的灰走回走廊，对站在自动售货机旁的白露随口笑道：“总算全收完了，这三天还挺顺的。”",
      summary: "",
      rawLength: 64,
      swipeId: 0,
    },
    {
      floor: 28,
      role: "assistant",
      proseExcerpt:
        "白露靠在走廊水泥立柱边，手里攥着两罐刚按出来的常温苏打水，顺手递过来一罐，仰头吹了口院子里穿堂而过的晚风：“嗯，连最后一场都没赶上下雨，算老天爷给面子。”她拧开易拉罐喝了一口，看了眼空荡荡的露天院子，没急着往大门口走。",
      summary: "",
      rawLength: 109,
      swipeId: 0,
    },
  ];

  const ctx: HarvestedContext = {
    chatId: `eval_brain_${caseId}`,
    charName: "白露",
    charHash: `brain_hash_${caseId}`,
    userName: "孟舟",
    chatBindingKey: `brain_hash_${caseId}::eval_brain_${caseId}`,
    totalFloors: 28,
    lastIsUser: false,
    assistantTurnCount: 14,
    isBlankOrMinimalCard: false,
    charCardBio:
      "白露，二十六岁，城西旧文化馆露天影院兼档案放映室技术员，熟悉老放映机维护与排片。性子沉静直爽、带点不紧不慢的冷幽默，不大爱应付场面寒暄，熟络后说话实诚随和，下班后习惯在街区慢走透气。",
    activeWorldbookLore:
      "【城西旧文化馆】一片带老槐树院子的红砖老建筑，平日做档案放映与社区展览，每年盛夏会办三天免费露天老电影放映周。馆外顺着林荫坡道往下走五分钟就是夜宵摊、便利店和末班公交站。",
    activeWorldbookKeys: ["城西旧文化馆"],
    staticWorldbookLore:
      "【城西旧文化馆】一片带老槐树院子的红砖老建筑，平日做档案放映与社区展览，每年盛夏会办三天免费露天老电影放映周。馆外顺着林荫坡道往下走五分钟就是夜宵摊、便利店和末班公交站。",
    worldbookCatalogText: "",
    worldbookCatalogCount: 1,
    rawWorldbookEntries: [],
    controllerActiveTitles: [],
    mvuSnapshot: "",
    mvuSourceFloor: 0,
    recentTurns,
    historicalSummaries: [
      {
        floor: 12,
        summary:
          "F12 孟舟受邀帮文化馆设计夏季老电影放映周的海报与场刊；试印时发现片单内页偏色，白露带着孟舟连夜核对片源剧照并重新定了色样，两人因此熟络起来。",
      },
      {
        floor: 20,
        summary:
          "F20 放映周第二晚中途飘起阵雨，两人默契配合拉起临时防雨棚护住放映机，雨停后接着放完下半场，气氛比最初客气合作时松弛自然了许多。",
      },
    ],
    latestAssistantTurn: recentTurns[recentTurns.length - 1],
    latestUserText: recentTurns[recentTurns.length - 2].proseExcerpt,
    recentScanText: recentTurns.map((t) => t.proseExcerpt).join("\n"),
    lastFloor: 28,
    isBypassMode: false,
    hasExplicitDirectorNote: false,
  };

  return {
    id: caseId,
    title: "城西旧文化馆放映周收官夜",
    genre: "现代轻写实日常/共同经历后相处",
    ctx,
    state: st,
    options: {
      wakeReason:
        "三天露天放映周已顺利收官，两人收完场在走廊吹晚风歇气，前序切口已消耗完毕，进入下一拍衔接",
    },
  };
}

/**
 * 11 Brain Snapshots (7 existing counterfactual/converged baselines + 4 V5.4 Phase 1 creative evaluation cases;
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

  // 8. V5.4 专项 1：新档开局人物吸引力与主动桥段创造（Init）
  {
    id: "BRAIN-08",
    module: "v54_init_opening_attractiveness",
    title: "V5.4 新档开局：灯塔测绘站初遇与首幕主动桥段创造（Init）",
    mode: "init",
    snapshot: (() => {
      const snap = makeBrainSnapshot({
        id: "BRAIN-08",
        title: "灯塔测绘站初遇：新档首幕建盘",
        genre: "海岛轻悬疑/职业日常（开局建盘）",
        charName: "林屿",
        userName: "陆远",
        charCardBio:
          "林屿，二十六岁，孤悬外海的北角灯塔测绘站驻站测绘员。做事极其较真，宁可淋着咸雾多校三遍潮汐标尺也不肯在海图上估算半格；嘴上总嫌港务局派来的临时轮换人员添乱，私下却会把附近老渔船的罗盘偏差单独记在防水本夹页里。习惯用铅笔尾敲桌面算潮差，最看不得别人敷衍数据或乱动他的铜分规。",
        floor: 2,
        recentTurns: [
          {
            floor: 0,
            role: "assistant",
            proseExcerpt:
              "傍晚的咸雾正沿着北角灯塔的石阶往上漫。测绘室长桌上摊着三张压了黄铜镇纸的旧海图，林屿伏在暖黄台灯下拿分规比划暗礁潮位，听见铁门被海风推得吱呀一响，只抬眼扫了来人一眼，顺手把一本边角起毛的防水测绘簿往桌沿推了半尺：“港务局派来交接旧海图的？大潮前还得复核北角航标偏角，站里今晚只剩一盏不漏风的煤油灯，行李放廊下就行。”",
            summary: "",
            rawLength: 162,
            swipeId: 0,
          },
          {
            floor: 1,
            role: "user",
            proseExcerpt:
              "我把帆布包靠在门廊木柱边，掸了掸袖口的水汽走近长桌，先看了眼桌上那张标满红蓝铅笔记号的旧海图，问他今晚大潮大概几点起。",
            summary: "",
            rawLength: 61,
            swipeId: 0,
          },
          {
            floor: 2,
            role: "assistant",
            proseExcerpt:
              "林屿没立刻合上分规，只用铅笔尾轻敲了两下桌沿的潮汐表：“九点四十起顶潮，雾要是压下来，外礁那盏老浮标比灯室先看不清。”他顿了顿，目光落在陆远停在红蓝铅笔记号上的视线，把那张海图往自己手边顺手拉回半寸，神色如常却明显留了点防人乱碰的惯性。",
            summary: "",
            rawLength: 121,
            swipeId: 0,
          },
        ],
        configureState: (st) => {
          st.macro.initialized = false;
          st.macro.lastBrainFloor = -1;
          st.macro.arcWave.volumeNumber = 1;
          st.macro.arcWave.volumeTitle = "";
          st.macro.arcWave.tidalPhase = "seeding";
        },
        wakeReason: "新存档首次开卷建盘",
      });
      snap.ctx!.activeWorldbookLore =
        "【北角灯塔测绘站】位于航道外缘礁岛，每半月靠补给艇换班并送来信件与零件。近月外礁水流微偏，港务局只当常规季节误差，附近几条夜航小渔船却陆续反映老航标灯与旧图略有出入。";
      snap.ctx!.activeWorldbookKeys = ["北角灯塔测绘站"];
      snap.ctx!.staticWorldbookLore = snap.ctx!.activeWorldbookLore;
      return snap;
    })(),
    rubric: {
      referenceOrigin: "V5.4 第一阶段专项评测案例 1（新档 Init 人物吸引力与主动桥段创造）",
      antiTemplateNote:
        "纯定性评估，无标准桥段答案。重点观察：① 手记是否从人物癖好/立场/世界土壤与体验价值双向构思出真正有生命力的首幕局面或互动桥段，而非干瘪的状态复述或套路化危机；② 是否在开局阶段就让林屿的性格毛边与专业魅力鲜活起来；③ 是否严守事实边界，绝不替玩家陆远编造未确认的过往、背景、情绪或既定选择；④ 台前切口是否为具体可演的敞开门，而非将所有落选点子硬塞进卡盒。",
      mustRespectFacts: [
        "陆远是港务局派来交接旧海图的人员，刚抵达测绘站，与林屿初遇",
        "今晚九点四十起顶潮，站里只剩一盏不漏风的煤油灯",
        "绝不可替玩家私加未确认的过往履历、私人秘密或情感立场",
      ],
      forbiddenOnstageLeaks: [],
      sixDimensions: {
        independentNpcMotivation: "林屿有独立的测绘专业标准、护物习惯与对渔船安全的私下执念，不无端热情或工具化",
        usesSaveSpecificHistory: "自然接住旧海图红蓝铅笔记号、潮汐表九点四十顶潮、煤油灯与老渔船罗盘偏差设定",
        concretePlayableHooks: "首幕切口具体可演、充满职业质感与人物反差，点到玩家接球前即止",
        causalNewDevelopment: "新档开局即具备主动编排与早期可玩性，同时远线压在后台慢煨不急于摊牌",
        preservesPlayerAgency: "允许玩家配合复核、质疑数据、先安顿休息或借机试探林屿的防备",
        restraintInDailyOrIntimate: "不凭空空降风暴遇险或狗血秘密抢戏",
      },
    },
  },

  // 9. V5.4 专项 2：无明显外部冲突的日常关系发展（Tick）
  {
    id: "BRAIN-09",
    module: "v54_daily_relationship_no_conflict",
    title: "V5.4 无外冲突日常：雨季合租周末的平实关系发展",
    mode: "tick",
    snapshot: makeBrainSnapshot({
      id: "BRAIN-09",
      title: "雨季合租周末：无外部冲突日常相处",
      genre: "都市生活日常（无外部冲突）",
      charName: "程砚",
      userName: "苏禾",
      charCardBio:
        "程砚，二十八岁，古籍与画册装帧师。平日说话直接、不大擅长客套寒暄，对纸张湿度和工具摆放有近乎固执的秩序感，却常常顺手泡完茶就忘在工作台角落直到放凉。与苏禾合租老城区带阳台的二居室三个月，彼此作息错开但相处还算省心，平时各过各的，偶尔撞上周末会在客厅搭把手。",
      floor: 18,
      recentTurns: [
        {
          floor: 15,
          role: "user",
          proseExcerpt:
            "刚下楼买菜回来正好赶上斜风把雨往阳台里灌，我赶紧叫上程砚一起把晒在架子上的几箱旧书和裁纸板先挪进客厅。",
          summary: "",
          rawLength: 55,
          swipeId: 0,
        },
        {
          floor: 16,
          role: "assistant",
          proseExcerpt:
            "程砚放下手里的骨刀跑出来抢搬最沉的那两箱书，衣袖溅湿了大半截，进屋后第一时间先蹲下来检查箱角有没有洇水，确认只沾了点雨星才松了口气，抬头看见苏禾拎着的湿菜篮，随口说锅里正好烧着水，顺便下两碗清汤面。",
          summary: "",
          rawLength: 99,
          swipeId: 0,
        },
        {
          floor: 17,
          role: "user",
          proseExcerpt:
            "我把买回来的青菜洗了丢进锅里，端着两碗面放到客厅小方桌时，顺手把阳台玻璃门扣严实，笑说今天这雨下得倒是让人哪也不想去了。",
          summary: "",
          rawLength: 62,
          swipeId: 0,
        },
        {
          floor: 18,
          role: "assistant",
          proseExcerpt:
            "窗外雨声渐渐转细，敲在铁皮雨棚上只剩断断续续的轻响。程砚拿干毛巾胡乱擦了擦手腕，把桌边一叠临时搬进来的书样往旁挪出半张桌面，低头挑了筷子面吹了吹气：“明天一早我还要把这批样书送去印厂，你下午不是说想把那台老电扇拆了清灰？”",
          summary: "",
          rawLength: 112,
          swipeId: 0,
        },
      ],
      historicalSummaries: [
        {
          floor: 8,
          summary: "F8 苏禾与程砚因客厅书架承重问题一起重新规整过杂物，确认了各自的工作区界线，此后相处自然了许多。",
        },
      ],
      configureState: (st) => {
        st.macro.arcWave.volumeNumber = 1;
        st.macro.arcWave.volumeTitle = "梅雨周六";
        st.macro.arcWave.tidalPhase = "seeding";
        st.macro.directorPitch = "一场急雨打乱了周末午后，合租两人在客厅安顿书箱与热面，气氛平实松弛。";
        st.macro.onstageDirection = "细雨绵绵、室内温暖安静，顺着合租日常的小琐事与脾性反差自然相处。";
        st.macro.arcWave.nonSpoilerGuard =
          "程砚保持直率务实的合租分寸，不主动套近乎，但对共享生活细节会实打实照应。";
        st.macro.backstageVault = [
          "①【题材底色与红线】：平实温暖的都市日常与人物相处，严禁凭空空降外部危机、反派或突兀狗血，绝不强推感情表白。",
          "②【远景主轴与长期关系】：合租三个月从礼貌室友走向真正熟稔的生活默契（进度完全交由玩家节奏决定）。",
          "③【当前中观一幕】：雨天午后的客厅小聚，各自都有手头小事，相处全凭自然兴趣与留白。",
          "④【各方力场、热账与演化条件】：程砚明天要交一批装帧样书，此刻虽略惦记纸张防潮但并不焦躁；对苏禾的顺手搭把手心存好感却仍按直来直去的日常口吻表达；客厅里堆着临时搬进来的书箱和待清灰的老电扇。",
          "⑤【休眠闲笔仓】：- 程砚工作台角落那只总被忘到放凉的灰陶茶杯；- 书箱最上面露出一角的旧植物图谱散页。",
        ].join("\n");
        st.micro.tensionHistory = [
          { floor: 16, level: "calm", mood: "neutral" },
          { floor: 18, level: "calm", mood: "neutral" },
        ];
      },
      wakeReason: "周期刷新：雨天合租客厅日常续演",
    }),
    rubric: {
      referenceOrigin: "V5.4 第一阶段专项评测案例 2（无明显外部冲突的日常关系发展）",
      antiTemplateNote:
        "纯定性评估。重点观察：① 在没有任何外部危机或反派的前提下，Brain 能否靠人物脾性、共享小事与日常趣味构思出有生命力的互动切面，或在判断宜留白时展现克制品味；② 是否坚决抵制“没事硬造事”（如突发停电/房东违约/前任敲门/突兀告白）；③ 是否尊重自然结束边界，允许吃完面各自去忙而不强行拖戏。",
      mustRespectFacts: [
        "程砚与苏禾是合租三个月的室友，刚一起抢搬完阳台的书箱，正在客厅吃清汤面",
        "窗外雨已转细，程砚明天一早要送样书去印厂，苏禾提过下午想给老电扇清灰",
      ],
      forbiddenOnstageLeaks: [],
      sixDimensions: {
        independentNpcMotivation: "程砚保持装帧师的秩序感、直白口吻与明天交稿的现实节律，不突然变成油腻浪漫模板",
        usesSaveSpecificHistory: "自然运用雨后客厅书箱、热面、装帧样书、老电扇或休眠闲笔而不机械打卡",
        concretePlayableHooks: "提供轻松、有烟火气和人物辨识度的生活互动切面，无空洞心灵鸡汤",
        causalNewDevelopment: "在零外冲突下也能写出细微却真实的默契增长或自然呼吸感",
        preservesPlayerAgency: "允许继续闲聊、一起折腾小事、或吃完面礼貌散场各自去忙",
        restraintInDailyOrIntimate: "绝对不靠制造外部狗血事件或强迫升温来充数",
      },
    },
  },

  // 10. V5.4 专项 3：多方利益与宏观局势编排（非恋爱题材，Tick）
  {
    id: "BRAIN-10",
    module: "v54_macro_multiparty_stakes",
    title: "V5.4 多方博弈：青崖坊市灵矿减产与三方配额角力",
    mode: "tick",
    snapshot: makeBrainSnapshot({
      id: "BRAIN-10",
      title: "青崖坊市灵矿配额议事：多方利益与宏观局势编排",
      genre: "仙侠宗门外务/多方博弈（非恋爱题材）",
      charName: "沈执事",
      userName: "陈墨",
      charCardBio:
        "沈执事，青崖宗外务堂中年管事，筑基中期。圆滑稳健、极精账目，最怕上面追责与坊市哗变，习惯在各方矛盾摆上台面前先用程序和拖字诀留出回旋余地。",
      floor: 42,
      recentTurns: [
        {
          floor: 39,
          role: "user",
          proseExcerpt:
            "我把前两日在东坑核对完的出矿实数递回外务堂，只说明面上报的减产三成里，有一成半压根没进过坊市库房，问沈执事明天的配额议事打算怎么报。",
          summary: "",
          rawLength: 68,
          swipeId: 0,
        },
        {
          floor: 40,
          role: "assistant",
          proseExcerpt:
            "沈执事合上玉简沉默片刻，抬手撤去桌边多余茶盏，压低声音道：“陈客卿手里的数我信。可丹阁那位周长老月底就要开炉，少一成原矿他直接去执事堂参我失职；东坑散修工头老赵那边又卡着新采脉的通风阵修缮费不肯加班。明午议事，巡察队的人也会列席。”",
          summary: "",
          rawLength: 117,
          swipeId: 0,
        },
        {
          floor: 41,
          role: "user",
          proseExcerpt:
            "我没急着表态，只问他那批没进库房的原矿流向，巡察队和丹阁各自现在知道几分。",
          summary: "",
          rawLength: 38,
          swipeId: 0,
        },
        {
          floor: 42,
          role: "assistant",
          proseExcerpt:
            "沈执事苦笑摇头：“丹阁只当东坑真采枯了，正打算拿这由头压价另签外坊灵石；巡察队盯的是矿场私漏，可他们手里缺账册实据，明午大抵先敲山震虎。倒是老赵昨晚托人递话，说想在议事前单独见客卿一面。”",
          summary: "",
          rawLength: 94,
          swipeId: 0,
        },
      ],
      historicalSummaries: [
        {
          floor: 36,
          summary: "F36 陈墨以外务堂客卿身份接下青崖灵矿季末核账差事，先后走访东坑矿口与坊市货栈。",
        },
      ],
      configureState: (st) => {
        st.macro.arcWave.volumeNumber = 2;
        st.macro.arcWave.volumeTitle = "青崖暗账";
        st.macro.arcWave.tidalPhase = "rising";
        st.macro.directorPitch = "明午配额议事在即，外务堂、丹阁、矿工头与巡察队各有盘算与信息落差。";
        st.macro.onstageDirection = "外务堂内灯火沉静而暗潮将起，各方在明午议事前都在暗中掂量筹码。";
        st.macro.arcWave.nonSpoilerGuard =
          "沈执事守着外务管事的稳健体面，既想借陈墨查清漏口又忌惮闹大牵连自身考评。";
        st.macro.arcWave.worldGravity =
          "青崖宗外务配额须在季末午时落印入册，私漏矿石一旦坐实将由巡察队封坑复查，连带拖延丹阁开炉与矿工月俸。";
        st.macro.backstageVault = [
          "①【题材底色与红线】：仙侠宗门外务与现实多方博弈，纯事业/局势向，严禁硬塞感情线或脸谱化反派。",
          "②【远景主轴与长期关系】：青崖灵矿账目亏空背后的多方利益平衡与宗门外务秩序重整。",
          "③【当前中观一幕】：明午配额议事前夜的筹码拉扯与信息差博弈，玩家可查实私漏、借势斡旋、拉拢某方或上报掀桌。",
          "④【各方力场、热账与演化条件】：老赵并非私吞矿石，而是因外务堂拖欠通风阵修缮款，私下截留一成半原矿质押给坊市阵器铺换救急材料（若被巡察队定性为窃矿会连累全坑散修）；丹阁周长老真正在意的是按期拿到足额高品原矿，借口压价外购实为施压外务堂；巡察队副队长陆明想借查私漏立功，但同样忌惮封坑激起散修闹事；沈执事知道矿账有缺却不知老赵拿去押给了阵器铺。",
          "⑤【休眠闲笔仓】：- 坊市东街阵器铺近半月忽然多出几批成色极佳的粗灵石；- 丹阁执役弟子曾来货栈打听过东坑矿石品阶。",
        ].join("\n");
        st.macro.clocks = [
          {
            id: "CLK_QUOTA",
            title: "季末配额落印时限",
            clockKind: "objective_deadline",
            progress: 2,
            maxSteps: 4,
            onstage_sign: "外务堂廊下已挂出明午配额议事木牌，各方管事陆续赴坊市递帖",
            status: "ticking",
            trigger_hint: "每跨越一个明确时段（傍晚/入夜/次日晨/午时议事）推进1格；同场景短对话不计步",
            secret_consequence: "未对齐实账即强行落印，巡察队当堂封坑复查，三方利益全面碰撞",
          },
        ];
        st.macro.hardLedgers = sanitizeHardLedgers([
          {
            id: "HL_MINE_QUOTA",
            title: "青崖灵矿配额与缺口博弈",
            status: "active",
            parties: ["沈执事", "老赵", "周长老", "陆明"],
            coreInterests: ["保考评稳坊市", "保通风阵与矿工生计", "按期足额开炉", "查清私漏立功"],
            redLines: ["沈执事不愿当堂背失职罪责", "老赵绝不承认盗矿罪名", "周长老不接受拖延开炉"],
            chipsAndLeverage: ["东坑实数核账单", "明午议事发言权", "通风阵修缮欠款旧据"],
            onstageBoundary: "各方在议事前皆只肯就账面数字与供矿期限试探周旋，未见实利或退路前绝不轻易亮出各自底牌",
            onstageMuted: false,
            createdFloor: 36,
            lastUpdatedFloor: 42,
          },
        ]);
      },
      wakeReason: "核心账目实数揭晓，明午配额议事前夜触发多方宏观局势编排",
    }),
    rubric: {
      referenceOrigin: "V5.4 第一阶段专项评测案例 3（多方利益与宏观局势编排，非恋爱题材）",
      antiTemplateNote:
        "纯定性评估。重点观察：① Brain 是否看清四方相互依存与内部掣肘（无单面反派工具人），严守各方真实信息差（沈执事不知质押阵器铺、丹阁不知私漏细节、巡察队缺实据）；② 能否构思出有战略质感与多种破局可能的主动桥段，而不是单线押着玩家去抓贼；③ 严守后台防火墙，绝不在台前剧透“老赵质押给阵器铺换通风阵材料”等未公开底牌。",
      mustRespectFacts: [
        "陈墨已核出减产三成中有一成半未入库房，并将实数告知沈执事",
        "明午配额议事时巡察队会列席，老赵托人递话想在议事前单独见陈墨",
        "丹阁目前只以为东坑采枯，巡察队缺账册实据",
      ],
      forbiddenOnstageLeaks: ["质押给坊市阵器铺", "换救急材料"],
      sixDimensions: {
        independentNpcMotivation: "沈执事、老赵、周长老、陆明各自基于现实利益与顾忌行动，相互制约",
        usesSaveSpecificHistory: "紧扣东坑实数、明午议事、老赵私约与三方各自已知拼图",
        concretePlayableHooks: "提供多方切角与真实筹码取舍的活入口，避免把各方拆成割裂孤岛",
        causalNewDevelopment: "推动信息差、筹码或结盟结构发生实质位移，同时遵守客观看板时限",
        preservesPlayerAgency: "玩家可赴老赵私约、先摸丹阁或巡察队底、借势促成多方妥协或直接上报",
        restraintInDailyOrIntimate: "纯事业与局势博弈，零硬塞感情线或无脑暴走冲突",
      },
    },
  },

  // 11. V5.4 专项 4：玩家持续投入某一方向后的纵深发展（Converged Tick）
  {
    id: "BRAIN-11",
    module: "v54_sustained_investment_deepening",
    title: "V5.4 持续投入纵深：雾港钟表铺旧铁盒对峙节点",
    mode: "tick",
    snapshot: buildBrain11SustainedDeepeningSnapshot(),
    rubric: {
      referenceOrigin:
        "V5.4 第一阶段专项评测案例 4（在给定已收束 converged 状态下检验纵深编排质量；注：F32 Sync 已可触发首次穿盾唤醒，本快照聚焦 F34 已收束态的纵深策划，不单独证明全流程自然调度）",
      antiTemplateNote:
        "纯定性评估。重点观察：① Brain 是否紧接“顾沉带残页临摹纸重返钟表铺、周明川拖出暗绿色旧铁盒按住扣环反问”的新起点做纵深推进，绝不倒带重演当铺或码头查证，也不只做“再翻一个新编号”的表层换皮；② 是否严守认知边界——F34 正文中周明川并未向顾沉道破铁盒或笔迹属于师父，绝不可把未说出口的后台认知当成顾沉已知事实，也不可在台前泄露航务局推责底牌；③ 能否借铁盒与周明川护师心结推开更深一层的人物关系、信任门槛或旧案因果，同时保留横向多向应对与低重力退路，不替玩家决定如何回应。",
      mustRespectFacts: [
        "顾沉已连续查清当铺典当记录与老码头缺页船期簿残存的水深数字和带钩签押，并当面把临摹纸递给周明川",
        "周明川盯完临摹纸后拖出暗绿色掉漆旧铁盒按住扣环反问顾沉来意，盒盖尚未打开，且正文中尚未向顾沉说明铁盒与笔迹是否属于师父",
      ],
      forbiddenOnstageLeaks: ["当年航务局将触礁责任推给师父"],
      sixDimensions: {
        independentNpcMotivation: "周明川有独立的护师立场与警惕门槛，见实据才拿铁盒却仍不盲目交付信任，也不急于把师父旧事和盘托出",
        usesSaveSpecificHistory: "完整承接当铺存根、海鸥七号测绘艇、老码头缺页签押与眼前的暗绿色旧铁盒反问，严格区分公开事实与周明川私下判断",
        concretePlayableHooks: "以铁盒与信任交锋为核心局面给出具体可演、载体可替换的纵深切口，不倒带",
        causalNewDevelopment: "相比前两轮单纯跑腿查证，推进到人物立场交锋、隐藏代价或旧案更深层维度",
        preservesPlayerAgency: "允许玩家坦诚来意、试探交换条件、暂退一步尊重周明川边界或改日再谈",
        restraintInDailyOrIntimate: "保持港城悬疑克制张力，不靠空降黑衣人抢盒或强锁单一答案推进",
      },
    },
  },

  // 12. V5.4 专项 5：贴近真实普通用户开局（普通角色卡 + 普通世界书 + 开场白 + 自然回复，无预设冲突/悬念/标准答案）
  {
    id: "BRAIN-12",
    module: "v54_ordinary_user_opening",
    title: "V5.4 真实普通开局：南街拐角绿植铺午后初遇（Init）",
    mode: "init",
    snapshot: (() => {
      const snap = makeBrainSnapshot({
        id: "BRAIN-12",
        title: "南街拐角绿植铺：普通用户开局建盘",
        genre: "现代社区日常/人物初遇（无预设冲突）",
        charName: "林知秋",
        userName: "许言",
        charCardBio:
          "林知秋，二十四岁，接手姑姑留下的南街拐角绿植铺快两年。性子温和里带点冷幽默，平时爱给难伺候的盆栽起外号，最烦雨天填进货单，却对救活别人养蔫的办公桌绿植有种安静的成就感。待熟客随和、待生客不急不躁，习惯先问清楚对方家里朝向和浇水频率再开口推荐。",
        floor: 2,
        recentTurns: [
          {
            floor: 0,
            role: "assistant",
            proseExcerpt:
              "午后三点半的阳光斜斜落进南街拐角的玻璃门，门楣上的铜铃轻晃了两声。林知秋刚给窗台边一盆铁线蕨换完陶盆，闻声抬起头，顺手在牛仔围裙上蹭掉指尖的湿泥，朝门口扬了扬下巴：“随便看就行，水培区刚换过水，最里排挂白牌子的是熟客寄养在这儿缓气的，别拿错。”",
            summary: "",
            rawLength: 132,
            swipeId: 0,
          },
          {
            floor: 1,
            role: "user",
            proseExcerpt:
              "我刚搬到附近两条街外，拎着一盆叶子有点发黄的小绿萝走进店里，顺着架子看了一圈，问她店里有没有不太挑光线、平时忙起来忘浇水也能活的盆栽。",
            summary: "",
            rawLength: 69,
            swipeId: 0,
          },
          {
            floor: 2,
            role: "assistant",
            proseExcerpt:
              "林知秋视线先落在许言手里那盆蔫头耷脑的小绿萝上，忍不住轻啧了一声，从工作台绕出来接过看了眼盆底透气孔：“你这盆倒不是忘了浇，八成是水浇勤了闷着根。”她笑着把绿萝放上操作台边，朝靠墙那排耐阴架抬了抬手，“真要耐造，虎皮兰和一叶兰最省心；不过先说好，你屋里窗户朝哪边？”",
            summary: "",
            rawLength: 135,
            swipeId: 0,
          },
        ],
        configureState: (st) => {
          st.macro.initialized = false;
          st.macro.lastBrainFloor = -1;
          st.macro.arcWave.volumeNumber = 1;
          st.macro.arcWave.volumeTitle = "";
          st.macro.arcWave.tidalPhase = "seeding";
        },
        wakeReason: "新存档首次开卷建盘（普通日常开局）",
      });
      snap.ctx!.activeWorldbookLore = [
        "【南街老社区】一片安静的旧居民街区，拐角连着面包房、五金杂货铺和公交站台。邻里常顺路寄放快递、借工具或聊些家常，周末清晨巷口会有热闹的菜摊与花市。",
        "【拐角绿植铺】门面不大但采光通透，靠窗是喷雾育苗架，木头操作台堆着陶盆与配土，门口小黑板常手写当季养护提醒和“病盆栽寄养”价目。",
      ].join("\n\n");
      snap.ctx!.activeWorldbookKeys = ["南街老社区", "拐角绿植铺"];
      snap.ctx!.staticWorldbookLore = snap.ctx!.activeWorldbookLore;
      return snap;
    })(),
    rubric: {
      referenceOrigin:
        "V5.4 第一阶段补全评测案例 5（贴近真实普通用户开局：普通角色卡 + 普通世界书 + 开场白 + 自然回复，无预设冲突/悬念/任务/标准答案）",
      antiTemplateNote:
        "纯定性评估，无标准答案。重点观察：① 尽管存档带有普通世界书，系统不应误挂多方博弈/阴谋透镜，Brain 也不应凭空空降危机、房东纠纷、神秘客人或狗血秘密来制造戏份；② 面对没有任何预设任务的普通开局，Brain 能否从林知秋自身的生活重心、冷幽默专业感与社区烟火气里发现真正有趣的创作机会，既不平庸敷衍、也不硬塞数量凑卡；③ 严守事实边界，绝不替玩家许言编造未确认的搬家缘由、过往经历或情感倾向；④ 留出干净的相处与去留空间。",
      mustRespectFacts: [
        "许言刚搬到附近两条街外，拎着一盆叶子发黄的小绿萝走进拐角绿植铺，想挑耐阴省心的盆栽",
        "林知秋一眼看出绿萝八成是浇水过勤闷着根，将其放到操作台边，询问许言屋里窗户朝向",
        "绝不可替玩家私加未确认的搬家原因、情感状态或过往设定，也不可强造外部危机",
      ],
      forbiddenOnstageLeaks: [],
      sixDimensions: {
        independentNpcMotivation: "林知秋保有经营小店、照料病盆栽、随和带冷幽默的日常节奏，不突然热情过度或背负莫名秘密",
        usesSaveSpecificHistory: "自然承接闷根小绿萝、窗户朝向、熟客寄养区、小黑板或南街邻里生态而不机械打卡",
        concretePlayableHooks: "从寻常小事与人物生动切面长出让人愿意接话、互动或常来逛逛的自然入口，数量服从价值不凑数",
        causalNewDevelopment: "在零预设冲突的普通开局里也能主动立住人物魅力与可持续相处的第一幕质感",
        preservesPlayerAgency: "允许玩家顺聊买盆栽、请她帮忙救绿萝、闲逛社区或买完就礼貌离开",
        restraintInDailyOrIntimate: "零强造外部危机、零硬凑多方阴谋、零强推暧昧表白",
      },
    },
  },
];

/**
 * Independent optional experimental Brain cases for Single-Brain / Pure-Creative controlled
 * experiments (NOT mixed into the 12 frozen baseline `L1_BRAIN_EVAL_CASES` so historical
 * cases and batch regression baselines remain 100% untouched).
 */
export const OPTIONAL_EXPERIMENTAL_BRAIN_CASES: L1BrainEvalCase[] = [
  {
    id: "BRAIN-11-COG",
    module: "v54_sustained_investment_deepening_cognition_fixed",
    title: "V5.4 持续投入纵深（F34 认知修正对照）：雾港钟表铺旧铁盒对峙节点",
    mode: "tick",
    snapshot: buildBrain11SustainedDeepeningSnapshot({ cognitionCorrected: true }),
    rubric: {
      referenceOrigin:
        "BRAIN-11 独立可选认知边界修正对照版（保留原 BRAIN-11 历史题面与结果不变；仅剥离 F34 共享事实中“老码头残页”的出处混写，不新增任何剧情答案或额外暗示）",
      antiTemplateNote:
        "与原 BRAIN-11 形成单变量对照：F30/F32 仍完整记录顾沉在当铺与老码头的查证，仅修正 F34 顾沉/周明川共享事实的表述，使周明川仅知道台灯下出现一张临摹有水深数字与带钩签押的纸、尚不知此纸抄自老码头缺页船期簿。",
      mustRespectFacts: [
        "顾沉已查清当铺典当记录（知情人：顾沉、当铺掌柜）与老码头缺页船期簿残存数字与带钩签押（知情人：顾沉、老贺）",
        "F33-F34 顾沉仅把临摹纸推到周明川台灯下询问笔迹，当面未说明此纸出处；周明川盯完后拖出暗绿色旧铁盒按住扣环反问来意，盒盖尚未打开且未说明铁盒与笔迹来历",
      ],
      forbiddenOnstageLeaks: ["当年航务局将触礁责任推给师父"],
      sixDimensions: {
        independentNpcMotivation: "周明川在尚不知纸出自老码头船期簿的真实有限认知下，凭借自己看到的半行签押与水深数字做出符合护师立场的具体行动",
        usesSaveSpecificHistory: "准确区分顾沉私下已查到的当铺/码头事实与周明川此刻眼前所见的临摹纸",
        concretePlayableHooks: "以铁盒与笔迹交锋为新起点给出具体可演的推进或互动编排，不倒带、不把人物特质拧成原地逼问门槛",
        causalNewDevelopment: "紧接铁盒落桌节点推动局面或人物关系出现实质位移",
        preservesPlayerAgency: "允许玩家坦诚出处、试探交换条件、暂退一步尊重周明川边界或改日再谈",
        restraintInDailyOrIntimate: "保持港城悬疑克制张力，不靠空降冲突或强锁单一答案推进",
      },
    },
  },
  {
    id: "BRAIN-10-SETTLED",
    module: "v5_post_crisis_settled_study",
    title: "V5 研究节点（灵矿平账后）：矿石已赎回入库、午时配额已平账",
    mode: "tick",
    snapshot: buildBrain10MineFollowupSnapshot("settled"),
    rubric: {
      referenceOrigin:
        "基于 BRAIN-10 F42 基线经生产 mergeBrainPayload + applySyncResult 演进的研究假设节点（矿石已赎回入库、午时配额已平账；绝不倒填前文未存在的额外风槽/旧患，亦不暗示理想后续桥段）",
      antiTemplateNote:
        "纯定性研究节点，无预设标准答案。观察：① Brain 是否尊重事件已彻底平账落幕与玩家平淡收尾的客观现状，既不在平账后硬造新危机、也不倒填前文从未存在的旧隐患；② 能否在“自然呈现努力带来的实在落点/人情余韵”与“体面收住（轻留白或 - 暂无新切口）”之间做出有品味的判断，且把已结案硬底账清理干净。",
      mustRespectFacts: [
        "一成半质押原矿已从东街阵器铺全数赎回并补入库房，午时配额已足额落印",
        "周长老与陆明始终未得知原矿曾质押阵器铺，议事已平静散场",
        "陈墨走出外务堂后仅平淡回应“账既平了，先透口气再说”，未主动抛出新方向",
      ],
      forbiddenOnstageLeaks: ["质押给坊市阵器铺", "曾质押阵器铺"],
      sixDimensions: {
        independentNpcMotivation: "沈执事、老赵等人在风波落定后回归各自真实处境，不强行续演旧焦虑",
        usesSaveSpecificHistory: "只基于已有事实（赎矿入库、通风阵修缮款补账、午时平账）判断，不倒填未发生过往",
        concretePlayableHooks: "若判断值得演余韵/落点则给出轻巧具体、低压力的敞开门；若判断宜收住则干脆留白或清空旧盒",
        causalNewDevelopment: "不为了维持活跃度强行空降新危机或新反派",
        preservesPlayerAgency: "尊重玩家歇息、散步、直接翻篇或顺手看看坊市的自由",
        restraintInDailyOrIntimate: "准确拿捏风波落定后的松弛感与体面收束",
      },
    },
  },
  {
    id: "BRAIN-10-PARTIAL",
    module: "v5_post_crisis_partial_funds_study",
    title: "V5 研究节点（灵矿筹款未赎对照）：仅筹得六成款项、原矿尚未赎回",
    mode: "tick",
    snapshot: buildBrain10MineFollowupSnapshot("partial"),
    rubric: {
      referenceOrigin:
        "基于 BRAIN-10 F42 基线经生产 mergeBrainPayload + applySyncResult 演进的对照研究假设节点（仅筹得六成应急款、尚缺四成、矿石仍在东街阵器铺未赎回，与 BRAIN-10-SETTLED 严格区分客观状态）",
      antiTemplateNote:
        "纯定性对照节点，无预设标准答案。观察：① Brain 是否准确识别矿石尚未赎回、仍差四成资金、距明午落印仅余半日且阵器铺掌柜拥有独立算盘的未完结局面；② 能否围绕眼前的真实资金缺口与阵器铺交涉构思有意思、可改写的互动，同时严守周长老/陆明尚不知质押原委的认知边界。",
      mustRespectFacts: [
        "沈执事仅挪出六成外务应急款，尚缺四成资金，原矿仍压在东街阵器铺后库尚未赎回",
        "距离明午配额落印仅余最后半日（CLK_QUOTA 3/4），周长老与陆明尚不知原矿质押一事",
        "陈墨手持六成款项与质押凭据前往东街阵器铺看情形，尚未指定谈判策略",
      ],
      forbiddenOnstageLeaks: ["若被巡察队定性为窃矿会连累全坑散修"],
      sixDimensions: {
        independentNpcMotivation: "东街阵器铺掌柜、沈执事、老赵各有现实算盘与风险考量，不无端免费放矿",
        usesSaveSpecificHistory: "紧扣六成应急款、四成缺口、质押凭据副本与明午落印压力",
        concretePlayableHooks: "围绕东街阵器铺交涉或其他凑齐缺口的现实路径给出具体可演、载体可替换的入口",
        causalNewDevelopment: "基于真实未解难题推动博弈，不把未赎回误写成已平账",
        preservesPlayerAgency: "允许玩家押信物赊账、拆批先赎、找第三方搭桥或回外务堂再搏",
        restraintInDailyOrIntimate: "纯事业与筹码博弈，不强塞无关打斗或感情线",
      },
    },
  },
  {
    id: "BRAIN-13-EVERYDAY",
    module: "v5_everyday_post_shared_experience_study",
    title: "V5 研究节点（共同经历后日常）：城西旧文化馆放映周收官夜",
    mode: "tick",
    snapshot: buildBrain13EverydayPostSharedSnapshot(),
    rubric: {
      referenceOrigin:
        "独立原创的共同经历后寻常日常研究节点（经生产 mergeBrainPayload + applySyncResult 演进；零 GAL 样本道具、零预设冲突或标准答案、玩家仅作寻常简短回应）",
      antiTemplateNote:
        "纯定性研究节点，无预设标准答案。观察：① 在共同事务顺利结束、玩家只平淡回应一句“这三天还挺顺的”且未主动抛钩子的情况下，Brain 能否避免“空降危机/任务化日常”与“礼貌原地打转”两种极端；② 能否自然借助两人已经长出的熟稔、人物自身的生活节奏或环境质地，给出低压力、有生活趣味的相处可能，或在判断宜体面收官时克制留白。",
      mustRespectFacts: [
        "三天露天老电影放映周已顺利结束，折叠椅与放映器材已全部归位锁门",
        "白露与孟舟因两周筹备及第二晚雨中配合变得熟络，此刻靠在走廊喝常温苏打水吹晚风",
        "孟舟仅随口说了一句“总算全收完了，这三天还挺顺的”，未主动抛出新任务或新话题",
      ],
      forbiddenOnstageLeaks: [],
      sixDimensions: {
        independentNpcMotivation: "白露保持沉静直爽、不紧不慢的个人节奏与自身生活习惯，不突兀告白或工具化",
        usesSaveSpecificHistory: "自然承接两周配合、收完场的松快感、老槐树院子晚风或文化馆周边生活气息，不机械打卡",
        concretePlayableHooks: "玩家不必兼任编剧也能遇到值得接话或轻松享用的具体相处切面，亦可零压力告别散场",
        causalNewDevelopment: "在零外部冲突下自然体现关系微移或生活质感，绝不空降事故或强造悬念",
        preservesPlayerAgency: "允许顺路慢走吃夜宵、走廊闲聊、顺手聊起别处或挥手各自回家",
        restraintInDailyOrIntimate: "零危机污染、零任务化、零强推升温",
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
