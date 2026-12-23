import { normalizeProseForTimelineGuard } from "../../nde-v5/harvester";
import { computeBranchSig } from "../../nde-v5/ledger";
import { buildProviderRequestBody, validateAndSanitizeSyncResult } from "../../nde-v5/llm";
import { applySyncResult, createDefaultState } from "../../nde-v5/state";
import type { BrainPromptPairLike } from "../composition-playtest/candidate";
import { harvestHistory, type HistorySource } from "./retrieval";

export type Variant = "radio" | "trace" | "title" | "refusal" | "ambiguous" | "alone" | "later" | "trace_later";
const key = "offline-radio";
export const hidden = "试播间备用录音的取件密码";
export const planned = "伞柄上夹着一张没有寄出的调令";

/** Handwritten Sync replies. The same validator and settlement code as the engine mint
 * the ledger facts and (where applicable) the trace references. No manual evidence links. */
export function settle(source: HistorySource, user: string, story: string, fact: string, involved: string[], consumed: string[] = []) {
  source.chat.push({ is_user: true, mes: user }, { is_user: false, mes: story });
  const turn = harvestHistory(source).latestAssistantTurn!;
  const reply = validateAndSanitizeSyncResult({
    intensity: "calm", fact_line: fact, fact_involved: involved,
    consumed_spark_ids: consumed, next_stage_mode: "replan_now",
  }, { knownSparkIds: source.state.macro.sparks.map(s => s.id) });
  if (!reply.ok || !reply.value) throw new Error(reply.reason);
  source.state = applySyncResult(source.state, reply.value, turn.floor, turn.swipeId, 5, {
    branchSig: computeBranchSig({
      chatBindingKey: source.chatBindingKey, floor: turn.floor, swipeId: turn.swipeId,
      proseAnchor: normalizeProseForTimelineGuard(turn.proseExcerpt),
    }),
    floorProse: turn.proseExcerpt, floorProseTruncated: turn.wasTruncated,
  }).state;
}

/** Original fictional conversation. No player annotation, supplied archive or curated promise. */
export function radioCase(mode: Variant = "radio", binding = key, briefInterlude = false) {
  const source: HistorySource = {
    chatBindingKey: binding, state: createDefaultState(binding), userName: "林川", charName: "夜班电台",
    chat: [{ mes: "镇上的电台借了修鞋铺的后屋录广播剧。", is_user: false }],
  };
  source.state.macro.initialized = true;
  const duo = ["闻捷", "乔榕"];
  const trace = mode === "trace" || mode === "trace_later";
  const solo = trace || mode === "title" || mode === "alone";
  if (trace) {
    source.state.macro.sparks = [{
      id: "TR_0_1", sourceType: "trace", sourceId: "油纸伞", status: "available", shownCount: 0,
      createdFloor: 0, urgency: "casual", onstage_spark: planned, trigger_hint: "道具间",
    }];
  }
  const voice = solo ? "编导" : "闻捷";
  const title = mode === "title" ? "《末班车》" : "";
  settle(source,
    "我把湿外套搭上椅背，挤进后屋看他们怎么录音。",
    `<think>${hidden}</think><game>乔榕抓了把干豌豆塞到你手里。${voice}撑开一把油纸伞。“${title}还缺场雨。今天试个音，礼拜天再来跟一场直播，行吗？”</game>`,
    "剧组试做雨声，邀请林川参与试录与正式演出。", solo ? ["乔榕"] : duo,
    trace ? ["TR_0_1"] : []);
  if (mode === "refusal") {
    settle(source, "都不行，豆子你拿回去吧。", "乔榕把豆子兜回来，另找人去了。", "林川拒绝参演。", ["乔榕"]);
  } else {
    settle(source,
      "试一次行。礼拜天别排我。我把伞翻过来，豆子顺着伞骨往里倒。",
      "耳机里，雨从街上一路跑到了领口。乔榕嫌最后一声太响，自己换了两颗绿豆重来。试音单上你那一格打了个勾，直播那格仍空着。",
      "林川参加试音，剧组调整了音效。", ["乔榕"]);
  }
  if (mode === "ambiguous") {
    settle(source, "车钱得另外算。", "闻捷给乔榕补了路费，票根另封。", "剧组结清路费。", duo);
  }
  if (mode === "later" || mode === "trace_later") {
    settle(source, "这段别存了。", `乔榕把${trace ? "油纸伞" : "道具"}归还，清掉了试音。`, "试录材料已清理。", ["乔榕"]);
  }
  // The player spends the intervening time doing something else.
  const interlude = [
    ["我回前屋帮师傅。", "阮姨往你面前扔了一只小皮靴，鞋跟歪了。", "阮姨交来皮靴。"],
    ["我照着左脚削右脚。", "刨掉两片，鞋跟落地却只着了一边。", "林川试修鞋跟。"],
    ["请穿鞋的孩子走两步。", "她踮着右脚，手里紧紧攥着一根黄丝带。", "孩子试鞋。"],
    ["我看看鞋里。", "鞋头塞着一团纸，是去年冬天买大了垫的。", "靴内有纸团。"],
    ["我把纸团掏出来，给她系好鞋带。", "这回两边落地都响了，右脚短促些。", "林川整理皮靴。"],
    ["右边补块胶试试。", "孩子在台阶上来回跑，忽然停下，问能不能换回去。", "孩子想换回原样。"],
    ["为什么？", "“外公眼睛不好。他听见嗒、嗒嗒，就知道是我。”", "女孩解释外公靠脚步认人。"],
    ["那就照旧。", "阮姨在鞋底嵌了块小铜片，试到那一脚又会唱为止。", "皮靴修好，留住了特别的脚步声。"],
    ["我收了工具，擦干净工作台。", "礼拜天到了。店门口挂着一串刚洗好的鞋垫。", "修鞋铺收摊。"],
  ];
  for (const [user, story, fact] of (briefInterlude ? interlude.slice(3) : interlude)) {
    settle(source, user, story, fact, ["阮姨"]);
  }

  settle(source,
    "我坐在门槛上，打开收音机。",
    `${voice}在电台里说：“${title}来猜猜，刚才走过去的是谁？”\n\n手机一震。乔榕发来一张${trace ? "油纸伞" : "候车亭"}的照片，底下只有一句：“这里听得清吗？”`,
    "电台播出猜人环节，乔榕另外发来消息。", solo ? ["乔榕"] : duo);
  return source;
}

export function privateRequest(prompt: BrainPromptPairLike) {
  return buildProviderRequestBody({
    ...prompt, expectJson: false, useArmor: true,
    profile: { provider: "openai", baseUrl: "", apiKey: "", model: "offline", customHeaders: "", temperature: 0, maxTokens: 0 },
  });
}
