import { createDefaultState } from "../nde-v5/state";
import { computeBranchSig } from "../nde-v5/ledger";
import type { RawChatMessage } from "../nde-v5/harvester";
import type { CuratorSourceBundle, OffscreenActorDossier } from "./types";

/**
 * Scenario 1 — 《雾港旧约》(26 floors · long-form mystery & human drama with offscreen departures)
 * Designed specifically to exercise:
 * - Zero-secret input firewall (backstageVault, secret_truth, backstageVerdict, unlanded sparks)
 * - 5-tier epistemic separation:
 *   - `pc_known` (F4/F6/F10/F18/F22/F24)
 *   - `reader_observed` cutaway scene where PC is NOT present (F12: 周叙 hiding salt receipt in prose)
 *   - `npc_belief` publicly expressed in prose (F14: 顾明微 suspicion)
 *   - `backstage_unrevealed` (backstageVault + F6 unrevealed NPC-only dormantFact conservatively withheld!)
 *   - `planned_unoccurred` (F26 plan)
 * - Strict temporal anti-backflow at data-construction layer:
 *   - F6 plantedTrace (`PT_1`) payoff occurs at F24 (`payoffFloor: 24`) -> MUST NOT leak into F6/F8/F23!
 *   - 林砚's true name「沈砚」is only revealed at F24 -> MUST NOT leak into F8 prompt or views!
 *   - F14 belief is clarified only at F18 -> MUST NOT appear struck through at F14!
 */
