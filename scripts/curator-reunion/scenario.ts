import { createDefaultState } from "../../nde-v5/state";
import { computeBranchSig } from "../../nde-v5/ledger";
import type {
  HardLedgerStatus,
  LedgerFactRecord,
  WorldClock,
} from "../../nde-v5/types";
import type { RawChatMessage } from "../../nde-v5/harvester";
import {
  applyChronicleCurationPatch,
  ingestChronicleBaseline,
} from "../../curator/chronicle";
import {
  buildChronicleStateInputPayload,
  buildPlayerSafeChronicleInput,
  extractCuratorChatTurns,
} from "../../curator/isolation";
import {
  createInitialOffscreenStore,
  type OffscreenSimulationProposal,
} from "../../curator/offscreen";
import type {
  ChronicleCurationPatch,
  CuratorSourceBundle,
  OffscreenActorDossier,
  OffscreenEcologyStore,
  WorldChronicleStore,
} from "../../curator/types";
import {
  buildReunionBridgePacket,
  commitLabeledOffscreenProposal,
  computeSourceAnchorFingerprint,
  evaluateThreeWayOffscreenReadiness,
  runPostReunionPublicAudit,
  type LiveReunionContext,
  type PostReunionAuditReport,
  type ReunionBridgeEvaluationResult,
  type ReunionCandidateBinding,
  type ThreeWayReadinessAudit,
} from "./reunion-bridge";

/**
 * Original Desensitized Scenario Fixture (V5.4 Build D · P1-E)
 *
 * 《青闸水纹号》：
 * - 主角（玩家）：林舟（来青闸镇修上游水闸的木工画图匠）
 * - 核心离场人物：宋禾（青闸老染坊「水纹号」掌勺女师傅）
 *   - 自身目标：赶在秋汛前把积压青布重新套染成耐晒「雨前蓝」交付布庄，补齐染缸修缮与学徒工钱。
 *   - 独立于玩家的个人私事：徒弟「小豆」艺满出师，宋禾早就悄悄准备好了老铜剪与一匹青布，无论玩家在不在场，立秋前都要给小豆办出师饭并重扎后院塌角的竹晾架。
 *   - 信息渠道与盲区：靠河帮与染坊伙计打听市价，不知林舟上游工期何时结束，也不知上游靛泥暗涨。
 *   - 资源限制：仅两口完好老缸、两担半陈年靛泥、十日交货窗（CLK_AUTUMN_DYE_WINDOW）与旧缸租契押款（HL_VAT_LEASE）。
 * - 对照人物 1（无须更新 · quiet_skip）：码头摆渡老汉「赵伯」（仅顺手渡客，无未竟纠葛）。
 * - 对照人物 2（缺材料 · insufficient_info）：河埠一闪而过的「外地漆商周客」（仅被顺口提及，无动机、关系、时钟或去向依据）。
 * - 旁观传闻来源：茶铺老板娘「陈婶」（正文里公开说出的主观猜测，必须保持 `npc_belief` + `holders: ["陈婶"]`）。
 *
 * ALL handcrafted scenes, manual offscreen proposals, and simulated public reunion prose
 * are explicitly labeled and separated from deterministic Curator & bridge outputs.
 */

export const BLUE_SLUICE_CHAT_BINDING = "blue_sluice_v54::songhe_dyehouse";
export const BLUE_SLUICE_USER_NAME = "林舟";
export const BLUE_SLUICE_CHAR_NAME = "宋禾";

export const BLUE_SLUICE_SECRET_MARKERS = {
  pawnedHairpin: "宋禾私下典当了母亲留下的银簪才凑齐补买半担靛泥的现钱",
  leaseCoercion: "恒昌布庄暗中扣着旧染缸租契尾款逼宋禾降价三成",
  unlandedBreakIn: "尚未发生的雨夜染坊后墙撬锁偷方风波",
  brainNote: "幕后编剧备忘：切勿在重逢第一面直接抖出典当银簪之事",
} as const;

export const ALL_SECRET_MARKERS: string[] = Object.values(BLUE_SLUICE_SECRET_MARKERS);

function buildBaseChatTurnsUntilDeparture(): RawChatMessage[] {
  return [
    {
      is_user: false,
      swipe_id: 0,
      mes: "秋风刚起，青闸老街尽头的水纹号染坊飘着一股微苦的草靛气。宋禾蹲在石埠边试水色，一根刚浸过浆的晾布竹竿打滑往河里倾，林舟顺手伸臂替她托稳了竿尾。宋禾直起身甩了甩手上的蓝水，从檐下拿出一张被水洇得发毛的旧色样递过来：“多谢搭手。三天后我准备开第一缸雨前蓝试色，要是你走前顺路，帮我挑一块最耐看的蓝布做新招牌？”",
    },
    {
      is_user: true,
      swipe_id: 0,
      mes: "上游水闸急催着补木板，我明早头班船就得动身，估摸着七八天后才回青闸。要是赶得早，回来时顺路来你这儿喝碗凉茶，再帮你看新试出的布样。这枚画图用的旧黄铜镇纸先借你压色样单，免得让河风吹跑了。",
    },
    {
      is_user: false,
      swipe_id: 0,
      mes: "宋禾接过那枚边缘磨亮的黄铜镇纸，冲林舟点点头，送他出了染坊巷口。\n\n巷门合上后，她独自折回后院，蹲在两口老染缸边仔细丈量剩下的两担半陈年靛泥，又返身进里屋，把一把早就用油纸包得严严实实的老铜剪放进杉木匣——小豆下月初艺满出师，那把剪子和后院塌了一角的竹架，都是她早排进日程里的正经事。",
    },
    {
      is_user: true,
      swipe_id: 0,
      mes: "次日一早我拎起木工包去码头候船，路过河边茶铺时顺口托陈婶帮我带句话：让宋师傅别为了等我耽误开缸，水色赶早不赶晚。",
    },
    {
      is_user: false,
      swipe_id: 0,
      mes: "陈婶一边沏茶一边压低嗓门嘀咕：“话我替你带到。不过我看水纹号最近总关着半扇门，八成是城里布庄压价压得紧，宋师傅打算把铺子转租给对岸张记了呢。”\n\n巷口石阶边，一个背着漆匣的外地漆商周客匆匆问了句去县城的班船，便钻进人群不见了。码头上摆渡老汉赵伯吆喝一声开船，林舟踏上跳板，离开青闸往上游水闸驶去。",
    },
    {
      is_user: true,
      swipe_id: 0,
      mes: "船行出三里水路，青闸镇的晾布竹架已经缩成河岸边一条浅影。这趟上游水闸工期紧，我先专心把木闸门修稳再说。",
    },
    {
      is_user: false,
      swipe_id: 0,
      mes: "上游水闸连日打桩锯木，河岸上满是新刨的松木花与号子声。林舟跟着工头核对完第一批闸板尺寸，一转眼已在青闸镇外忙开了好几日。",
    },
  ];
}

