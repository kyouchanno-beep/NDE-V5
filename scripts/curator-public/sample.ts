// Original fiction for the offline reader. Both sets of annotations are
// hand-written. Keep this fixture and every simulated response out of ST.
import { normalizeProseForTimelineGuard } from "../../nde-v5/harvester";
import { computeBranchSig } from "../../nde-v5/ledger";
import { createDefaultState } from "../../nde-v5/state";
import { collectAtlas, type AtlasIndex, type AtlasSession } from "../world-atlas/data";
import { preparePublic, acceptPublic, readPublic, type Change, type Edition, type Reading } from "./editor";

// Even floors are visible prose. Some sentences (including a correction)
// have no names. Reconstructing the story from indexed excerpts loses them.
const scene: [string[], string][] = [
  [[], "枇杷一熟，镇上就把银幕支上露台。年年都放这部旧片，最后一卷早没了声音。"],
  [["林桥", "阿满"], "去年林桥给阿满留了把折椅。片子放完，那上头还只坐着一串枇杷。"],
  [["阿满"], "那时阿满一直躲在银幕后头，摇一筛绿豆，替片尾那场大雨配音。"],
  [[], "今年的胶片装在两只铝皮盒子里。最上头那只磕瘪了一个角。"],
  [["阿满", "林桥"], "阿满把小竹筛塞给林桥。“今晚跟我去后头吧，我管小雨，你管大雨。”"],
  [["吴桐"], "吴桐拎着一提汽水上来，在幕布边磨磨蹭蹭地不肯走。"],
  [[], "“有多难？”他腾出一只手，往半空里颠了颠。"],
  [["吴桐", "阿满"], "吴桐一试，像炒蚕豆。阿满托着他的手腕，把筛子斜过来。"],
  [[], "沙……沙……豆子顺着篾纹一路滚，几句说话声都静了下来。"],
  [["阿满", "林桥"], "阿满忽然跑下楼梯，追上了林桥。"],
  [[], "“我改主意了。你不用去幕后了，给我留着你旁边那把椅子吧。我也想看完一回。”"],
  [["林桥"], "林桥从椅背上揭掉一张黏糊糊的糖纸。"],
  [[], "灯绳一拉，街面上的光还在，露台上已经黑了。"],
  [["阿满", "吴桐"], "阿满把竹筛递给吴桐。“等车灯亮了再下啊。”吴桐双手接稳，钻到了幕布后面。"],
  [[], "一大一小两只飞蛾闯进了光柱。"],
  [["阿满", "林桥"], "阿满挤过一排膝盖，在林桥旁边坐下。椅子吱地一响。"],
  [[], "银幕上，两个人推着一辆自行车，沿着水渠往前走。"],
  [[], "拐过晒谷场，骑车的人擦了擦车灯。"],
  [["吴桐"], "车灯还没亮，幕后吴桐的那阵雨就下来了。"],
  [["阿满"], "阿满条件反射似的离了椅子半寸，又坐回去，笑得直抖。"],
  [[], "银幕上只剩下一条白路。刚才还推着车的两个人，正在各自屋檐底下拧衣服。"],
  [["林桥", "阿满"], "散场时，林桥问阿满，枇杷还剩几个。"],
  [[], "她一摊手，满满一把核。"],
];

function change(text: string, ...floors: number[]): Change {
  return { text, sources: floors.map(floor => ({ floor, quote: scene[floor / 2][1] })) };
}

const beforeShow: Edition = {
  threads: [
    { title: "身边那把椅子", names: ["林桥", "阿满"], changes: [
      change("去年林桥留了座，阿满躲在幕布后，给一场无声的雨配音。", 2, 4),
      change("今年，阿满先邀林桥一块儿去给电影下雨。", 8),
      change("她又追下楼撤回邀请，想坐在林桥身边，把电影看完。", 18, 20),
    ] },
    { title: "谁来下雨", names: ["阿满", "吴桐"], changes: [
      change("吴桐头一回试，动静像炒豆子。阿满托着他的手腕教他斜着摇。", 14, 16),
    ] },
  ],
};

const afterShow: Edition = {
  threads: [
    { follow: 0, title: "身边那把椅子", names: ["林桥", "阿满"], changes: [
      change("这回，阿满真的坐到了林桥身边。散场时，她手里只剩一把枇杷核。", 30, 42, 44),
    ] },
    { follow: 1, title: "谁来下雨", names: ["阿满", "吴桐"], changes: [
      change("阿满把竹筛交给了吴桐。他的雨早来了一点，她差点站起来，最后笑着坐回去了。", 26, 36, 38),
    ] },
  ],
  echo: change("去年，林桥旁边的椅子上坐着一串枇杷。今年散场，阿满坐在那儿，摊开一把核。", 2, 30, 42, 44),
};

export function cinema(): [Reading, Reading] {
  const key = "fictional-rooftop";
  const chat: ReturnType<AtlasSession["host"]["getSTContext"]>["chat"] = [];
  const o = {
    state: createDefaultState(key), apiSettings: {},
    host: { getSTContext: () => ({ chat }) },
    resolveLiveChatIdentity: () => ({ bindingKey: key, isReliable: true, groupId: "" }),
  };
  let index: AtlasIndex | undefined;
  let history: ReturnType<typeof acceptPublic>;
  function settle(end: number, output: Edition) {
    for (let i = Math.ceil(chat.length / 2); i <= end / 2; i++) {
      if (i) chat.push({ is_user: true, mes: "接着看。" });
      const [involvedEntities, mes] = scene[i];
      const floor = chat.length;
      chat.push({ mes, swipe_id: 0 });
      const micro = o.state.micro;
      micro.lastSyncedFloor = floor;
      micro.recentFacts.push({
        id: "cinema-" + floor, floor, swipeId: 0, fact: mes, involvedEntities,
        source: "sync", epistemicType: "fact", certainty: "confirmed",
        branchSig: computeBranchSig({
          chatBindingKey: key, floor, swipeId: 0, proseAnchor: normalizeProseForTimelineGuard(mes),
        }),
      });
      index = collectAtlas(o, index, floor);
    }
    const before = structuredClone(o.state);
    before.macro.initialized = true;
    before.macro.lastBrainFloor = end - 6;
    before.macro.arcWave.tidalPhase = "peak";
    const committed = structuredClone(before.macro);
    committed.lastBrainFloor = end;
    committed.arcWave.tidalPhase = "aftermath";
    o.state.macro = committed;
    const ticket = preparePublic(o, index, before, committed, history);
    if (!ticket) throw Error("露台放映会缺少整理依据");
    history = acceptPublic(o, index, ticket, output, history);
    const reading = history && readPublic(o, index, history);
    if (!reading || reading.throughFloor !== end) throw Error("露台放映会未能核对出处");
    return reading;
  }
  return [settle(24, beforeShow), settle(44, afterShow)];
}