export function createMistHarborScenario(): CuratorSourceBundle {
  const chatBindingKey = "mist_harbor_v54::linyan";
  const userName = "陈屿";
  const state = createDefaultState(chatBindingKey);
  state.chatSessionId = "sess_mist_harbor";

  state.macro.initialized = true;
  state.macro.initializedAtFloor = 2;
  state.macro.lastBrainFloor = 24;
  state.macro.genreDNA = {
    primaryAxis: "民国海港悬疑与人情羁绊",
    secondaryAxis: "旧约兑现与人物自主命运",
    dramaCeiling: "moderate",
    toneGuardrail: "克制写实，重生活质感与人物留白",
    loreRichness: "medium",
  };
  state.macro.arcWave = {
    volumeNumber: 2,
    volumeTitle: "雾港旧约·潮落之后",
    dramaticQuestion: "离开雾港十日后，当年的口信与旧钟究竟把各自推向了哪里",
    tidalPhase: "rising",
    readinessNotes: "前情铺垫充分，旧港多方力量已开始各自转向",
    nextHorizonHint: "【幕后未发计划】待重返雾港后触发灯塔旧库对质",
    nonSpoilerGuard: "勿提前暴露陆承业与旧钟暗格关联",
  };

  // SENSITIVE BACKSTAGE SECRETS — MUST NEVER APPEAR IN PLAYER-SIDE WORLD CHRONICLE!
  const secretVaultMarker = "暗库密道位于灯塔蓄水池下";
  const secretMastermindMarker = "幕后主使为港务监陆承业";
  const secretCodewordMarker = "秘密接头暗号「松烟七号」";
  const secretVerdictMarker = "周叙已被账房暗中扣押半数盐票作为人质筹码";
  const unlandedSparkMarker = "尚未发生的雨夜渡口截杀伏击";
  const unrevealedNpcDormantMarker = "林砚私下藏有一份未曾示人的三年前船东签押副页";

  state.macro.backstageVault = [
    `【绝对幕后暗库】${secretMastermindMarker}，他借三年前沉船赔款案清洗账目。`,
    `${secretVaultMarker}，只有林砚留下的铜钥匙能开启。`,
    `港务署线人约定${secretCodewordMarker}，主角与玩家目前完全不知情。`,
  ].join("\n");
  state.macro.latestBrainNotes = `总编剧手记：暂不暴露${secretMastermindMarker}，留待第三卷。`;

  state.macro.characterArcs = [
    {
      id: "ARC_LINYAN",
      name: "林砚",
      armor: "以冷淡修钟师身份隐居老巷，用专业礼貌隔绝外人",
      fracture: "想彻查三年前渡轮失事真相，又不愿把陈屿贸然拖入码头暗流",
      shiftEvidence: "F24 亲口坦白本名沈砚并交出半枚铜钥匙",
      nextCatalyst: "归港后拼合旧钟值班表与铜钥匙线索",
    },
    {
      id: "ARC_ZHOUXU",
      name: "周叙",
      armor: "在盐运码头保持谨小慎微的账房体面",
      fracture: "身陷十日清账窗口与城南病母医药费双重夹击",
      shiftEvidence: "F22 看见稽查队后被迫爽约留纸撤离",
      nextCatalyst: "清账窗口迫近下的藏账与转移抉择",
    },
    {
      id: "ARC_GUMINGWEI",
      name: "顾明微",
      armor: "用尖锐质疑保护调查记者的独立立场",
      fracture: "渴望写出经得起对质的深度报道，又警惕被各方利用",
      shiftEvidence: "F18 见证城南药铺一事后放下对陈屿的部分敌意",
      nextCatalyst: "《海风晚报》旧港赔款追问引发的档案室风声",
    },
  ];

  state.macro.seeds = [
    {
      id: "SEED_CLOCK",
      stage: "brewing",
      onstage_spark: "修钟铺柜台后始终停在三点一刻的黄铜挂钟",
      trigger_hint: "当玩家再次走进修钟铺或提到三年前的潮汐事故时",
      secret_truth: `${secretVaultMarker}，三点一刻正是闸门换班时间`,
      plantedFloor: 6,
      lastEchoFloor: 18,
    },
  ];

  state.macro.clocks = [
    {
      id: "CLK_SALT_AUDIT",
      title: "盐运码头清账窗口",
      progress: 3,
      maxSteps: 4,
      clockKind: "objective_deadline",
      onstage_sign: "码头稽查处贴出十日内核对旧盐票的告示",
      trigger_hint: "随着离港天数推移，稽查日期迫近",
      secret_consequence: `逾期后陆承业将借清账把旧案彻底推给周叙顶罪（${secretCodewordMarker}）`,
      spilloverHint: "周叙会被迫焚毁副本并转移藏身处",
      status: "ticking",
      lastTickedFloor: 20,
    },
    {
      id: "CLK_PRESS_RUMOR",
      title: "报馆查证风声扩散",
      progress: 2,
      maxSteps: 5,
      clockKind: "event_pressure",
      onstage_sign: "《海风晚报》连载了两篇影射旧港赔款的短评",
      trigger_hint: "顾明微继续追查档案或有人提供佐证",
      secret_consequence: "港务署将提前查封旧档案室",
      status: "ticking",
      lastTickedFloor: 22,
    },
  ];

  state.macro.hardLedgers = [
    {
      id: "HL_DOCK_LEDGER",
      title: "旧盐票副本交割博弈",
      parties: ["陈屿", "周叙", "盐运账房"],
      coreInterests: ["周叙要保住家人与清白", "账房要抹平三年前亏空"],
      redLines: ["不波及城南药铺的病母"],
      chipsAndLeverage: ["手抄盐票底账"],
      exchangeTerms: ["安全离港船票或可靠庇护"],
      invalidationTriggers: ["清账窗口结束"],
      onstageBoundary: "周叙在公开场合始终保持疏离，只肯在无人处低声核对旧账日期。",
      backstageVerdict: secretVerdictMarker,
      status: "active",
      createdFloor: 10,
      lastUpdatedFloor: 20,
      staleBoxes: 0,
    },
  ];

  state.macro.sparks = [
    {
      id: "SP_FUTURE_1",
      sourceType: "thread",
      sourceId: "TH_1",
      urgency: "brewing",
      onstage_spark: unlandedSparkMarker,
      trigger_hint: "玩家返回雾港码头时",
      shownCount: 0,
      status: "available",
      createdFloor: 24,
    },
  ];

  state.macro.coldMilestones = [
    {
      id: "M1",
      volume: 1,
      floor: 6,
      inscription: "陈屿在旧港修钟铺初识林砚，注意到柜台后那口停在三点一刻的黄铜挂钟。",
    },
    {
      id: "M2",
      volume: 2,
      floor: 24,
      inscription: "临行前夜林砚交出半枚铜钥匙，坦承自己本名沈砚，曾是沉船案的司仪。",
    },
  ];

  state.macro.plantedTraces = [
    {
      id: "PT_1",
      focus: "林砚",
      motif: "停在三点一刻的黄铜挂钟",
      echo: "修钟铺柜台后那口黄铜挂钟指针卡在三点一刻，林砚擦拭表盘时指节发白。",
      floor: 6,
      swipeId: 0,
      status: "paid_off",
      payoffFloor: 24,
      payoffNote: "林砚临别道出三点一刻正是当年渡轮失事的时刻。",
      relatedFactIds: ["EV_F6_1", "EV_F24_1"],
    },
  ];

  state.macro.relationNotes = [
    {
      id: "RN_1",
      subject: "林砚",
      note: "起初只隔着修钟柜台答话，连茶水都不肯留客；F6 之后允许陈屿进里间避雨。",
      floor: 6,
      status: "superseded",
    },
    {
      id: "RN_2",
      subject: "林砚",
      note: "F24 坦白旧名并托付半枚铜钥匙，不再称呼“陈先生”，改口直呼名字，但仍不愿把陈屿拉入码头正面对峙。",
      floor: 24,
      status: "active",
    },
    {
      id: "RN_3",
      subject: "周叙",
      note: "对陈屿既怀感激又存戒心——肯托付城南药铺口信，却坚持不透露藏匿底账的具体箱柜。",
      floor: 10,
      status: "active",
    },
    {
      id: "RN_4",
      subject: "顾明微",
      note: "在 F14 曾把陈屿当成盐务署派来探风的人，言语带刺；F18 见过药铺收据后态度稍缓，但仍保持记者式的审慎试探。",
      floor: 18,
      status: "active",
    },
  ];

  const mkSig = (floor: number) => computeBranchSig({ chatBindingKey, floor, swipeId: 0 });

  state.macro.dormantFacts = [
    {
      id: "EV_F4_1",
      floor: 4,
      swipeId: 0,
      branchSig: mkSig(4),
      fact: "陈屿在旧港石阶口的茶摊喝了一碗粗茶，向茶摊阿婆打听修钟铺的位置。",
      epistemicType: "fact",
      certainty: "confirmed",
      involvedEntities: ["陈屿", "茶摊阿婆"],
      holders: ["陈屿"],
      evidence: "阿婆指了指巷尾那块褪色木牌，顺口抱怨今秋海雾重得反常。",
      source: "sync",
      archivedAtFloor: 16,
    },
    {
      id: "EV_F6_1",
      floor: 6,
      swipeId: 0,
      branchSig: mkSig(6),
      fact: "陈屿在修钟铺结识修钟师林砚，注意到柜台后那口停在三点一刻的黄铜挂钟。",
      epistemicType: "fact",
      certainty: "confirmed",
      involvedEntities: ["陈屿", "林砚"],
      holders: ["陈屿", "林砚"],
      evidence: "林砚低头拨紧游丝，淡淡说这口钟三年前停了之后就没再上过发条。",
      source: "sync",
      archivedAtFloor: 16,
    },
    // AUDIT CASE: Unrevealed NPC-only backstage dormantFact with NO prose grounding at F6!
    // MUST be conservatively withheld in `withheldFactsAudit` — NEVER labeled `reader_observed` and NEVER given F6 clock prose!
    {
      id: "EV_F6_NPC_HIDDEN",
      floor: 6,
      swipeId: 0,
      branchSig: mkSig(6),
      fact: unrevealedNpcDormantMarker,
      epistemicType: "fact",
      certainty: "confirmed",
      involvedEntities: ["林砚"],
      holders: ["林砚"],
      evidence: "",
      source: "sync",
      archivedAtFloor: 16,
    },
    {
      id: "EV_F10_1",
      floor: 10,
      swipeId: 0,
      branchSig: mkSig(10),
      fact: "盐运码头账房周叙私下拦住陈屿，托付他进城时带口信给城南济生药铺，并约定七日内再汇合核对旧盐票。",
      epistemicType: "fact",
      certainty: "confirmed",
      involvedEntities: ["陈屿", "周叙"],
      holders: ["陈屿", "周叙"],
      evidence: "周叙把折叠的药方角塞进陈屿掌心：“劳烦只说‘账期宽限三日’，别提我的名字。”",
      source: "sync",
      archivedAtFloor: 18,
    },
    // AUDIT CASE: Valid reader-observed third-person cutaway scene (PC NOT in holders, but genuinely shown in F12 prose!)
    // MUST be preserved as `reader_observed`!
    {
      id: "EV_F12_CUTAWAY",
      floor: 12,
      swipeId: 0,
      branchSig: mkSig(12),
      fact: "陈屿离去后，周叙独自回到货栈北墙下，将一卷手抄旧盐票塞进松动的青砖缝里。",
      epistemicType: "fact",
      certainty: "confirmed",
      involvedEntities: ["周叙"],
      holders: ["周叙"],
      evidence: "镜头切回货栈北墙，周叙确认巷口无人后撬开半块松动青砖，把油纸包着的手抄盐票塞了进去。",
      source: "sync",
      archivedAtFloor: 18,
    },
  ];

  state.micro.lastSyncedFloor = 26;
  state.micro.inWorldTimeAnchor = "深秋 · 离港北行前夜";
  state.micro.recentFacts = [
    {
      id: "EV_F14_1",
      floor: 14,
      swipeId: 0,
      branchSig: mkSig(14),
      fact: "《海风晚报》记者顾明微怀疑陈屿是盐务署雇来替码头平账的中间人。",
      epistemicType: "belief",
      certainty: "confirmed",
      involvedEntities: ["顾明微", "陈屿"],
      holders: ["顾明微"],
      evidence: "顾明微合上采访本冷笑：“盐务署的人向来爱在雾天跑码头，你袖口还沾着账房的蓝墨。”",
      relatedIds: ["EV_F10_1"],
      source: "sync",
    },
    {
      id: "EV_F18_1",
      floor: 18,
      swipeId: 0,
      branchSig: mkSig(18),
      fact: "陈屿按约将周叙的口信带到了城南济生药铺，并顺手替周母结清了半月抓药欠账；旁观的顾明微证实并非盐务署差事，误会解开了一半。",
      epistemicType: "fact",
      certainty: "confirmed",
      involvedEntities: ["陈屿", "周叙", "顾明微"],
      holders: ["陈屿", "顾明微"],
      evidence: "药铺掌柜收下银元写好收据，顾明微站在雨檐下看了半晌，终于收起那股审讯似的锋芒。",
      relatedIds: ["EV_F10_1", "EV_F14_1"],
      source: "sync",
    },
    {
      id: "EV_F22_1",
      floor: 22,
      swipeId: 0,
      branchSig: mkSig(22),
      fact: "盐运码头贴出十日清账告示，周叙未在约定茶楼现身，只留下一张折成船形的白纸。",
      epistemicType: "fact",
      certainty: "confirmed",
      involvedEntities: ["陈屿", "周叙"],
      holders: ["陈屿"],
      evidence: "跑堂说穿灰布长衫的账房先生傍晚来坐了一盏茶，看见街口稽查队路过便匆匆走了。",
      relatedIds: ["EV_F10_1"],
      source: "sync",
    },
    {
      id: "EV_F24_1",
      floor: 24,
      swipeId: 0,
      branchSig: mkSig(24),
      fact: "陈屿北上办差前夜，林砚亲口承认自己本名沈砚，并将半枚刻着渡轮编号的铜钥匙交给陈屿保管，约定回来后再算清三年前那笔旧账。",
      epistemicType: "fact",
      certainty: "confirmed",
      involvedEntities: ["陈屿", "林砚"],
      holders: ["陈屿", "林砚"],
      evidence: "林砚把冰凉的半枚铜钥匙推过柜台：“我本名沈砚。这把钥匙你带在身上，比留在雾港稳妥。”",
      relatedIds: ["EV_F6_1"],
      source: "sync",
    },
    {
      id: "EV_F26_PLAN",
      floor: 26,
      swipeId: 0,
      branchSig: mkSig(26),
      fact: "陈屿打算在北上办完公事后立刻乘早班轮渡回雾港核对灯塔旧档。",
      epistemicType: "plan",
      certainty: "confirmed",
      involvedEntities: ["陈屿"],
      holders: ["陈屿"],
      evidence: "心里盘算着返程船期。",
      source: "sync",
    },
  ];

  // Build realistic RawChatMessage timeline (floors 0..26)
  const chat: RawChatMessage[] = Array.from({ length: 27 }, (_, idx) => ({
    mes: "",
    is_user: idx % 2 === 1,
    is_system: true,
    swipe_id: 0,
  }));

  const setTurn = (floor: number, isUser: boolean, prose: string, summary?: string) => {
    chat[floor] = {
      mes: summary ? `<summary>${summary}</summary>\n${prose}` : prose,
      is_user: isUser,
      is_system: false,
      swipe_id: 0,
    };
  };

  setTurn(
    0,
    false,
    "秋末海雾漫过雾港码头的石阶，远处的雾笛低沉地响了两声。你提着皮箱走出客栈，湿冷的咸风扑面而来。",
    "初抵秋末海雾笼罩的雾港码头。"
  );
  setTurn(3, true, "我在石阶口的茶摊坐下要了碗粗茶，顺口问阿婆老巷里的修钟铺还开不开门。");
  setTurn(
    4,
    false,
    "茶摊阿婆麻利地倒了碗热粗茶，指了指巷尾那块褪色木牌：“林师傅性子冷，可手艺绝。今秋海雾重得反常，你趁天没黑早些去吧。”"
  );
  setTurn(5, true, "我顺着青石巷找到修钟铺，推门进去，目光落在柜台后那口停在三点一刻的黄铜挂钟上。");
  setTurn(
    6,
    false,
    "修钟铺里满是机油和旧木头的气味。林砚头也不抬地拨紧手里的游丝，见你盯着那口黄铜挂钟，指节微微发白：“三年前停了之后就没再上过发条。外头雨大了，要避雨就坐里间吧。”"
  );
  setTurn(9, true, "傍晚路过盐运码头时，看见账房周叙在货栈阴影里朝我招手，我放慢脚步靠过去。");
  setTurn(
    10,
    false,
    "周叙压低帽檐，把一张折成小块的药方角塞进你掌心：“陈先生，明天若进城，劳烦替我给城南济生药铺带句口信——只说‘账期宽限三日’，千万别提我的名字。七日后老茶楼见，我把旧盐票抄本交给你。”"
  );
  setTurn(
    12,
    false,
    "【切镜 · 码头北墙】你离开货栈后，潮气更重了。镜头切回货栈北墙，周叙确认巷口无人后撬开半块松动青砖，把油纸包着的手抄盐票塞了进去，又仔细抹平砖缝上的湿泥。"
  );
  setTurn(13, true, "第二天一早我离开码头往城南走，在报亭边买报纸时撞见一位拿相机和采访本的年轻女子。");
  setTurn(
    14,
    false,
    "《海风晚报》的记者顾明微合上采访本冷笑了一声：“盐务署的人向来爱在雾天跑码头，你袖口还沾着账房的蓝墨，别装作只是过客。”她显然认定你是盐务署雇来平账的中间人。"
  );
  setTurn(17, true, "我没有和顾明微争辩，径直去城南济生药铺按约传了口信，又顺手替周母把半个月的药费结清。");
  setTurn(
    18,
    false,
    "药铺掌柜收下银元写好收据。站在雨檐下看完全程的顾明微沉默了半晌，终于收起那股审讯似的锋芒：“看来我猜错了一半——盐务署的差役可不会自掏腰包替账房老母抓药。”"
  );
  setTurn(21, true, "第七日傍晚我如约来到老茶楼二楼靠窗的位子，等了足足一炷香，向跑堂打听周叙来没来过。");
  setTurn(
    22,
    false,
    "跑堂擦了擦桌子，递来一张折成小船的白纸：“那位穿灰布长衫的账房先生傍晚来坐了一盏茶，看见街口盐运稽查队贴清账告示，放下这张纸就匆匆从后门走了。”"
  );
  setTurn(23, true, "次日一早我必须乘船北上处理公事十日，临行前夜再次推开修钟铺的门向林砚道别。");
  setTurn(
    24,
    false,
    "灯影下，林砚终于把柜台后那口挂钟擦干净，推过来半枚刻着渡轮编号的铜钥匙。“陈屿，有件事该在你走前说清——我本名沈砚，三年前那艘沉船的司仪。这把钥匙你带在身上，比留在雾港稳妥。等你回来，我们再把那笔旧账算清。”"
  );
  setTurn(25, true, "我收好半枚铜钥匙，告诉沈砚十日内办完北边的差事就回雾港，让他在铺子里照看好自己。");
  setTurn(
    26,
    false,
    "次日清晨汽笛长鸣，客轮缓缓驶离灰白海雾。码头石阶在视野里缩成一条细线，雾港里的人和账簿都被留在了渐远的潮声之后。"
  );

  const demoOffscreenActors: OffscreenActorDossier[] = [
    {
      id: "ACT_ZHOUXU",
      name: "周叙",
      departedAtFloor: 22,
      lastKnownLocation: "雾港盐运码头 · 旧货栈区",
      ownGoals: ["保住城南病母安稳", "在清账前保住手抄旧盐票底账不被毁灭"],
      capabilities: ["熟悉码头票据流转与账目暗记", "善于隐匿行踪"],
      knownInfo: ["稽查队贴出十日清账告示", "陈屿已替母亲结清药费且守口如瓶"],
      blindSpots: ["不知陈屿已北上十日归期未定", "不知林砚的真实身份"],
      resources: ["手抄旧盐票副本", "城南药铺掌柜的隐蔽传话渠道"],
      relationships: ["对陈屿既感激又谨慎", "被盐运账房暗中盯防"],
      unresolvedStakesWithPc: ["老茶楼未赴的盐票交割之约", "城南药铺人情债"],
      playerRelevance: "high_unresolved",
      currentTrajectory: "在清账窗口关闭前寻找可靠藏匿点或备选离港途径",
      linkedClockId: "CLK_SALT_AUDIT",
    },
    {
      id: "ACT_LINYAN",
      name: "林砚（沈砚）",
      departedAtFloor: 24,
      lastKnownLocation: "旧港老巷 · 修钟铺",
      ownGoals: ["暗中核实三年前渡轮值班表", "查清谁在最近重新打听旧钟编号"],
      capabilities: ["机械钟表与老式船锁专精", "旧港码头底层的老相识"],
      knownInfo: ["陈屿带走了半枚铜钥匙且十日内返港", "码头近日风声变紧"],
      blindSpots: ["尚未掌握周叙手里有完整盐票底账"],
      resources: ["修钟铺掩护身份", "老船工口风"],
      relationships: ["对陈屿已敞开真名，但不愿贸然把陈屿拖入险地"],
      unresolvedStakesWithPc: ["半枚铜钥匙与归港后共算旧账的约定"],
      playerRelevance: "high_unresolved",
      currentTrajectory: "借修表之名收集旧船工证言，等待关键拼图与陈屿返港",
    },
    {
      id: "ACT_GUMINGWEI",
      name: "顾明微",
      departedAtFloor: 18,
      lastKnownLocation: "《海风晚报》编辑部与档案馆",
      ownGoals: ["写出经得起对质的沉船赔款深度报道", "核实药铺与盐运账房的资金关联"],
      capabilities: ["新闻调查、档案检索与舆论杠杆"],
      knownInfo: ["陈屿并非盐务署差役", "城南药铺与周叙有关"],
      blindSpots: ["不知半枚铜钥匙与沈砚旧名"],
      resources: ["报馆专栏版面", "市政档案馆借阅证"],
      relationships: ["与陈屿尚在半信半疑的潜在合作边缘"],
      unresolvedStakesWithPc: ["报社调查线与陈屿手头线索的交叉可能"],
      playerRelevance: "moderate_living",
      currentTrajectory: "按记者节奏查证公开赔款档案，准备下一篇专栏",
      linkedClockId: "CLK_PRESS_RUMOR",
    },
    {
      id: "ACT_TEAGRANNY",
      name: "茶摊阿婆",
      departedAtFloor: 4,
      lastKnownLocation: "旧港石阶口茶摊",
      ownGoals: ["趁秋末天冷前把粗茶摊收好过冬"],
      capabilities: ["泡茶与市井闲聊"],
      knownInfo: ["一位外地客来问过修钟铺的路"],
      blindSpots: ["对码头风波一无所知"],
      resources: ["几把旧茶壶"],
      relationships: ["仅与陈屿有一碗茶之缘"],
      unresolvedStakesWithPc: [],
      playerRelevance: "background_passerby",
      currentTrajectory: "每日照常出摊收摊",
    },
  ];

  return {
    scenarioId: "mist_harbor",
    title: "雾港旧约",
    subtitle: "26 楼长线悬疑人情 · 含 F24 身份揭示、F12 旁观切镜、F6 未揭私密隔离与多角色离港生态",
    genreLabel: "悬疑人情 · 内置演示",
    userName,
    charName: "林砚",
    chatBindingKey,
    state,
    chat,
    sourceOrigin: "builtin_demo",
    auditSecretMarkers: [
      secretVaultMarker,
      secretMastermindMarker,
      secretCodewordMarker,
      secretVerdictMarker,
      unlandedSparkMarker,
      unrevealedNpcDormantMarker,
    ],
    demoOffscreenActors,
  };
}