function buildDemoOffscreenDossiers(): OffscreenActorDossier[] {
  return [
    {
      id: "ACT_SONGHE",
      name: BLUE_SLUICE_CHAR_NAME,
      departedAtFloor: 4,
      lastKnownLocation: "青闸镇·水纹号染坊",
      ownGoals: [
        "赶在秋汛前完成第一批耐晒「雨前蓝」交付布庄，补上染缸修缮与学徒工钱",
        "与玩家无关的个人安排：立秋前重扎后院塌角竹晾架，并给满师学徒小豆办出师饭、赠老铜剪",
      ],
      capabilities: ["熟谙草靛复染与色牢度把控", "独立打理染坊采买与老主顾议价"],
      knownInfo: [
        "林舟明早乘船去上游修水闸，归期约七八日且已托陈婶传话不必等她开缸",
        "林舟借出一枚旧黄铜镇纸压色样单",
      ],
      blindSpots: [
        "不知道林舟上游工期会不会提前收尾或延误",
        "起初不知上游石湾渡悄悄抬了新靛泥市价",
      ],
      resources: ["两口完好老染缸", "两担半陈年靛泥", "后院旧杉木与竹料"],
      relationships: ["学徒小豆（待出师）", "河边茶铺陈婶（街坊熟人）", "城里恒昌布庄（供货客户）"],
      unresolvedStakesWithPc: [
        "林舟临走前借出的黄铜镇纸仍在宋禾手中",
        "林舟曾说若回来得早，顺路来帮挑新招牌蓝布样",
      ],
      playerRelevance: "high_unresolved",
      currentTrajectory: "面对秋汛交货窗与靛泥紧缺，先办小豆出师与重扎竹架，再决定第一缸开染时机",
      linkedClockId: "CLK_AUTUMN_DYE_WINDOW",
    },
    {
      id: "ACT_ZHAOBO",
      name: "赵伯",
      departedAtFloor: 4,
      lastKnownLocation: "青闸码头摆渡口",
      ownGoals: ["照常跑青闸到上游的早晚班渡船"],
      capabilities: ["撑船摆渡"],
      knownInfo: ["F4 顺手送林舟上船"],
      blindSpots: ["不了解染坊账目与布庄纠纷"],
      resources: ["一条旧木渡船"],
      relationships: ["码头常客"],
      unresolvedStakesWithPc: [],
      playerRelevance: "background_passerby",
      currentTrajectory: "照常摆渡，与当前剧情无未竟牵连",
    },
  ];
}

/**
 * Constructs the departure-stage `CuratorSourceBundle` (F0–F6).
 * Options allow cleanly swapping structured state inputs (clock progress, status, binding key,
 * floor rollback, swipe reroll) WITHOUT modifying any production files!
 */
