import assert from "node:assert/strict";
import { test } from "node:test";
import { normalizeProseForTimelineGuard } from "../../nde-v5/harvester";
import { computeBranchSig } from "../../nde-v5/ledger";
import { applySyncResult, createDefaultState } from "../../nde-v5/state";
import { openScroll } from "../curator-scroll/source";
import { collectAtlas, projectAtlas, type AtlasIndex, type AtlasSession } from "./data";

type Chat = ReturnType<AtlasSession["host"]["getSTContext"]>["chat"];

function fixture() {
  const chat: Chat = [{ mes: "码头。", is_user: false }];
  const live = { isReliable: true, bindingKey: "island::solo", groupId: "" };
  const o = {
    state: createDefaultState(live.bindingKey),
    apiSettings: { customStripTags: "" },
    host: { getSTContext: () => ({ chat }) },
    resolveLiveChatIdentity: () => live,
  };
  function settle(prose: string, involved: string[], raw = prose, rerun = false) {
    if (!rerun) chat.push({ is_user: true, mes: "看看。", swipe_id: 0 }, { mes: raw, swipe_id: 0 });
    const floor = chat.length - 1;
    o.state = applySyncResult(o.state, {
      fact_line: "后台猜测，不作为正文。", fact_involved: involved, fact_holders: ["后台知情者"],
      consumed_spark_ids: [], expired_spark_ids: [], intensity: "calm",
    }, floor, 0, 5, { branchSig: computeBranchSig({
      chatBindingKey: live.bindingKey, floor, swipeId: 0, proseAnchor: normalizeProseForTimelineGuard(prose),
    }) }).state;
  }
  const project = (index?: AtlasIndex, end?: number) => projectAtlas(o, openScroll(o, end)!, index);
  return { chat, o, live, project, settle };
}

test("沿一个称呼找回不同经历，当前投影只摘已见的原文，不把同名当身份、把提议或代演当承诺", () => {
  const { settle, project, o } = fixture();
  const first = "阿琴说，修船的钱她先垫。";
  settle(first, ["阿琴", "袁叔"], "<draft>袁叔的秘密</draft><game>" + first + "</game><summary>暗号</summary>");
  const earlier = collectAtlas(o);
  const next = "袁叔把钱递给阿琴。我答应下星期帮他。";
  settle(next, ["阿琴", "袁叔"]);
  const later = "北岛也有一位叫阿琴的修船匠。";
  settle(later, ["阿琴"]);
  const index = collectAtlas(o, earlier)!;
  assert.deepEqual(project(index, 2).names, ["阿琴"]);
  const { names, scenes } = project(index);
  assert.deepEqual(new Set(names), new Set(["阿琴", "袁叔"]));
  assert.deepEqual(scenes.map(s => s.names), [["阿琴"], ["阿琴", "袁叔"], ["阿琴"]]);
  assert.deepEqual(scenes.flatMap(s => s.quotes), [first, next, later]);
  assert.doesNotMatch(JSON.stringify(scenes), /暗号|后台|秘密|承诺|朋友/);
  assert.doesNotMatch(JSON.stringify(index), /阿琴|袁叔|暗号|后台|秘密|island|修船/);
  assert.deepEqual(project(), project(index));
});

test("真实结算窗口轮换后仍能找回早期称呼，重开旧档不靠后来揭晓的名字补齐缺口", () => {
  const { settle, project, o, chat } = fixture();
  settle("葛师傅向工棚里的夏宁招手。", ["葛师傅"]);
  let index = collectAtlas(o)!;
  for (let i = 0; i < 52; i++) {
    settle("夏宁修好第" + (i + 1) + "个木箱。", ["夏宁"]);
    index = JSON.parse(JSON.stringify(collectAtlas(o, index)));
  }
  assert.equal(o.state.micro.recentFacts.some(f => f.floor === 2), false);
  assert.deepEqual(project().names, ["夏宁"]);
  assert.deepEqual(project(index).names, ["夏宁", "葛师傅"]);
  assert.deepEqual(project(index, 2).names, ["葛师傅"]);
  assert.deepEqual(project(index, 0).names, []);
  assert.deepEqual(project(index).scenes.map(s => s.floor), Array.from({ length: 53 }, (_, i) => 2 * (i + 1)));
  const original = structuredClone(o.state);
  assert.deepEqual(collectAtlas(o, index), index);
  assert.deepEqual(o.state, original);
  // No need to extract any older body to record the next turn.
  Object.defineProperty(chat[2], "mes", { get() { throw Error("别翻旧文"); } });
  settle("芦笛吹响了。", ["芦笛"]);
  assert.equal(collectAtlas(o, index)?.anchors.length, 54);
});

test("原位更正、同楼重算、撤销和补结算只留当前指向，不覆盖其他来源", () => {
  const { settle, project, o } = fixture();
  settle("卡洛听见阿彪在吹口哨。", ["阿彪"]);
  const text = "卡洛从阿彪手里接过船票。";
  settle(text, ["阿彪"]);
  const before = collectAtlas(o)!;
  const [first, latest] = o.state.micro.recentFacts;
  first.involvedEntities = ["卡洛"];
  assert.deepEqual(project(before).scenes.map(s => s.names), [["卡洛"], ["阿彪"]]);
  latest.supersededById = "已替换";
  assert.deepEqual(project(before).names, ["卡洛"]);
  first.source = "catchup";
  first.branchSig = "wrong";
  assert.deepEqual(project(before).names, []);
  settle(text, ["卡洛"], text, true);
  const after = collectAtlas(o, before);
  assert.deepEqual(project(after).scenes.map(s => s.names), [["卡洛"]]);
});

