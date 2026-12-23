/** All prose, review judgements, semantic links and story time in this file are hand-authored fixtures. */
import { ingestChronicleBaseline, projectChronicleAtFloor } from "../../curator/chronicle";
import { createInitialOffscreenStore, updateReunionCandidateStatus } from "../../curator/offscreen";
import type { CuratorSourceBundle } from "../../curator/types";
import { harvestContext } from "../../nde-v5/harvester";
import { computeBranchSig } from "../../nde-v5/ledger";
import { buildBrainTickPrompt } from "../../nde-v5/prompts";
import { transformBrainPromptPairForComposition } from "../composition-playtest/candidate";
import { commitLabeledOffscreenProposal } from "../curator-reunion/reunion-bridge";
import {
  buildDepartureChronicleStore,
  buildManualOffscreenProposalAndBindings,
  createBlueSluiceSourceBundle,
} from "../curator-reunion/scenario";
import type { ReunionReview } from "./handoff";

function exchange(source: CuratorSourceBundle, player: string, story: string) {
  source.chat.push({ is_user: true, swipe_id: 0, mes: player }, { is_user: false, swipe_id: 0, mes: story });
  source.state.micro.lastSyncedFloor = source.chat.length - 1;
}

const inquiry = "陈婶在埠头朝船上喊，水纹号托她问一句，林木匠那枚镇纸要不要捎走？";
const passing = "我坐上回程的渡船，想从水上看看青闸这边的船是怎么靠埠的。";
const landing = "弯过青闸老街，船头正对着水纹号的石阶。";
const encounters = {
  passing: [passing, landing, inquiry],
  refusal: [
    "我托人给水纹号回了话，布我不去挑了，往后也不用再找我。镇纸留给她们吧。",
    "船只在青闸卸一筐鱼，陈婶还没收到回话。",
    inquiry,
  ],
  early: [
    "趁头缸还没开，我借条小船先去一趟，给她们把试布架子搭起来。",
    "水纹号门口堆着没劈开的竹子。",
    inquiry,
  ],
  changed: [passing, "两口染缸都已退租，正从水纹号搬上布庄的货船。", inquiry],
  away: ["我留在上游，等夜里再验一次木牌。", "船家也没回青闸。", "船头两盏风灯一齐亮了。"],
} as const;
export type Branch = keyof typeof encounters;