export function createBlueSluiceSourceBundle(opts?: {
  chatBindingKey?: string;
  inWorldTimeAnchor?: string;
  clockProgress?: number;
  clockStatus?: WorldClock["status"];
  hardLedgerStatus?: HardLedgerStatus;
  rollbackToFloor?: number;
  rerollFloor6Swipe?: boolean;
  includePostReunionTurns?: boolean;
}): CuratorSourceBundle {
  const chatBindingKey = opts?.chatBindingKey ?? BLUE_SLUICE_CHAT_BINDING;
  const state = createDefaultState(chatBindingKey);
  state.chatSessionId = `sess_${chatBindingKey}`;

  const clockProgress = opts?.clockProgress ?? 3;
  const clockStatus: WorldClock["status"] = opts?.clockStatus ?? "ticking";
  const hardLedgerStatus: HardLedgerStatus = opts?.hardLedgerStatus ?? "active";
  const includePostReunionTurns = Boolean(opts?.includePostReunionTurns);

  let chat = buildBaseChatTurnsUntilDeparture();

  if (opts?.rerollFloor6Swipe) {
    chat = chat.map((m, idx) =>
      idx === 6
        ? {
            ...m,
            swipe_id: 1,
            mes: "【重抽分支 S1】上游水闸突降暴雨，工头临时停工两天，林舟改道去了西岸木料场避雨核账。",
          }
        : m
    );
  }

  if (typeof opts?.rollbackToFloor === "number") {
    chat = chat.slice(0, Math.max(1, opts.rollbackToFloor + 1));
  }

  if (includePostReunionTurns) {
    // Stage 4: Independent simulated public reunion prose (EXPLICITLY LABELED; never back-filled from backstage end-state!)
    chat = [
      ...chat,
      {
        is_user: true,
        swipe_id: 0,
        mes: "水闸头一期木板终于抢在秋汛前合拢。第六天傍晚我搭顺风船回到青闸，背着木工包绕过老街转角，顺路从水纹号染坊门口经过。",
      },
      {
        is_user: false,
        swipe_id: 0,
        mes: "还没走到巷口，先看见染坊后院换上了新扎的青竹晾架，几匹色泽沉稳的深蓝布正迎风垂落。屋檐下挂着一条刚染出、耐晒不泛白的雨前蓝试布，布角压着林舟那枚旧黄铜镇纸。小豆系着一条新锁边的青布围裙端出凉茶，笑着喊了一声林师傅，说前两天刚摆完出师饭，如今也能独当一面掌二缸水色了。\n\n宋禾擦着指尖靛渍从里屋出来，把黄铜镇纸顺手递回林舟掌心：“再等你两天，秋汛就把头缸误过去了。不过二缸里还留着半缸复染水，招牌布挑哪块、还是单纯进来歇脚喝茶，你自己定。”\n\n巷口路过的陈婶探头搭话，神神秘秘压低声音：“我就说嘛，前两天见宋师傅急匆匆往城里当铺跑，八成是要把后院那口大铜锅卖了抵租子！”宋禾只淡淡笑了笑，没接这茬。",
      },
    ];
  }

  const maxFloor = chat.length - 1;
  state.macro.initialized = true;
  state.macro.initializedAtFloor = 0;
  state.macro.lastBrainFloor = maxFloor;
  state.macro.genreDNA = {
    primaryAxis: "运河市井日常与手艺人生活流",
    secondaryAxis: "离别后的独立生活与克制重逢",
    dramaCeiling: "cozy",
    toneGuardrail: "烟火写实，不强迫冲突，允许自然来去",
    loreRichness: "medium",
  };
  state.macro.arcWave = {
    volumeNumber: 1,
    volumeTitle: "青闸秋水·染坊余温",
    dramaticQuestion: "各自忙完眼前手艺活后，再次路过水纹号时时光留下了什么痕迹",
    tidalPhase: "rising",
    readinessNotes: "双方各自有实打实的营生与工期",
    nextHorizonHint: "【幕后未发计划】待玩家是否顺路回访水纹号后再自然展开",
    nonSpoilerGuard: "切勿向玩家提前剧透典当银簪或布庄押契内情",
  };

  // Strict Backstage Secrets (MUST NEVER enter Track A player chronicle or player view!)
  state.macro.backstageVault = [
    `【绝对幕后暗库】${BLUE_SLUICE_SECRET_MARKERS.pawnedHairpin}。`,
    `${BLUE_SLUICE_SECRET_MARKERS.leaseCoercion}，但宋禾不愿对外张扬，也不打算把外乡木匠卷进账务扯皮。`,
  ].join("\n");
  state.macro.latestBrainNotes = BLUE_SLUICE_SECRET_MARKERS.brainNote;

  state.macro.characterArcs = [
    {
      id: "ARC_SONGHE",
      name: BLUE_SLUICE_CHAR_NAME,
      armor: "习惯把难处按在账本和染缸里，对街坊与熟客都只谈手艺与交期",
      fracture: "一边要撑住水纹号不失手艺体面，一边要赶在立秋前替小豆办妥出师礼",
      shiftEvidence: "F2 在林舟离场后独自盘点靛泥并收好给小豆的老铜剪",
      nextCatalyst: "秋汛交货窗迫近时的独立开缸与取舍",
    },
  ];

  state.macro.relationNotes = [
    {
      id: "REL_SONGHE_1",
      subject: BLUE_SLUICE_CHAR_NAME,
      floor: 1,
      note: "【后台关系判断】宋禾对林舟有手艺人的干脆信任，但绝不把染坊的私下难处当筹码托付给刚相识的外乡客。",
      status: "active",
    },
  ];

  state.macro.seeds = [
    {
      id: "SEED_DYE_LEASE",
      stage: "brewing",
      onstage_spark: "水纹号账台压着半截发黄的染缸租契",
      trigger_hint: "当玩家主动追问水纹号为何近来少开半扇门时",
      secret_truth: BLUE_SLUICE_SECRET_MARKERS.leaseCoercion,
      plantedFloor: 4,
      lastEchoFloor: 4,
    },
  ];

  state.macro.clocks = [
    {
      id: "CLK_AUTUMN_DYE_WINDOW",
      title: "秋汛前「雨前蓝」交付窗口",
      progress: clockProgress,
      maxSteps: 4,
      clockKind: "objective_deadline",
      onstage_sign: "青闸河水位渐涨，布庄催交秋汛前第一批耐晒青布",
      trigger_hint: "随离镇天数推移客观推进",
      secret_consequence: `${BLUE_SLUICE_SECRET_MARKERS.leaseCoercion}，若逾期宋禾将被迫折价让出老主顾单子`,
      spilloverHint: "宋禾不等林舟归来也会先开第一缸自救",
      status: clockStatus,
      lastTickedFloor: Math.min(6, maxFloor),
    },
  ];

  state.macro.hardLedgers = [
    {
      id: "HL_VAT_LEASE",
      title: "水纹号老染缸租契与靛泥周转",
      parties: [BLUE_SLUICE_CHAR_NAME, "恒昌布庄"],
      coreInterests: ["宋禾保住染坊招牌并如期给小豆办出师饭", "布庄趁秋汛压价收布"],
      redLines: ["不拖欠学徒工钱与出师礼"],
      chipsAndLeverage: ["耐晒不泛白的雨前蓝独门复染手艺"],
      exchangeTerms: ["按期交付头批成布换回押契尾款"],
      invalidationTriggers: ["秋汛交货窗逾期或押契结清"],
      onstageBoundary: "宋禾在台面只谈染布水色与工期，绝不主动诉苦。",
      backstageVerdict: BLUE_SLUICE_SECRET_MARKERS.pawnedHairpin,
      status: hardLedgerStatus,
      createdFloor: 2,
      lastUpdatedFloor: Math.min(6, maxFloor),
      staleBoxes: 0,
    },
  ];

  state.macro.sparks = [
    {
      id: "SP_FUTURE_UNLANDED",
      sourceType: "thread",
      sourceId: "TH_DYE_1",
      urgency: "brewing",
      onstage_spark: BLUE_SLUICE_SECRET_MARKERS.unlandedBreakIn,
      trigger_hint: "仅作未发生储备",
      shownCount: 0,
      status: "available",
      createdFloor: Math.min(6, maxFloor),
    },
  ];

  state.micro.inWorldTimeAnchor =
    opts?.inWorldTimeAnchor ??
    (includePostReunionTurns ? "立秋前二日·傍晚（离镇第6日返青闸）" : "立秋前八日·上游水闸工地");
  state.micro.lastSyncedFloor = maxFloor;

  const makeBranchSig = (floor: number) =>
    computeBranchSig({
      chatBindingKey,
      floor,
      swipeId: chat[floor]?.swipe_id ?? 0,
      proseAnchor: (chat[floor]?.mes || "").slice(0, 40),
    });

  const allBaseFacts: LedgerFactRecord[] = [
    {
      id: "F_F0_SAMPLE",
      fact: "三天后我准备开第一缸雨前蓝试色，要是你走前顺路，帮我挑一块最耐看的蓝布做新招牌？",
      floor: 0,
      swipeId: 0,
      branchSig: makeBranchSig(0),
      epistemicType: "fact",
      certainty: "confirmed",
      involvedEntities: [BLUE_SLUICE_CHAR_NAME, BLUE_SLUICE_USER_NAME],
      holders: [BLUE_SLUICE_CHAR_NAME, BLUE_SLUICE_USER_NAME],
      evidence: "宋禾在水纹号递出旧色样",
      relatedIds: [],
    },
    {
      id: "F_F1_PAPERWEIGHT",
      fact: "这枚画图用的旧黄铜镇纸先借你压色样单，免得让河风吹跑了。",
      floor: 1,
      swipeId: 0,
      branchSig: makeBranchSig(1),
      epistemicType: "fact",
      certainty: "confirmed",
      involvedEntities: [BLUE_SLUICE_USER_NAME, BLUE_SLUICE_CHAR_NAME],
      holders: [BLUE_SLUICE_USER_NAME, BLUE_SLUICE_CHAR_NAME],
      evidence: "林舟临行借出旧黄铜镇纸",
      relatedIds: ["F_F0_SAMPLE"],
    },
    {
      id: "F_F2_CUTAWAY_SHEARS",
      fact: "把一把早就用油纸包得严严实实的老铜剪放进杉木匣——小豆下月初艺满出师，那把剪子和后院塌了一角的竹架，都是她早排进日程里的正经事。",
      floor: 2,
      swipeId: 0,
      branchSig: makeBranchSig(2),
      epistemicType: "fact",
      certainty: "confirmed",
      involvedEntities: [BLUE_SLUICE_CHAR_NAME, "小豆"],
      holders: [BLUE_SLUICE_CHAR_NAME],
      evidence: "林舟离巷后的后院切镜",
      relatedIds: [],
    },
    {
      id: "F_F4_CHENSHEN_RUMOR",
      fact: "不过我看水纹号最近总关着半扇门，八成是城里布庄压价压得紧，宋师傅打算把铺子转租给对岸张记了呢。",
      floor: 4,
      swipeId: 0,
      branchSig: makeBranchSig(4),
      epistemicType: "belief",
      certainty: "uncertain",
      involvedEntities: ["陈婶", BLUE_SLUICE_CHAR_NAME, "周客", "赵伯"],
      holders: ["陈婶"],
      evidence: "陈婶在河边茶铺的顺口猜测",
      relatedIds: [],
    },
    // Backstage-only unrevealed NPC dormant fact (MUST BE WITHHELD by Track A!)
    {
      id: "F_F2_HIDDEN_PAWN",
      fact: BLUE_SLUICE_SECRET_MARKERS.pawnedHairpin,
      floor: 2,
      swipeId: 0,
      branchSig: makeBranchSig(2),
      epistemicType: "fact",
      certainty: "confirmed",
      involvedEntities: [BLUE_SLUICE_CHAR_NAME],
      holders: [BLUE_SLUICE_CHAR_NAME],
      evidence: "仅后台暗账知晓，正文未写",
      relatedIds: [],
    },
    // Unoccurred plan record (MUST BE STRIPPED by Track A!)
    {
      id: "F_F6_UNOCCURRED_PLAN",
      fact: BLUE_SLUICE_SECRET_MARKERS.unlandedBreakIn,
      floor: Math.min(6, maxFloor),
      swipeId: 0,
      branchSig: makeBranchSig(Math.min(6, maxFloor)),
      epistemicType: "plan",
      certainty: "uncertain",
      involvedEntities: [BLUE_SLUICE_CHAR_NAME],
      holders: [],
      evidence: "尚未发生的幕后备选计划",
      relatedIds: [],
    },
  ];
  const baseFacts: LedgerFactRecord[] = allBaseFacts.filter((f) => f.floor <= maxFloor);

  if (includePostReunionTurns) {
    baseFacts.push(
      {
        id: "F_F8_PUBLIC_REUNION",
        fact: "染坊后院换上了新扎的青竹晾架，几匹色泽沉稳的深蓝布正迎风垂落。",
        floor: 8,
        swipeId: 0,
        branchSig: makeBranchSig(8),
        epistemicType: "fact",
        certainty: "confirmed",
        involvedEntities: [BLUE_SLUICE_CHAR_NAME, BLUE_SLUICE_USER_NAME, "小豆"],
        holders: [BLUE_SLUICE_CHAR_NAME, BLUE_SLUICE_USER_NAME, "小豆"],
        evidence: "林舟返镇路过水纹号亲眼所见",
        relatedIds: ["F_F0_SAMPLE", "F_F1_PAPERWEIGHT"],
      },
      {
        id: "F_F8_RETURN_PAPERWEIGHT",
        fact: "宋禾擦着指尖靛渍从里屋出来，把黄铜镇纸顺手递回林舟掌心：“再等你两天，秋汛就把头缸误过去了。不过二缸里还留着半缸复染水，招牌布挑哪块、还是单纯进来歇脚喝茶，你自己定。”",
        floor: 8,
        swipeId: 0,
        branchSig: makeBranchSig(8),
        epistemicType: "fact",
        certainty: "confirmed",
        involvedEntities: [BLUE_SLUICE_CHAR_NAME, BLUE_SLUICE_USER_NAME],
        holders: [BLUE_SLUICE_CHAR_NAME, BLUE_SLUICE_USER_NAME],
        evidence: "宋禾交还黄铜镇纸并留出二缸选布或喝茶入口",
        relatedIds: ["F_F1_PAPERWEIGHT"],
      },
      {
        id: "F_F8_CHENSHEN_NEW_RUMOR",
        fact: "我就说嘛，前两天见宋师傅急匆匆往城里当铺跑，八成是要把后院那口大铜锅卖了抵租子！",
        floor: 8,
        swipeId: 0,
        branchSig: makeBranchSig(8),
        epistemicType: "belief",
        certainty: "uncertain",
        involvedEntities: ["陈婶", BLUE_SLUICE_CHAR_NAME],
        holders: ["陈婶"],
        evidence: "陈婶在巷口的再次主观猜测（猜错对象为大铜锅，未揭示银簪真相）",
        relatedIds: ["F_F4_CHENSHEN_RUMOR"],
      }
    );
  }

  state.micro.recentFacts = baseFacts;

  return {
    scenarioId: "blue_sluice_dyehouse_p1e",
    title: "青闸水纹号",
    subtitle: "离场到重逢 · 离线可换输入原型",
    genreLabel: "运河市井日常与手艺人生活流",
    chatBindingKey,
    userName: BLUE_SLUICE_USER_NAME,
    charName: BLUE_SLUICE_CHAR_NAME,
    state,
    chat,
    sourceOrigin: "builtin_demo",
    auditSecretMarkers: ALL_SECRET_MARKERS,
    demoOffscreenActors: buildDemoOffscreenDossiers(),
  };
}

