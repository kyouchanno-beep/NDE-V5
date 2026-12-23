import assert from "node:assert/strict";
import { test } from "node:test";
import { compileAdvisoryCompass } from "../../nde-v5/firewall";
import { buildLongHistoryTick, inspectLongHistory } from "./long-history";
import { atlasCase, privateNote, proposal } from "./long-sample";
import { buildHistoryTick, harvestHistory, type HistorySource } from "./retrieval";
import { privateRequest, settle } from "./sample";

const original = atlasCase();
const clone = () => structuredClone(original);

function abstain(src: HistorySource, reason?: string) {
  const result = buildLongHistoryTick(src);
  if (reason) assert.equal(result.reason, reason);
  assert.equal(result.prompt, result.base);
  assert.equal(result.passage, undefined);
}

test("旧事实自然淘汰后，按这条分支原楼带回提议、条件、改口与归还，只改私有 Tick", () => {
  const src = clone();
  const retained = src.state.micro.recentFacts;
  assert.equal(retained[0].floor, 52);
  assert.equal(retained.at(-1)!.floor, 146);
  assert.ok(retained.every(f => f.source === "sync" && !f.relatedIds && !f.evidence));
  assert.equal(src.state.macro.characterArcs.length, 0);
  assert.equal(src.state.macro.plantedTraces?.length, 0);
  assert.equal(buildHistoryTick(src).reason, "no_intersection");
  const before = compileAdvisoryCompass(src.state);
  const { base, prompt, reason, passage } = buildLongHistoryTick(src);
  assert.equal(reason, "history_only");
  assert.deepEqual(inspectLongHistory(src).passage, passage);
  assert.deepEqual(passage!.anchors, ["夏衡", "《夜航》"]);
  assert.equal(passage!.route, "title");
  assert.deepEqual(passage!.subjectFloors, [2, 12]);
  assert.deepEqual(passage!.turns.map(t => t.floor), [1, 2, 3, 4, 11, 12, 13, 14]);
  assert.deepEqual(passage!.omittedFloors, [24, 44, 64, 84, 104, 124, 144]);
  assert.ok(!JSON.stringify(passage).includes("停航通知"));
  assert.equal(prompt.systemPrompt, base.systemPrompt);
  assert.ok(!prompt.userPrompt.includes(privateNote));
  for (const t of passage!.turns) {
    assert.ok(!base.userPrompt.includes(t.prose));
    assert.ok(prompt.userPrompt.includes(t.prose));
    assert.ok(!before.d0Text.includes(t.prose));
  }
  const messages = (p: typeof base) => privateRequest(p).messages as { role: string; content: string }[];
  const old = messages(base);
  const changed = messages(prompt).filter((m, i) => m.content !== old[i].content);
  assert.deepEqual(changed.map(m => m.role), ["tool"]);
  for (const floor of [3, 13, 14]) assert.ok(changed[0].content.includes(src.chat[floor].mes!));
  assert.ok(changed[0].content.includes("别据此认定今天还有约"));
  assert.deepEqual(compileAdvisoryCompass(src.state), before);
  assert.deepEqual(src, original);
});

test("关联起点与后续在同一条时间线上查，近期也有同题不覆盖远处原话、不复印近轮", () => {
  const src = clone();
  settle(src, "票背写了什么？", "夏衡说，《夜航》的票背是给你画图用的。", "夏衡说明票的用处。", ["夏衡"]);
  settle(src, "还是别画了，我听一会儿。", "她把铅笔收回去了。", "夏衡收回铅笔。", []);
  settle(src, "转过身。", "夏衡递了张《夜航》的新票来。", "夏衡递票。", ["夏衡"]);
  const { prompt, passage } = buildLongHistoryTick(src);
  assert.deepEqual(passage!.subjectFloors, [2, 12, 146, 148]);
  assert.ok(prompt.userPrompt.includes(src.chat[13].mes!));
  for (const n of [147, 148, 149, 150]) assert.equal(prompt.userPrompt.split(src.chat[n].mes!).length, 2);
  src.chat[148].swipe_id = 1;
  abstain(src, "conflicting_swipe");
});

test("近轮保留排版外壳时，完整公开内容按同楼同版本去重，不重复投递问答", () => {
  const src = clone();
  const reply = "夏衡说，《夜航》的票背可以拿来画家门口的路。";
  settle(src, "这是什么纸？", `<content>\n${reply}\n</content>`, "夏衡递票。", ["夏衡"]);
  settle(src, "没带笔。", "夏衡把《夜航》的铅笔盒整个递过来了。", "夏衡递笔。", ["夏衡"]);
  const { prompt, base, passage } = buildLongHistoryTick(src);
  assert.ok(passage?.turns.some(t => t.floor === 148 && t.prose === reply));
  assert.ok(base.userPrompt.includes(reply));
  assert.equal(prompt.userPrompt.split(reply).length, 2);
  assert.ok(prompt.userPrompt.includes("F147–F148 全文在近轮中"));
  assert.ok(prompt.userPrompt.includes(src.chat[13].mes!));
});