test("单个旧楼补结算不会误删其后已移出窗口的经历；真实续写结算才更新同 ID 的尾文", () => {
  const { settle, project, o, chat } = fixture();
  settle("钟叔说明天来修锁。", ["钟叔"]);
  settle("小邢换了副备用锁。", ["小邢"]);
  const text = "秦陶往回走。" + "雾又浓了。".repeat(50);
  settle(text, ["秦陶"]);
  const index = collectAtlas(o)!;
  const [first, , latest] = o.state.micro.recentFacts;
  o.state.micro.recentFacts = [{ ...first, source: "catchup" }, latest];
  const next = collectAtlas(o, index);
  assert.deepEqual(project(next).names, ["秦陶", "小邢", "钟叔"]);
  const extended = text + "原来秦陶带着钥匙。";
  chat[6].mes = extended;
  assert.deepEqual(project(next).names, ["小邢", "钟叔"]);
  settle(extended, ["秦陶"], extended, true);
  assert.equal(o.state.micro.recentFacts.at(-1)?.id, latest.id);
  const settled = collectAtlas(o, next, 6);
  assert.equal(project(settled).scenes.at(-1)?.quotes[0], extended);
  o.state.micro.recentFacts.pop();
  assert.deepEqual(project(collectAtlas(o, settled, 6)).names, ["小邢", "钟叔"]);
});

test("不采私有材料和认知推断。标签只从当前公开正文核对，无版本的旧档宁缺", () => {
  const { settle, project, o } = fixture();
  settle("张师傅刚进门。", ["张师傅", "新老板"]);
  const f = o.state.micro.recentFacts[0];
  const prior = collectAtlas(o)!;
  Object.defineProperty(o.state, "macro", { get() { throw Error("不能读底牌"); } });
  assert.deepEqual(project(prior).names, ["张师傅"]);
  for (const patch of [
    { id: undefined }, { branchSig: undefined }, { swipeId: undefined },
    { source: "brain" as const }, { source: "legacy" as const },
    { epistemicType: "hypothesis" as const }, { epistemicType: "belief" as const },
    { epistemicType: "plan" as const }, { certainty: "uncertain" as const },
  ]) {
    o.state.micro.recentFacts = [{ ...f, ...patch }];
    assert.deepEqual(project(prior).names, []);
  }
});

test("同文重抽、原文尾部更改、隐藏、删楼、切档均撤下原出处，旧索引不提供可直接展示的文本", () => {
  const { settle, project, o, chat, live } = fixture();
  const text = "孟贺坐在门口。" + "下雨了。".repeat(50) + "他没有走。";
  settle(text, ["孟贺"]);
  const before = collectAtlas(o)!;
  const row = chat[2];
  Object.assign(row, { swipes: [text, text] });
  const book = openScroll(o)!;
  row.swipe_id = 1;
  assert.deepEqual(projectAtlas(o, book, before).names, []);
  assert.deepEqual(project(before).names, []);
  row.swipe_id = 0;
  row.mes = row.swipes![0] = text.slice(0, -5) + "他走了。";
  assert.deepEqual(project(before).names, []);
  row.mes = row.swipes![0] = text;
  row.is_user = true;
  assert.deepEqual(project(before).names, []);
  row.is_user = false;
  row.extra = { hidden: true };
  Object.defineProperty(row, "mes", { get() { throw Error("不许读隐藏楼"); }, configurable: true });
  assert.equal(collectAtlas(o, before)?.anchors.length, 0);
  assert.deepEqual(project(before).names, []);
  Object.defineProperty(row, "mes", { value: text });
  row.extra = {};
  assert.deepEqual(project(before).names, ["孟贺"]);
  o.state.micro.recentFacts = [];
  live.bindingKey = o.state.chatBindingKey = "island::other";
  assert.deepEqual(project(before).names, []);
  live.bindingKey = o.state.chatBindingKey = "island::solo";
  o.state.chatSessionId = "another-instance";
  assert.deepEqual(project(before).names, []);
  chat.pop();
  assert.deepEqual(project(before).names, []);
  live.groupId = "group";
  assert.equal(collectAtlas(o, before), undefined);
});

test("旧档拼接、读到更早时点、损坏的偏移量与后台混入不能把未知内容带到图上", () => {
  const { settle, project, o, chat } = fixture();
  settle("夏白关上了门。", ["夏白"]);
  const index = collectAtlas(o)!;
  settle("冯芸推开窗。", ["冯芸"]);
  const combined = collectAtlas(o, index)!;
  o.state.micro.lastSyncedFloor = 2;
  assert.deepEqual(project(combined).names, ["夏白"]);
  o.state.micro.recentFacts = [];
  combined.anchors[0].spans = [[0, 999]];
  Object.assign(combined.anchors[0], { names: ["后台称呼"], quotes: ["不可显示"] });
  assert.deepEqual(project(combined).names, []);
  Object.defineProperty(chat, 4, { get() { throw Error("不能读后文"); } });
  assert.deepEqual(project(index, 2).names, ["夏白"]);
});