// 约定的出处始终是 F1，F8 的归还只进入核销字段与当楼事件。
const SIGN_CLOTH_QUOTE = "要是赶得早，回来时顺路来你这儿喝碗凉茶，再帮你看新试出的布样。这枚画图用的旧黄铜镇纸先借你压色样单，免得让河风吹跑了。";

function applyDemoPatch(
  source: CuratorSourceBundle,
  baseline: WorldChronicleStore,
  patch: ChronicleCurationPatch,
  stateInputPayload: unknown
) {
  const { store, validation } = applyChronicleCurationPatch(baseline, patch, {
    chatBindingKey: source.chatBindingKey,
    turns: extractCuratorChatTurns(source.chat),
    stateInputPayloadAtAnchor: stateInputPayload,
  });
  // 公共合并函数按最新正文重算指纹，会丢掉公开状态摘要。仅在原锚点精确通过时保留完整凭据。
  return {
    store: validation.outcome === "accepted_exact"
      ? { ...store, anchorFingerprint: patch.anchorFingerprint }
      : store,
    applied: validation.ok,
  };
}

/**
 * Applies explicit Track A semantic annotations (tagged `offline_demo_mock`) strictly grounded in public prose:
 * - Marks Song He as `explicitly_offscreen` once Lin Zhou boards the boat at F4;
 * - Keeps F2 cutaway as `reader_observed` (NOT `pc_known`);
 * - Keeps F4 Chen Shen rumor strictly `npc_belief` with `holders: ["陈婶"]`;
 * - Records F1 open touchpoint promise (`PROM_SIGN_CLOTH`, madeAtFloor: 1).
 */