test("仅有题名的原话也可能改口，带回紧邻回答并明示未必相关", () => {
  const src = clone();
  src.chat[19].mes = "《夜航》的那件事还算数吗？";
  src.chat[20].mes = "“你找错人了。”";
  src.chat[21].mes = "那就不展了。";
  const { passage, prompt } = buildLongHistoryTick(src);
  assert.deepEqual(passage!.topicOnlyFloors, [20]);
  assert.ok(prompt.userPrompt.includes("仅题名或物件称呼相同，未必相关"));
  assert.ok(prompt.userPrompt.includes(src.chat[21].mes!));
});

test("只有唯一一组称呼时允许回看，后来仅见一位原答复人要标明可能无关", () => {
  const src = atlasCase("entities");
  src.chat[15].mes = "那件东西还我吧。";
  src.chat[16].mes = "夏衡把它交还。";
  const { passage, prompt } = buildLongHistoryTick(src);
  assert.equal(passage!.route, "entities");
  assert.equal(passage!.otherAppearance, 16);
  assert.ok(prompt.userPrompt.includes(src.chat[15].mes!));
  assert.ok(prompt.userPrompt.includes("仅称呼相同，未必相关"));
  // No recent-only shortcut when an older occurrence of both labels exists.
  settle(src, "走到码头。", "许葵和夏衡在买票。", "二人买票。", ["夏衡", "许葵"]);
  abstain(src, "ambiguous");
  abstain(atlasCase("changed"), "ambiguous");
  abstain(atlasCase("alone"), "no_intersection");
  abstain(atlasCase("competing"), "competing_topics");
});

test("过窗的 V2 微痕必须仍能对回本分支原话和版本，不能用原提案或已失效附件", () => {
  const src = atlasCase("trace");
  const { passage } = buildLongHistoryTick(src);
  assert.equal(passage!.route, "trace");
  assert.deepEqual(passage!.anchors, ["夏衡", "铜钉星盘"]);
  assert.ok(passage!.turns.some(t => t.prose.includes("撕掉了借条")));
  assert.ok(!JSON.stringify(passage).includes(proposal));
  const changes: Array<(s: HistorySource) => void> = [
    s => { s.chat[2].swipe_id = 1; },
    s => { s.chat[2].mes = s.chat[2].mes!.replace("一个月", "一个季度"); },
    s => { s.state.macro.plantedTraces![0].status = "paid_off"; },
    s => { s.state.macro.plantedTraces![0].relatedFactIds = []; },
    s => { s.state.macro.plantedTraces![0].proseRefs![0].truncated = true; },
    s => { s.state.macro.plantedTraces![0].proseRefs![0].excerpt += "有歧义"; },
  ];
  for (const change of changes) {
    const altered = structuredClone(src);
    change(altered);
    abstain(altered);
  }
});

test("同一近窗下旧回答重写只取所选版本，缺楼、跨档、无效当前结算和过长改口整段退回", () => {
  const branch = clone();
  branch.chat[3].mes = "我没有同意，收回星图。";
  branch.chat[4].swipe_id = 2;
  branch.chat[4].mes = "夏衡当场收手。";
  assert.deepEqual(harvestHistory(branch).recentTurns, harvestHistory(original).recentTurns);
  const { prompt } = buildLongHistoryTick(branch);
  assert.ok(prompt.userPrompt.includes(branch.chat[3].mes!));
  assert.ok(prompt.userPrompt.includes("F4/S2"));
  assert.ok(!prompt.userPrompt.includes(original.chat[3].mes!));
  const changes: Array<(s: HistorySource) => void> = [
    s => { s.chatBindingKey = "foreign"; },
    s => { s.chat.splice(120); },
    s => { s.chat.at(-1)!.swipe_id = 2; },
    s => { s.chat[3].mes = "<summary>口头以外的摘要</summary>"; },
    s => { s.chat[14].is_system = true; },
    s => { s.chat[20].mes = "<game>夏衡说《夜航》办完了。"; },
    s => { s.state.micro.recentFacts.at(-1)!.certainty = "uncertain"; },
    s => { s.state.micro.recentFacts.at(-1)!.involvedEntities = ["《夜航》", "夜航"]; },
  ];
  for (const change of changes) {
    const s = clone();
    change(s);
    abstain(s);
  }
  const huge = clone();
  huge.chat[13].mes += "。".repeat(harvestHistory(huge).budgets!.historicalSummariesChars);
  abstain(huge, "over_budget");
});