export function boatCase(branch: Branch) {
  const departure = createBlueSluiceSourceBundle({ clockProgress: 1 });
  const { proposal, bindings } = buildManualOffscreenProposalAndBindings(departure);
  // Same apprentice, order deadline, lease and private constraints as D. A different possible use
  // of the second vat. No claim that Track B came up with it or that it happened.
  const binding = bindings[0];
  proposal.elapsedTimeLabel = "假如离镇到第六日，尚未过交货窗";
  proposal.reunionCandidates = [{
    ...proposal.reunionCandidates[0],
    naturalTriggerCondition: "交货前船行到水纹号门前，玩家仍愿停留",
    spoilerSafeSurfaceCue: "若头缸赶订单，宋禾能否让小豆拿二缸的布自己试招牌？她可以把「纹」拆在前后两幅上，只有船移到一处才合字。岸上师傅也看不到好坏。",
  }];
  const evolution = proposal.evolutions[0];
  proposal.evolutions = [{
    ...evolution,
    derivedFrom: { ...evolution.derivedFrom, information: ["归期不定。陈婶答应带话，尚不知是否传到。"] },
    offscreenChange: "手工设想。头缸按期交货，二缸仅留两条窄料。宋禾把铜剪与试挂招牌的差事交给小豆，让她自己找过船试字。",
    discoverableCues: ["两条窄布前后错开，小豆在石阶上试船位"],
    futurePlayerEntryHook: "可以从船上试字，也可以径自离开。师徒可另找过船继续试。",
  }];
  const { store, isolationReceipt } = commitLabeledOffscreenProposal({
    source: departure, offscreenStore: createInitialOffscreenStore(departure), proposal,
  });
  const approved = updateReunionCandidateStatus(store, binding.candidateId, "approved_for_future_brain");

  const live = structuredClone(departure);
  exchange(live, "我拿粉线弹出齿口，先合一块试试。", "木板嵌住了，船家却蹲在闸边指给你看，水里有道暗坎。");
  exchange(live, "我借他的篙子探探。", "左边刚没过一节，右边下去三节才碰底。");
  exchange(live, "最深的地方立根引船的竿？", "船家摇头。涨水以后，河心漂的树根头一个挂它。");
  exchange(live, "我把竿拿上岸，请他从船上指给我看。", "他叫你往左。船一动，又叫你往右。");
  exchange(live, "我再往后退两丈，拿竹片插个记号。", "船家眯起一只眼。两根竹子叠成一根的时候，船底正好过坎。");
  exchange(live, "我把竹片换成两块刷白的小木牌。", "前牌一钉，后牌便给遮了个严实。");
  exchange(live, "后面换黑漆，做宽点。", "木牌露出两道黑边，左边足有右边两倍宽。");
  exchange(live, "劳驾，往深水那头再撑半篙。", "两道黑边一般宽了。船家把篙往脚边一搁，任船漂过闸口。");
  exchange(live, "我把手上剩的黑漆抹在牌背上，收工。", "船家给这对牌起了个名，叫门缝。");

  const [player, scene, fact] = encounters[branch];
  exchange(live, player, scene + fact);
  const floor = live.state.micro.lastSyncedFloor;
  const early = branch === "early";
  const elapsedDays = early ? 3 : 6;
  live.state.micro.inWorldTimeAnchor = `离镇第${elapsedDays}日，傍晚`;
  live.state.macro.clocks[0].progress = early ? 1 : 3;
  if (branch === "changed") {
    const lease = live.state.macro.hardLedgers?.[0];
    if (!lease) throw new Error("缺少 D 染缸租契样本");
    lease.status = "invalidated";
  }
  live.state.macro.sparks = []; // F26 is a fresh replan, without D's synthetic old F6 unlanded card.
  live.state.micro.recentFacts.push({
    id: "EV_WHARF", floor, swipeId: 0, fact, epistemicType: "fact", certainty: "confirmed",
    branchSig: computeBranchSig({ chatBindingKey: live.chatBindingKey, floor, swipeId: 0, proseAnchor: scene + fact }),
    // Explicit mock relevance signal. Nothing in this demo infers an intention from prose.
    relatedIds: branch === "away" ? [] : ["F_F1_PAPERWEIGHT"],
  });

  // Reapply the demo's public F1 and F4 annotations against this exact timeline.
  // The borrowed item is still outstanding even when the player declines the visit.
  const { store: chronicleStore } = buildDepartureChronicleStore(live);
  const review: ReunionReview = {
    binding, offscreenStore: approved, chronicleStore,
    liveContext: {
      elapsedDays,
      appointmentState: branch === "refusal" ? "premise_interrupted" : early ? "returned_early" : "window_open",
    },
  };
  return { live, review, isolationReceipt, quarantined: store };
}

/** Real local harvest, production Tick and A's actual transform. No model or host involved. */
export function compositionTick(source: CuratorSourceBundle) {
  const ctx = harvestContext({
    chatId: source.scenarioId, chatBindingKey: source.chatBindingKey, chat: source.chat,
    charName: source.charName, userName: source.userName,
  });
  const base = transformBrainPromptPairForComposition(buildBrainTickPrompt(ctx, source.state));
  return { ctx, base };
}

/** Independent F27–28 public prose. No access to the review or the augmented prompt. */
export function publicEnding(before: CuratorSourceBundle) {
  const after = structuredClone(before);
  exchange(after,
    "我伸手去接镇纸，朝水纹号那边挥了挥手。",
    "宋禾从门后探出头来，也朝你挥了挥手。小豆把一把老铜剪塞进她手里，自己蹿下石阶。\n" +
    "“您坐着别动！”\n" +
    "船顺水一滑。近处蓝布上的绞丝旁擦着远处的「文」字，合了那么一下，又分开了。\n" +
    "宋禾站在岸上，两块布离着足有半间铺子远。小豆追着船走了几步，回头冲她嚷：“师父，你得下来！”"
  );
  const { store } = ingestChronicleBaseline(after);
  return { after, then: projectChronicleAtFloor(store, before.chat.length - 1), now: projectChronicleAtFloor(store, after.chat.length - 1) };
}