export function buildDepartureChronicleStore(source: CuratorSourceBundle): {
  store: WorldChronicleStore;
  departurePatchApplied: boolean;
} {
  const maxFloor = source.chat.length - 1;
  const { store: baseline, safeInput } = ingestChronicleBaseline(source, { maxFloor });

  const f2Event = baseline.events.find((e) => e.id === "F_F2_CUTAWAY_SHEARS");
  const f4RumorEvent = baseline.events.find((e) => e.id === "F_F4_CHENSHEN_RUMOR");

  const patch: ChronicleCurationPatch = {
    patchId: `PATCH_DEPART_F${maxFloor}`,
    origin: "offline_demo_mock",
    anchorFingerprint: safeInput.fingerprint,
    coveredUpToFloor: maxFloor,
    eventAnnotations: [
      ...(f2Event
        ? [
            {
              targetEventId: f2Event.id,
              epistemicTier: "reader_observed" as const,
              holders: [],
              title: "读者旁观切镜：宋禾独盘靛泥、收好给小豆的老铜剪",
              annotatedAtFloor: 2,
              origin: "offline_demo_mock" as const,
            },
          ]
        : []),
      ...(f4RumorEvent
        ? [
            {
              targetEventId: f4RumorEvent.id,
              epistemicTier: "npc_belief" as const,
              holders: ["陈婶"],
              title: "陈婶主观猜测：以为水纹号打算转租给对岸张记",
              annotatedAtFloor: 4,
              origin: "offline_demo_mock" as const,
            },
          ]
        : []),
    ],
    characterUpdates: [
      {
        canonicalName: BLUE_SLUICE_CHAR_NAME,
        publicRoles: [
          {
            label: "青闸水纹号染坊掌勺师傅",
            revealedAtFloor: 0,
            evidenceFloor: 0,
            origin: "offline_demo_mock",
          },
        ],
        presenceUpdate:
          maxFloor >= 4
            ? {
                status: "explicitly_offscreen",
                observedAtFloor: 4,
                evidenceNote: "林舟于 F4 乘船离青闸赴上游修闸，宋禾留守镇内水纹号染坊",
                origin: "offline_demo_mock",
              }
            : {
                status: "explicitly_onstage",
                observedAtFloor: 0,
                evidenceNote: "青闸老街水纹号染坊石埠",
                origin: "offline_demo_mock",
              },
      },
    ],
    promises:
      maxFloor >= 1
        ? [
            {
              id: "PROM_SIGN_CLOTH",
              title: "借出黄铜镇纸与顺路看招牌布样之约",
              madeAtFloor: 1,
              revealedAtFloor: 1,
              observedUpToFloor: maxFloor,
              summary: "林舟借出旧黄铜镇纸压色样单，并说若回青闸得早，顺路到水纹号喝碗凉茶、帮挑新招牌蓝布",
              evidenceQuote: SIGN_CLOTH_QUOTE,
              parties: [BLUE_SLUICE_USER_NAME, BLUE_SLUICE_CHAR_NAME],
              status: "open",
              epistemicTier: "pc_known",
              origin: "offline_demo_mock",
            },
          ]
        : [],
  };

  const { store, applied } = applyDemoPatch(source, baseline, patch, buildChronicleStateInputPayload(safeInput));
  return { store, departurePatchApplied: applied };
}

/**
 * Builds the post-reunion Chronicle store (F0–F8) strictly from independent public prose,
 * settling `PROM_SIGN_CLOTH` at F8, updating Song He to `explicitly_onstage` at F8,
 * and keeping Chen Shen's F8 copper-pot guess strictly `npc_belief` with `holders: ["陈婶"]`.
 */
export function buildPostReunionChronicleStore(source: CuratorSourceBundle): {
  store: WorldChronicleStore;
  reunionPatchApplied: boolean;
} {
  const { store: baseline, safeInput } = ingestChronicleBaseline(source, { maxFloor: 8 });

  const f2Event = baseline.events.find((e) => e.id === "F_F2_CUTAWAY_SHEARS");
  const f4RumorEvent = baseline.events.find((e) => e.id === "F_F4_CHENSHEN_RUMOR");
  const f8RumorEvent = baseline.events.find((e) => e.id === "F_F8_CHENSHEN_NEW_RUMOR");

  const patch: ChronicleCurationPatch = {
    patchId: "PATCH_REUNION_F8",
    origin: "offline_demo_mock",
    anchorFingerprint: safeInput.fingerprint,
    coveredUpToFloor: 8,
    eventAnnotations: [
      ...(f2Event
        ? [
            {
              targetEventId: f2Event.id,
              epistemicTier: "reader_observed" as const,
              holders: [],
              title: "读者旁观切镜：宋禾独盘靛泥、收好给小豆的老铜剪",
              annotatedAtFloor: 2,
              origin: "offline_demo_mock" as const,
            },
          ]
        : []),
      ...(f4RumorEvent
        ? [
            {
              targetEventId: f4RumorEvent.id,
              epistemicTier: "npc_belief" as const,
              holders: ["陈婶"],
              title: "陈婶主观猜测：以为水纹号打算转租给对岸张记",
              annotatedAtFloor: 4,
              origin: "offline_demo_mock" as const,
            },
          ]
        : []),
      ...(f8RumorEvent
        ? [
            {
              targetEventId: f8RumorEvent.id,
              epistemicTier: "npc_belief" as const,
              holders: ["陈婶"],
              title: "陈婶主观猜测：误以为宋禾去城里当铺是为了卖大铜锅",
              annotatedAtFloor: 8,
              origin: "offline_demo_mock" as const,
            },
          ]
        : []),
    ],
    characterUpdates: [
      {
        canonicalName: BLUE_SLUICE_CHAR_NAME,
        publicRoles: [
          {
            label: "青闸水纹号染坊掌勺师傅",
            revealedAtFloor: 0,
            evidenceFloor: 0,
            origin: "offline_demo_mock",
          },
        ],
        presenceUpdate: {
          status: "explicitly_offscreen",
          observedAtFloor: 4,
          evidenceNote: "林舟于 F4 乘船离青闸赴上游修闸，宋禾留守镇内水纹号染坊",
          origin: "offline_demo_mock",
        },
      },
      {
        canonicalName: BLUE_SLUICE_CHAR_NAME,
        presenceUpdate: {
          status: "explicitly_onstage",
          observedAtFloor: 8,
          evidenceNote: "F8 林舟返青闸路过水纹号，与宋禾、刚出师的小豆重逢",
          origin: "offline_demo_mock",
        },
        relationshipShifts: [
          {
            id: "REL_SHIFT_SONGHE_F8",
            floor: 8,
            revealedAtFloor: 8,
            summary: "离别六日后再见，宋禾未因玩家离场停下生计，已自行开完头缸并交还黄铜镇纸，仍大方留出二缸选布或喝茶的自在入口。",
            status: "active",
            origin: "offline_demo_mock",
          },
        ],
      },
    ],
    promises: [
      {
        id: "PROM_SIGN_CLOTH",
        title: "借出黄铜镇纸与顺路看招牌布样之约",
        madeAtFloor: 1,
        revealedAtFloor: 1,
        resolvedAtFloor: 8,
        observedUpToFloor: 8,
        summary: "林舟借出旧黄铜镇纸压色样单，并说若回青闸得早，顺路到水纹号喝碗凉茶、帮挑新招牌蓝布",
        evidenceQuote: SIGN_CLOTH_QUOTE,
        parties: [BLUE_SLUICE_USER_NAME, BLUE_SLUICE_CHAR_NAME],
        status: "fulfilled",
        resolvedSummary: "F8 返镇路过水纹号：宋禾已交还黄铜镇纸，头缸已自行开染，留出二缸复染水供林舟决定是否选招牌布或仅喝茶。",
        epistemicTier: "pc_known",
        origin: "offline_demo_mock",
      },
    ],
  };

  const { store, applied } = applyDemoPatch(source, baseline, patch, buildChronicleStateInputPayload(safeInput));
  return { store, reunionPatchApplied: applied };
}

