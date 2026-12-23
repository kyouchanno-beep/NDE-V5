import { createDefaultState } from "../../nde-v5/state";
import type { HistorySource } from "./retrieval";
import { settle } from "./sample";

export type AtlasMode = "title" | "trace" | "entities" | "alone" | "changed" | "competing";
export const proposal = "夏衡私下打算把图样做成复制品";
export const privateNote = "舞台下藏着几张进货单";

/** Synthetic ordinary Sync replies. No historical passage, fact link or entity ID
 * is supplied to the retrieval code. The middle months actually go through Sync. */
export function atlasCase(
  mode: AtlasMode = "title",
  identity?: Pick<HistorySource, "chatBindingKey" | "userName" | "charName">,
) {
  const binding = identity?.chatBindingKey ?? "offline:star-atlas";
  const src: HistorySource = {
    chatBindingKey: binding, state: createDefaultState(binding),
    userName: identity?.userName ?? "薛陶", charName: identity?.charName ?? "海岛天文台",
    chat: [{ is_user: false, mes: "旧灯塔要改成天文馆了。" }],
  };
  src.state.macro.initialized = true;
  const trace = mode === "trace";
  const duo = mode === "entities" || mode === "changed";
  if (trace) {
    src.state.macro.sparks = [{
      id: "TR_0_1", sourceType: "trace", sourceId: "铜钉星盘", status: "available", shownCount: 0,
      createdFloor: 0, urgency: "casual", onstage_spark: proposal, trigger_hint: "布展",
    }];
  }
  const topic = trace ? "铜钉星盘" : duo || mode === "alone" ? "" : "《夜航》";
  const exhibition = trace ? "铜钉星盘展" : topic || "新展";
  const who = duo ? ["夏衡", "许葵"] : ["夏衡"];
  const friend = duo ? "许葵" : "她妹妹";
  settle(src, "我把爷爷给我钉的那块星图从床头卸下来，拿给她看。",
    `<think>${privateNote}</think><game>夏衡沿着北斗摸过去，多摸到了一颗钉子。她让${friend}也来数。“${exhibition}下月开幕。这块图能借去展一个月吗？”</game>`,
    "夏衡来借星图。", who, trace ? ["TR_0_1"] : []);
  settle(src, "多的那颗是我家。借可以，但看展的人得能上手摸。",
    "夏衡闭着眼摸回去，摸过头了，又退回来一点。“找着了。”她把图带走了。",
    "夏衡收下星图。", ["夏衡"]);
  // A repeated cast in the intervening months. Their other business should
  // not eclipse the older work, or get copied into the Tick wholesale.
  for (let week = 1; week <= 70; week++) {
    const topicMode = !duo && topic;
    if (week === 4 && topicMode) {
      settle(src, "我来看看展台。",
        `夏衡把${exhibition}的展柜钥匙还给了馆长。“他们只肯隔着玻璃展。”`,
        "展览条件有变。", ["夏衡"]);
    } else if (week === 5 && topicMode) {
      settle(src, "那就算了，还我吧，也别翻模。",
        "她把图包好交给你，当面撕掉了借条。",
        "星图归还。", []);
    } else if (week === 12 && mode === "competing") {
      settle(src, "我陪她收书。", "夏衡拿出《候鸟》给邻居题了字。", "夏衡签赠旧书。", ["夏衡"]);
    } else if ((topicMode || mode === "changed") && week % 10 === 0) {
      settle(src, "我去看轮渡时刻。", `夏衡和许葵在检票口贴第${week}周的停航通知。`,
        "码头更新了船期。", ["夏衡", "许葵"]);
    } else {
      settle(src, "我把这周的水样送过去。", `罗叔在第${week}个瓶盖上画潮线，叫你记下盐度。`,
        `罗叔收到第${week}周的水样。`, ["罗叔"]);
    }
  }
  const also = mode === "competing" ? "和《候鸟》" : "";
  settle(src, "今天开放日，我从后门进去。",
    `夏衡把一张${exhibition}${also}的旧票塞给${friend}。“把灯关了试一次。”门里传来一阵找不着座的笑声。`,
    "夏衡在做熄灯试验。", who);
  return src;
}