/**
 * Scenario 2 — 《雨夜书店》(12 floors · quiet slice-of-life & emotional restraint)
 * Proves Curator & Offscreen Ecology work gracefully for non-conspiracy, warm everyday RP
 * without fabricating artificial drama or turning mundane life into a plot thriller.
 */
export function createRainyBookshopScenario(): CuratorSourceBundle {
  const chatBindingKey = "rainy_bookshop_v54::suhe";
  const userName = "林深";
  const state = createDefaultState(chatBindingKey);
  state.chatSessionId = "sess_rainy_bookshop";

  state.macro.initialized = true;
  state.macro.initializedAtFloor = 2;
  state.macro.lastBrainFloor = 10;
  state.macro.genreDNA = {
    primaryAxis: "慢热日常与情感留白",
    secondaryAxis: "旧书修复与温和陪伴",
    dramaCeiling: "cozy",
    toneGuardrail: "低戏剧冲突，重生活温度与细微承诺",
    loreRichness: "sparse",
  };
  state.macro.arcWave = {
    volumeNumber: 1,
    volumeTitle: "雨夜书店·秋灯未歇",
    dramaticQuestion: "在平淡的借书、修书与暂别里，彼此如何慢慢走近",
    tidalPhase: "seeding",
    readinessNotes: "保持轻柔日常，无需制造外部危机",
    nextHorizonHint: "【幕后未发】冬至前一起整理阁楼旧刊",
    nonSpoilerGuard: "勿强行制造误会或狗血冲突",
  };

  const secretDiaryMarker = "苏禾抽屉里锁着未寄出的辞职信草稿";
  state.macro.backstageVault = `【幕后心理底色】${secretDiaryMarker}，她还在犹豫要不要把书店迁去老街，暂未向林深开口。`;
  state.macro.latestBrainNotes = `编剧备忘：不要过早暴露${secretDiaryMarker}。`;

  state.macro.characterArcs = [
    {
      id: "ARC_SUHE",
      name: "苏禾",
      armor: "按借书规矩与客气笑意维持安静边界",
      fracture: "对老店未来略有犹豫，但珍惜眼下安静的陪伴",
      shiftEvidence: "F12 收回修好的诗集后，第一次把阁楼备用钥匙放在明处",
      nextCatalyst: "晚秋一起整理阁楼旧刊的温和契机",
    },
    {
      id: "ARC_LUQING",
      name: "陆青",
      armor: "随性潇洒的古籍装帧师",
      fracture: "热衷旧纸修复，总想替老友的书店寻些好书",
      shiftEvidence: "F10 临行把修书工具盒留给林深，约好归来喝茶",
      nextCatalyst: "邻市修完地方志后携茶归来",
    },
  ];

  state.macro.relationNotes = [
    {
      id: "RN_BK_1",
      subject: "苏禾",
      note: "最初只按借书卡登记规矩收押金；F6 之后主动免掉林深的押金，还在靠窗桌上固定留出一盏台灯。",
      floor: 6,
      status: "active",
    },
    {
      id: "RN_BK_2",
      subject: "陆青",
      note: "同好之交，走前把一套装帧胶水与修书工具暂存在书店，嘱托林深顺手帮苏禾照看梅雨季受潮的诗集。",
      floor: 10,
      status: "active",
    },
  ];

  const mkSig = (floor: number) => computeBranchSig({ chatBindingKey, floor, swipeId: 0 });
  state.micro.lastSyncedFloor = 12;
  state.micro.inWorldTimeAnchor = "晚秋 · 连绵细雨的周六夜";
  state.micro.recentFacts = [
    {
      id: "BK_F4_1",
      floor: 4,
      swipeId: 0,
      branchSig: mkSig(4),
      fact: "林深在旧书店借走一本散页的绝版诗集，答应苏禾下个雨夜前修补好书脊归还。",
      epistemicType: "fact",
      certainty: "confirmed",
      involvedEntities: ["林深", "苏禾"],
      holders: ["林深", "苏禾"],
      evidence: "苏禾把牛皮纸书袋折好递过来：“慢点修没关系，别用太硬的胶。”",
      source: "sync",
    },
    {
      id: "BK_F8_1",
      floor: 8,
      swipeId: 0,
      branchSig: mkSig(8),
      fact: "苏禾一度以为林深只是顺路躲雨的过客，并不指望那本破旧诗集真的会按时送回。",
      epistemicType: "belief",
      certainty: "confirmed",
      involvedEntities: ["苏禾", "林深"],
      holders: ["苏禾"],
      evidence: "她轻声笑说前两天还以为林深只是躲雨路过，压根没指望那本散页诗集还能见着影。",
      relatedIds: ["BK_F4_1"],
      source: "sync",
    },
    {
      id: "BK_F10_1",
      floor: 10,
      swipeId: 0,
      branchSig: mkSig(10),
      fact: "古籍装帧师陆青动身去邻市修补地方志两周，临行前把一套修书工具借给林深，并约定回来后请两人喝新焙乌龙。",
      epistemicType: "fact",
      certainty: "confirmed",
      involvedEntities: ["林深", "陆青", "苏禾"],
      holders: ["林深", "陆青", "苏禾"],
      evidence: "陆青背着帆布包来道别，说要去邻市档案馆修两周地方志，约定回来后带新焙乌龙一起喝茶。",
      source: "sync",
    },
    {
      id: "BK_F12_1",
      floor: 12,
      swipeId: 0,
      branchSig: mkSig(12),
      fact: "林深用陆青留下的棉线和浆糊修好诗集书脊，如约在雨夜归还给苏禾；苏禾收下诗集后，第一次主动把阁楼备用钥匙放进吧台抽屉明处。",
      epistemicType: "fact",
      certainty: "confirmed",
      involvedEntities: ["林深", "苏禾"],
      holders: ["林深", "苏禾"],
      evidence: "苏禾细细摸过书脊接口，把阁楼备用钥匙放回明处：“以后晚来不用在门口等雨停，灯亮着就直接推门。”",
      relatedIds: ["BK_F4_1", "BK_F8_1"],
      source: "sync",
    },
  ];

  const chat: RawChatMessage[] = Array.from({ length: 13 }, (_, idx) => ({
    mes: "",
    is_user: idx % 2 === 1,
    is_system: true,
    swipe_id: 0,
  }));

  const setTurn = (floor: number, isUser: boolean, prose: string) => {
    chat[floor] = { mes: prose, is_user: isUser, is_system: false, swipe_id: 0 };
  };

  setTurn(0, false, "晚秋细雨斜斜敲在旧书店的玻璃橱窗上，风铃轻响，屋内飘着淡淡的旧纸与橘皮茶香。");
  setTurn(4, false, "苏禾把那本散页的绝版诗集装进牛皮纸袋递给你：“借你带回去慢慢看，若能帮忙把书脊重新黏好就更好了，慢点修没关系，别用太硬的胶。”你答应下个雨夜前修好归还。");
  setTurn(8, false, "窗外雨声渐密，苏禾替你续上半杯温茶，轻声笑说：“其实前两天我还以为你只是躲雨路过，压根没指望那本散页诗集还能见着影。”");
  setTurn(10, false, "装帧师陆青背着帆布包来道别，说要去邻市档案馆修两周地方志。他把一盒棉线与骨刀留给林深，约定回来后带新焙乌龙一起喝茶。");
  setTurn(12, false, "你把修补平整的诗集放在吧台灯下。苏禾细细摸过书脊接口，眉眼弯下来，把阁楼备用钥匙放回明处：“以后晚来不用在门口等雨停，灯亮着就直接推门。”");

  const demoOffscreenActors: OffscreenActorDossier[] = [
    {
      id: "ACT_LUQING",
      name: "陆青",
      departedAtFloor: 10,
      lastKnownLocation: "邻市旧档案馆修复室",
      ownGoals: ["按期修完清末地方志残卷", "顺路寻访一家老茶庄带回炭焙乌龙"],
      capabilities: ["古籍装帧与纸张补配"],
      knownInfo: ["林深和苏禾常在雨夜书店碰面"],
      blindSpots: ["不知书店租金近期悄然上涨"],
      resources: ["修复室工作台与同行口碑"],
      relationships: ["苏禾的老友，林深的新熟人"],
      unresolvedStakesWithPc: ["归来后共饮新茶与归还装帧工具盒之约"],
      playerRelevance: "moderate_living",
      currentTrajectory: "在邻市踏实修书，偶有发现一本与书店旧藏能凑成对的散册",
    },
    {
      id: "ACT_DELIVERY",
      name: "送信邮差",
      departedAtFloor: 2,
      lastKnownLocation: "老街邮局",
      ownGoals: ["雨天按时送完片区信件"],
      capabilities: ["骑车送信"],
      knownInfo: ["书店常收旧书包裹"],
      blindSpots: ["不了解店内人物故事"],
      resources: ["绿色邮车"],
      relationships: ["点头之交"],
      unresolvedStakesWithPc: [],
      playerRelevance: "background_passerby",
      currentTrajectory: "照常投递片区信件",
    },
  ];

  return {
    scenarioId: "rainy_bookshop",
    title: "雨夜书店",
    subtitle: "12 楼日常慢热与情感留白 · 验证非权谋/非危机故事的温和绘卷与克制场外生态",
    genreLabel: "慢热日常 · 内置演示",
    userName,
    charName: "苏禾",
    chatBindingKey,
    state,
    chat,
    sourceOrigin: "builtin_demo",
    auditSecretMarkers: [secretDiaryMarker],
    demoOffscreenActors,
  };
}

export function listBuiltinCuratorScenarios(): CuratorSourceBundle[] {
  return [createMistHarborScenario(), createRainyBookshopScenario()];
}