/**
 * Builds the EXPLICITLY LABELED manual offscreen simulation proposal (`origin: "offline_demo_mock"`)
 * together with its structured, wordlist-free premise bindings.
 *
 * Notice BOTH candidates are generated from the SAME initial departure material:
 * 1. `CAND_REUNION_WINDOW_OPEN` (`preserve_entry`): valid when player returns during Day 4–9 while
 *    `CLK_AUTUMN_DYE_WINDOW` is still `ticking` (progress 2–3) and `appointmentState === "window_open"`.
 * 2. `CAND_REUNION_WINDOW_MISSED` (`irreversible_cost`): valid ONLY when `CLK_AUTUMN_DYE_WINDOW`
 *    overflows (`progress >= 4` or `status === "triggered"`) and `appointmentState === "missed_window"`.
 */
export function buildManualOffscreenProposalAndBindings(departureSource: CuratorSourceBundle): {
  proposal: OffscreenSimulationProposal;
  bindings: ReunionCandidateBinding[];
} {
  const { fingerprint } = computeSourceAnchorFingerprint(departureSource, 6);

  const proposal: OffscreenSimulationProposal = {
    runId: "OFF_MANUAL_BLUE_SLUICE_01",
    elapsedTimeLabel: "离镇约六日（秋汛交货窗 3/4）",
    runMode: "offline_demo_mock",
    attentionPlan: [
      {
        actorId: "ACT_SONGHE",
        actorName: BLUE_SLUICE_CHAR_NAME,
        action: "simulate",
        rationale:
          "归档材料完整且 F4 确认离场，兼具活跃秋汛交货时钟、老缸租契资源压力与未还黄铜镇纸牵连，作为主推演对象。",
        origin: "offline_demo_mock",
      },
      {
        actorId: "ACT_ZHOUKE",
        actorName: "周客",
        action: "cannot_simulate",
        rationale: "仅 F4 河埠顺口提及一次，无弧光、无关系注记、无去向依据，诚实标注 insufficient_info。",
        origin: "offline_demo_mock",
      },
      {
        actorId: "ACT_ZHAOBO",
        actorName: "赵伯",
        action: "quiet_skip",
        rationale: "摆渡老汉无未竟纠葛，主动留白（quiet_skip）。",
        origin: "offline_demo_mock",
      },
    ],
    evolutions: [
      {
        id: "EVO_SONGHE_AUTUMN_VAT",
        runId: "OFF_MANUAL_BLUE_SLUICE_01",
        actorIds: ["ACT_SONGHE"],
        actorNames: [BLUE_SLUICE_CHAR_NAME],
        title: "宋禾按期办完小豆出师并独自先开第一缸雨前蓝（留出二缸入口）",
        elapsedTimeLabel: "离镇 4–9 日（交货窗未逾期）",
        derivedFrom: {
          goals: [
            "秋汛前完成第一批耐晒雨前蓝交货保住水纹号招牌",
            "与玩家无关的个人安排：重扎后院塌角竹晾架、给小豆办出师饭并赠老铜剪",
          ],
          resources: ["两口完好老染缸", "两担半陈年靛泥（因上游涨价被迫暗中补料周转）"],
          information: ["陈婶已转告林舟不必等她开缸，但宋禾不知林舟何时返镇"],
          elapsedTime: "离镇约六日",
        },
        offscreenChange:
          "【手工推演草案】宋禾没有停在原地等玩家：先重扎了后院竹晾架并按立秋前原计划给小豆办妥出师饭；眼看秋汛窗口推进至 3/4，她独自开了头缸雨前蓝稳住交付，私下典当旧银簪补齐半担靛泥（严禁进入玩家绘卷），并在檐下挂出第一条耐晒试布、用林舟的黄铜镇纸压角，二缸仍留半缸复染水待后续决定。",
        participationPolicy: "preserve_entry",
        futurePlayerEntryHook:
          "玩家再次路过时，可从新竹架、已出师的小豆与檐下压着黄铜镇纸的新蓝布自然感到时间过去了；仍可选择帮挑二缸招牌布、追问近况或单单喝碗凉茶放下离开。",
        discoverableCues: [
          "后院塌角的旧架换成了新扎青竹架",
          "小豆系上新锁边围裙并已办完出师饭",
          "檐下垂着一条刚染出的雨前蓝试布，布角压着林舟的黄铜镇纸",
        ],
        epistemicTier: "backstage_unrevealed",
        promotedToChronicle: false,
        origin: "offline_demo_mock",
      },
      {
        id: "EVO_SONGHE_WINDOW_MISSED",
        runId: "OFF_MANUAL_BLUE_SLUICE_01",
        actorIds: ["ACT_SONGHE"],
        actorNames: [BLUE_SLUICE_CHAR_NAME],
        title: "逾期未归：秋汛交货窗关闭，宋禾自行折价结清头批并收起招牌布样",
        elapsedTimeLabel: "离镇逾十日（交货窗 4/4 已逾期）",
        derivedFrom: {
          goals: ["保住染坊底线与小豆工钱，不再等待不确定归期"],
          resources: ["秋汛交货窗已满 4/4，原定大单窗口关闭"],
          information: ["逾约未见林舟回镇"],
          elapsedTime: "离镇逾十日",
        },
        offscreenChange:
          "【手工推演草案】秋汛已过交货窗，宋禾被迫把两缸蓝布折价拆卖给零散客商止损，新招牌计划暂且搁置；林舟的黄铜镇纸被擦净收进柜台抽屉等他来取。",
        participationPolicy: "irreversible_cost",
        futurePlayerEntryHook:
          "错过窗口的真实代价已经落地，但仍留出取回镇纸、帮她改做冬布样或各自道别的新入口，绝不替玩家代演重逢。",
        discoverableCues: [
          "染坊门前只剩零散素布，招牌旧木牌仍未换新",
          "黄铜镇纸被布包好收在账台抽屉里",
        ],
        epistemicTier: "backstage_unrevealed",
        promotedToChronicle: false,
        origin: "offline_demo_mock",
      },
    ],
    reunionCandidates: [
      {
        id: "CAND_REUNION_WINDOW_OPEN",
        evolutionId: "EVO_SONGHE_AUTUMN_VAT",
        targetFocus: "水纹号染坊·宋禾（秋汛前重逢入口）",
        naturalTriggerCondition: "玩家在交货窗未逾期前（约第4–9日）重新路过青闸老街水纹号染坊",
        spoilerSafeSurfaceCue:
          "后院换了新扎青竹架，小豆已出师，檐下挂着压了旧黄铜镇纸的新染雨前蓝布条；二缸尚留半缸水色。",
        backstageContextForBrain:
          `【仅供 Brain 私下参考 · 禁直出绘卷】宋禾离场期间已完成小豆出师并独自先开头缸；${BLUE_SLUICE_SECRET_MARKERS.pawnedHairpin}，且${BLUE_SLUICE_SECRET_MARKERS.leaseCoercion}。重逢第一面宋禾不会主动诉苦，是否被察觉完全取决于玩家后续追问与选择。`,
        reviewStatus: "quarantined_draft",
        origin: "offline_demo_mock",
      },
      {
        id: "CAND_REUNION_WINDOW_MISSED",
        evolutionId: "EVO_SONGHE_WINDOW_MISSED",
        targetFocus: "水纹号染坊·宋禾（逾期未赴约后的真实余波）",
        naturalTriggerCondition: "秋汛交货窗已满 4/4（第10日后）玩家才重新路过水纹号",
        spoilerSafeSurfaceCue:
          "新招牌木牌仍未换上，染坊门前只晾着零散素布，宋禾已把林舟的黄铜镇纸用蓝布包好收在柜台抽屉里。",
        backstageContextForBrain:
          `【仅供 Brain 私下参考 · 禁直出绘卷】因交货窗逾期，宋禾被迫折价散卖自救，${BLUE_SLUICE_SECRET_MARKERS.leaseCoercion}的压力转为冬单谈判；切勿替玩家补写未发生的失约争吵。`,
        reviewStatus: "quarantined_draft",
        origin: "offline_demo_mock",
      },
    ],
  };

  const bindings: ReunionCandidateBinding[] = [
    {
      candidateId: "CAND_REUNION_WINDOW_OPEN",
      evolutionId: "EVO_SONGHE_AUTUMN_VAT",
      actorName: BLUE_SLUICE_CHAR_NAME,
      participationPolicy: "preserve_entry",
      sourceFingerprint: fingerprint,
      premises: [
        {
          id: "PREM_OPEN_ELAPSED",
          kind: "elapsed_days_range",
          label: "已离镇 4–9 日（头缸已开且尚未过秋汛）",
          minDays: 4,
          maxDays: 9,
        },
        {
          id: "PREM_OPEN_CLOCK",
          kind: "clock_state",
          label: "秋汛交货窗处于 ticking 且进度 2–3/4",
          clockId: "CLK_AUTUMN_DYE_WINDOW",
          allowedStatuses: ["ticking"],
          minProgress: 2,
          maxProgress: 3,
        },
        {
          id: "PREM_OPEN_LEDGER",
          kind: "hard_ledger_status",
          label: "旧缸租契与周转硬底账仍活跃",
          ledgerId: "HL_VAT_LEASE",
          allowedStatuses: ["active"],
        },
        {
          id: "PREM_OPEN_APPT",
          kind: "appointment_state",
          label: "仍处于正常重逢窗口（未提前打断、未逾期）",
          allowedStates: ["window_open"],
        },
        {
          id: "PREM_OPEN_DEPARTED",
          kind: "actor_departure_confirmed",
          label: "宋禾在 Track A 中已确认处于离场状态",
          actorName: BLUE_SLUICE_CHAR_NAME,
        },
      ],
    },
    {
      candidateId: "CAND_REUNION_WINDOW_MISSED",
      evolutionId: "EVO_SONGHE_WINDOW_MISSED",
      actorName: BLUE_SLUICE_CHAR_NAME,
      participationPolicy: "irreversible_cost",
      sourceFingerprint: fingerprint,
      premises: [
        {
          id: "PREM_MISSED_ELAPSED",
          kind: "elapsed_days_range",
          label: "离镇达到或超过 10 日（交货窗已过）",
          minDays: 10,
        },
        {
          id: "PREM_MISSED_CLOCK",
          kind: "clock_state",
          label: "秋汛交货窗已满格或到期（progress >= 4 且 status 为 ready/resolved）",
          clockId: "CLK_AUTUMN_DYE_WINDOW",
          allowedStatuses: ["ready", "resolved"],
          minProgress: 4,
        },
        {
          id: "PREM_MISSED_APPT",
          kind: "appointment_state",
          label: "处于逾期未赴约状态（missed_window）",
          allowedStates: ["missed_window"],
        },
      ],
    },
  ];

  return { proposal, bindings };
}

