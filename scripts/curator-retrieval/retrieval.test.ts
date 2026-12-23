import assert from "node:assert/strict";
import { test } from "node:test";
import { compileAdvisoryCompass } from "../../nde-v5/firewall";
import { buildBrainTickPrompt } from "../../nde-v5/prompts";
import { transformBrainPromptPairForComposition } from "../composition-playtest/candidate";
import { buildHistoryTick, harvestHistory, inspectHistory, type HistorySource } from "./retrieval";
import { hidden, planned, privateRequest, radioCase } from "./sample";

function untouched(source: HistorySource) {
  const { base, prompt } = buildHistoryTick(source);
  assert.equal(prompt, base);
}

test("两条普通 Sync 记录就能找回旧楼。未手填关联、引文、约定、人物弧光或审批", () => {
  const source = radioCase();
  const copy = structuredClone(source);
  const ctx = harvestHistory(source);
  assert.equal(ctx.recentTurns[0].floor, 9);
  assert.ok(source.state.micro.recentFacts.every(f =>
    f.id && f.source === "sync" && !f.relatedIds && !f.evidence && f.branchSig));
  assert.equal(source.state.macro.characterArcs.length, 0);
  assert.equal(source.state.macro.plantedTraces?.length, 0);
  const before = compileAdvisoryCompass(source.state);
  const { base, prompt, reason, passage } = buildHistoryTick(source);
  assert.equal(reason, "history_only");
  assert.equal(passage?.route, "entities");
  assert.deepEqual(passage?.anchors, ["闻捷", "乔榕"]);
  assert.deepEqual(base, transformBrainPromptPairForComposition(buildBrainTickPrompt(ctx, source.state)));
  assert.equal(prompt.systemPrompt, base.systemPrompt);
  assert.deepEqual(passage?.turns.map(t => [t.floor, t.role]), [[1, "user"], [2, "assistant"], [3, "user"], [4, "assistant"]]);
  const answer = source.chat[3].mes!;
  assert.ok(!base.userPrompt.includes(answer));
  assert.ok(prompt.userPrompt.includes(answer));
  assert.ok(!JSON.stringify(passage).includes(hidden));
  assert.ok(!JSON.stringify(passage).includes(source.state.micro.recentFacts[0].fact));
  const a = privateRequest(base);
  const b = privateRequest(prompt);
  const messages = (x: typeof a) => x.messages as {role: string; content: string}[];
  assert.deepEqual(b.tool_choice, { type: "function", function: { name: "nde_deliver_result" } });
  const diff = messages(b).filter((m, i) => m.content !== messages(a)[i].content);
  assert.deepEqual(diff.map(m => m.role), ["tool"]);
  assert.ok(diff[0].content.includes(answer));
  assert.deepEqual(compileAdvisoryCompass(source.state), before);
  assert.ok(!before.d0Text.includes(answer));
  assert.deepEqual(source, copy);
});

test("微痕的原文出处和同名实物可定位历史，卡面不作引文，单凭核销不算", () => {
  const source = radioCase("trace");
  const { passage, prompt, base } = buildHistoryTick(source);
  assert.equal(passage?.route, "trace");
  assert.deepEqual(passage?.anchors, ["乔榕", "油纸伞"]);
  const [trace] = source.state.macro.plantedTraces!;
  assert.deepEqual(trace.sourceFloors, [2]);
  assert.deepEqual(trace.relatedFactIds, [source.state.micro.recentFacts[0].id]);
  // A already carries the trace's old assistant excerpt. It lacks the player's reply.
  assert.ok(base.userPrompt.includes(trace.proseRefs![0].excerpt));
  assert.ok(!base.userPrompt.includes(source.chat[3].mes!));
  assert.ok(prompt.userPrompt.includes(source.chat[3].mes!));
  assert.ok(!JSON.stringify(passage).includes(planned));
  const changes: Array<(t: typeof trace) => void> = [
    t => { t.relatedFactIds = []; },
    t => { t.provenanceStatus = "prose_partial_gap"; },
    t => { t.sourceFloors = [3]; },
    t => { t.proseRefs![0].excerpt += "未出现的物件"; },
    t => { t.proseRefs![0].truncated = true; },
    t => { t.proseRefs![0].swipeId = 1; },
    t => { t.proseRefs![0].branchSig = "other"; },
    t => { t.status = "paid_off"; },
    t => { t.focus = "乔榕"; },
  ];
  for (const change of changes) {
    const altered = structuredClone(source);
    change(altered.state.macro.plantedTraces![0]);
    untouched(altered);
  }
});