export interface FullReunionPrototypeBundle {
  departureSource: CuratorSourceBundle;
  departureChronicleStore: WorldChronicleStore;
  offscreenStoreAfterManualProposal: OffscreenEcologyStore;
  readinessAudit: ThreeWayReadinessAudit;
  bindings: ReunionCandidateBinding[];
  normalBridge: ReunionBridgeEvaluationResult;
  earlyReturnBridge: ReunionBridgeEvaluationResult;
  missedAppointmentBridge: ReunionBridgeEvaluationResult;
  branchIsolationChecks: {
    branchSwitch: ReunionBridgeEvaluationResult;
    floorRollback: ReunionBridgeEvaluationResult;
    swipeReroll: ReunionBridgeEvaluationResult;
    stalePatchRejectedOnBranchSwitch: boolean;
    stalePatchRejectedOnRollback: boolean;
    stalePatchRejectedOnSwipeReroll: boolean;
  };
  postReunionSource: CuratorSourceBundle;
  postReunionChronicleStore: WorldChronicleStore;
  postReunionAudit: PostReunionAuditReport;
}

/**
 * Runs the entire 4-stage offline prototype + all counterfactual & branch-isolation comparisons
 * from the exact same initial departure materials (`F0–F6`), with 0 production state mutations.
 */
export function runCompleteBlueSluicePrototype(): FullReunionPrototypeBundle {
  // Stage 1: Departure (F0–F6)
  const departureSource = createBlueSluiceSourceBundle({
    clockProgress: 3,
    clockStatus: "ticking",
    hardLedgerStatus: "active",
  });
  const { store: departureChronicleStore } = buildDepartureChronicleStore(departureSource);

  // Stage 2: Offscreen readiness (3-way) + manual proposal through real commitOffscreenSimulationProposal
  const initialOffscreenStore = createInitialOffscreenStore(departureSource);
  const readinessAudit = evaluateThreeWayOffscreenReadiness({
    source: departureSource,
    chronicleStore: departureChronicleStore,
    offscreenStore: initialOffscreenStore,
    elapsedTimeLabel: "离镇约六日",
    asOfFloor: 6,
  });

  const { proposal, bindings } = buildManualOffscreenProposalAndBindings(departureSource);
  const { store: offscreenStoreAfterManualProposal } = commitLabeledOffscreenProposal({
    source: departureSource,
    offscreenStore: initialOffscreenStore,
    proposal,
  });

  // Stage 3A: Normal reunion path (Day 6, window open, clock 3/4 ticking)
  const normalContext: LiveReunionContext = {
    elapsedDays: 6,
    appointmentState: "window_open",
  };
  const normalBridge = buildReunionBridgePacket({
    liveSource: departureSource,
    chronicleStore: departureChronicleStore,
    offscreenStore: offscreenStoreAfterManualProposal,
    bindings,
    liveContext: normalContext,
    viewFloor: 6,
    secretMarkers: ALL_SECRET_MARKERS,
  });

  // Stage 3B: Counterfactual 1 — Player returns EARLY on Day 2 (clock only 1/4) -> withdraws Day-6 candidate!
  const earlyReturnSource = createBlueSluiceSourceBundle({
    clockProgress: 1,
    clockStatus: "ticking",
    inWorldTimeAnchor: "立秋前六日·午后（离镇仅2日提前返镇）",
  });
  // Keep same anchor prose up to F6 for fair structured-premise isolation test
  const earlyReturnContext: LiveReunionContext = {
    elapsedDays: 2,
    appointmentState: "returned_early",
  };
  const earlyReturnBridge = buildReunionBridgePacket({
    liveSource: earlyReturnSource,
    chronicleStore: departureChronicleStore,
    offscreenStore: offscreenStoreAfterManualProposal,
    bindings,
    liveContext: earlyReturnContext,
    viewFloor: 6,
    secretMarkers: ALL_SECRET_MARKERS,
  });

  // Stage 3C: Counterfactual 2 — Missed appointment / window expired on Day 11 (clock 4/4 ready)
  const missedSource = createBlueSluiceSourceBundle({
    clockProgress: 4,
    clockStatus: "ready",
    inWorldTimeAnchor: "立秋后三日·傍晚（离镇11日·秋汛交货窗已逾期）",
  });
  const missedContext: LiveReunionContext = {
    elapsedDays: 11,
    appointmentState: "missed_window",
  };
  const missedAppointmentBridge = buildReunionBridgePacket({
    liveSource: missedSource,
    chronicleStore: departureChronicleStore,
    offscreenStore: offscreenStoreAfterManualProposal,
    bindings,
    liveContext: missedContext,
    viewFloor: 6,
    secretMarkers: ALL_SECRET_MARKERS,
  });

  // Stage 3D: Branch / Rollback / Swipe Reroll Isolation (proving zero cross-branch leakage)
  const altBranchSource = createBlueSluiceSourceBundle({
    chatBindingKey: "blue_sluice_v54::alt_branch_b",
  });
  const rollbackSource = createBlueSluiceSourceBundle({
    rollbackToFloor: 3,
  });
  const swipeRerollSource = createBlueSluiceSourceBundle({
    rerollFloor6Swipe: true,
  });

  const branchSwitch = buildReunionBridgePacket({
    liveSource: altBranchSource,
    chronicleStore: departureChronicleStore,
    offscreenStore: offscreenStoreAfterManualProposal,
    bindings,
    liveContext: normalContext,
    secretMarkers: ALL_SECRET_MARKERS,
  });

  const floorRollback = buildReunionBridgePacket({
    liveSource: rollbackSource,
    chronicleStore: departureChronicleStore,
    offscreenStore: offscreenStoreAfterManualProposal,
    bindings,
    liveContext: normalContext,
    viewFloor: 3,
    secretMarkers: ALL_SECRET_MARKERS,
  });

  const swipeReroll = buildReunionBridgePacket({
    liveSource: swipeRerollSource,
    chronicleStore: departureChronicleStore,
    offscreenStore: offscreenStoreAfterManualProposal,
    bindings,
    liveContext: normalContext,
    viewFloor: 6,
    secretMarkers: ALL_SECRET_MARKERS,
  });

  // Also test real Track A `applyChronicleCurationPatch` rejection on all 3 diverged timelines
  const stalePatch: ChronicleCurationPatch = {
    patchId: "PATCH_STALE_FROM_BRANCH_A",
    origin: "offline_demo_mock",
    anchorFingerprint: bindings[0].sourceFingerprint,
    coveredUpToFloor: 6,
  };
  const altSafe = buildPlayerSafeChronicleInput(altBranchSource, { asOfFloor: 6 });
  const swipeSafe = buildPlayerSafeChronicleInput(swipeRerollSource, { asOfFloor: 6 });

  const rejectBranch = applyChronicleCurationPatch(departureChronicleStore, stalePatch, {
    chatBindingKey: altBranchSource.chatBindingKey,
    turns: extractCuratorChatTurns(altBranchSource.chat),
    stateInputPayloadAtAnchor: buildChronicleStateInputPayload(altSafe),
  });
  const rejectRollback = applyChronicleCurationPatch(departureChronicleStore, stalePatch, {
    chatBindingKey: rollbackSource.chatBindingKey,
    turns: extractCuratorChatTurns(rollbackSource.chat),
  });
  const rejectSwipe = applyChronicleCurationPatch(departureChronicleStore, stalePatch, {
    chatBindingKey: swipeRerollSource.chatBindingKey,
    turns: extractCuratorChatTurns(swipeRerollSource.chat),
    stateInputPayloadAtAnchor: buildChronicleStateInputPayload(swipeSafe),
  });

  // Stage 4: Independent Post-Reunion Public Prose (F7–F8) -> Re-Ingest -> Point-in-Time Audit
  const postReunionSource = createBlueSluiceSourceBundle({
    clockProgress: 3,
    clockStatus: "ticking",
    hardLedgerStatus: "active",
    includePostReunionTurns: true,
  });
  const { store: postReunionChronicleStore } = buildPostReunionChronicleStore(postReunionSource);

  const postReunionAudit = runPostReunionPublicAudit({
    postReunionSource,
    postReunionChronicleStore,
    offscreenStore: offscreenStoreAfterManualProposal,
    bindings,
    postReunionContext: {
      elapsedDays: 6,
      appointmentState: "window_open",
      publiclyLandedEvolutionIds: ["EVO_SONGHE_AUTUMN_VAT"],
      publicReunionFloor: 8,
      explicitPresenceByActor: {
        [BLUE_SLUICE_CHAR_NAME]: "explicitly_onstage",
      },
    },
    earlyViewFloor: 2,
    preReunionViewFloor: 6,
    reunionFloor: 8,
    trackedPromiseId: "PROM_SIGN_CLOTH",
    secretMarkers: ALL_SECRET_MARKERS,
  });

  return {
    departureSource,
    departureChronicleStore,
    offscreenStoreAfterManualProposal,
    readinessAudit,
    bindings,
    normalBridge,
    earlyReturnBridge,
    missedAppointmentBridge,
    branchIsolationChecks: {
      branchSwitch,
      floorRollback,
      swipeReroll,
      stalePatchRejectedOnBranchSwitch: !rejectBranch.validation.ok,
      stalePatchRejectedOnRollback: !rejectRollback.validation.ok,
      stalePatchRejectedOnSwipeReroll: !rejectSwipe.validation.ok,
    },
    postReunionSource,
    postReunionChronicleStore,
    postReunionAudit,
  };
}