test("同一人仍须另有出处。单人、同名和多次相同交集不派单，不借主角或嵌套简称凑人数", () => {
  assert.equal(inspectHistory(radioCase("title")).passage?.route, "title");
  untouched(radioCase("alone"));
  untouched(radioCase("ambiguous"));
  const source = radioCase();
  source.state.macro.characterArcs = ["a", "b"].map(id => ({
    id, name: "乔榕", armor: "", fracture: "", shiftEvidence: "", nextCatalyst: "",
  }));
  untouched(source);
  const alias = radioCase();
  for (const f of alias.state.micro.recentFacts) f.involvedEntities = ["乔榕", "榕", alias.userName];
  untouched(alias);
});

test("拒绝原句与办理结果都按来源展示，摘要与后台判断不能覆盖玩家输入", () => {
  const source = radioCase("refusal");
  source.state.micro.recentFacts[0].fact = "双方已经答应参加直播。";
  source.state.micro.recentFacts[0].evidence = "后台伪证";
  const { prompt, passage } = buildHistoryTick(source);
  assert.ok(prompt.userPrompt.includes("不能据此认定旧约仍有效"));
  assert.ok(passage?.turns.some(t => t.role === "user" && t.prose.includes("都不行")));
  assert.ok(passage?.turns.some(t => t.role === "assistant" && t.prose.includes("另找人")));
  assert.ok(!JSON.stringify(passage).includes("双方已经答应"));
  assert.ok(!JSON.stringify(passage).includes("后台伪证"));
  assert.ok(!JSON.stringify(passage).includes("approved_for_future_brain"));
});

test("同样近轮的两份聊天独立重建 Tick，回滚、重抽、缺楼和未核定档位不跨用", () => {
  const a = radioCase("radio", "A");
  const b = radioCase("radio", "B");
  a.chat[3].mes = "甲档只同意试录。";
  b.chat[3].mes = "乙档今天拒绝。";
  assert.deepEqual(harvestHistory(a).recentTurns, harvestHistory(b).recentTurns);
  const pa = buildHistoryTick(a).prompt.userPrompt;
  const pb = buildHistoryTick(b).prompt.userPrompt;
  assert.ok(pa.includes(a.chat[3].mes) && !pa.includes(b.chat[3].mes));
  assert.ok(pb.includes(b.chat[3].mes) && !pb.includes(a.chat[3].mes));
  untouched({ ...a, state: b.state });
  const changes: Array<(s: HistorySource) => void> = [
    s => { s.chat[2].mes = s.chat[2].mes!.replace("</game>", "改写</game>"); },
    s => { s.chat[2].swipe_id = 1; },
    s => { s.chat[3].mes = "<summary>压缩的答应</summary>"; },
    s => { s.chat[4].is_system = true; },
    s => { s.chat.splice(8); },
    s => { s.chat.at(-1)!.swipe_id = 1; },
    s => { s.state.micro.recentFacts[0].branchSig = "stale"; },
    s => { s.state.micro.recentFacts[0].epistemicType = "belief"; },
    s => { s.state.micro.recentFacts[0].supersededById = "later"; },
    s => { s.state.micro.recentFacts.at(-1)!.involvedEntities = []; },
    s => { s.state.micro.recentFacts.at(-1)!.certainty = "uncertain"; },
    s => { s.state.micro.recentFacts.at(-1)!.epistemicType = "plan"; },
  ];
  for (const change of changes) {
    const source = structuredClone(a);
    change(source);
    untouched(source);
  }
});

test("预算不足整段略过，不能只给邀约、截掉后面的玩家答复", () => {
  const source = radioCase();
  source.chat[3].mes = "礼拜天不录。" + "。".repeat(harvestHistory(source).budgets!.totalChars);
  const { reason, prompt, base } = buildHistoryTick(source);
  assert.equal(reason, "over_budget");
  assert.equal(prompt, base);
});

test("若在下一轮之后又改口，只重见单个名字就提示缺口。另有可核的微痕实物才补原轮", () => {
  const later = buildHistoryTick(radioCase("later"));
  assert.deepEqual(later.passage?.omittedFloors, [6]);
  assert.ok(later.prompt.userPrompt.includes("记录未摘录（F6）"));
  assert.ok(!later.prompt.userPrompt.includes("这段别存了"));
  const specific = buildHistoryTick(radioCase("trace_later"));
  assert.deepEqual(specific.passage?.omittedFloors, []);
  assert.deepEqual(specific.passage?.turns.map(t => t.floor), [1, 2, 3, 4, 5, 6]);
  assert.ok(specific.prompt.userPrompt.includes("这段别存了"));
});

test("原始邀约刚出近轮，紧接的答复和办理已有全文时保留出处，不重复突出整段", () => {
  const source = radioCase("refusal", "just-outside-window", true);
  assert.equal(harvestHistory(source).recentTurns[0].floor, 3);
  const { prompt, passage } = buildHistoryTick(source);
  assert.equal(passage?.floor, 2);
  assert.ok(prompt.userPrompt.includes("紧接的 F3–F4 全文已在近轮中"));
  for (const t of passage!.turns.slice(2)) assert.equal(prompt.userPrompt.split(t.prose).length, 2);
});
