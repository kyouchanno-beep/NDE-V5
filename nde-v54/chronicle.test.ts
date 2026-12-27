import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizeProseForTimelineGuard } from "../nde-v5/harvester";
import { computeBranchSig } from "./ledger";
import { reconcileLoadedChatState, rollbackToFloor } from "./persistence";
import { mergeBrainPayload } from "./plans";
import { beginHistoryReview } from "./history";
import { compileAdvisoryCompass } from "./firewall";
import { applySyncResult, createDefaultState, createDefaultApiSettings } from "./state";
import type { Session } from "./atlas";
import { chronicleStatus, collectNow, hooks, readForPlayer, setAutomatic, stopChronicle } from "./chronicle";

const first = "许遥把一支没削的铅笔留在柜台上。";
const last = "到了下午，方琳拿着一幅铅笔画来找许遥。";
const reply = {
  threads: [{ id: 1, title: "柜台上的铅笔", names: ["许遥", "方琳"], changes: [
    { kind: "event", text: "许遥留了铅笔，方琳下午拿着画来。", sources: [
      { floor: 2, quote: first }, { floor: 4, quote: last },
    ] },
  ] }],
  echo: { text: "早上的铅笔，下午的画。", sources: [{floor: 2, quote: first}, {floor: 4, quote: last}] },
};
function answer(body: unknown) {
  return Response.json({ choices: [{ message: { role: "assistant", content: JSON.stringify(body) }, finish_reason: "stop" }] });
}
function deferred() {
  let done!: (v: Response) => void;
  const received = new Promise<Response>(r => { done = r; });
  return { received, done };
}

function run(mock: () => Promise<Response> = async () => answer(reply), uncertainOpening = false) {
  const id = { bindingKey: "bound", isReliable: true, chatId: "one", charName: "卡", groupId: "" };
  const chat: ReturnType<Session["host"]["getSTContext"]>["chat"] = [{mes: "画店刚开门。"}];
  const calls: RequestInit[] = [];
  const o: Session = {
    state: createDefaultState(id.bindingKey), apiSettings: createDefaultApiSettings(),
    resolveLiveChatIdentity() { return id; }, isDisposed: false,
    host: {
      getSTContext: () => ({ chat, name1: "玩家" }),
      fetchImpl: async (_url, init) => { calls.push(init!); return mock(); },
    },
    emit() {}, persistState() {},
  };
  o.state.enabled = true;
  o.state.macro.backstageVault = "一个从未上场的秘密";
  Object.assign(o.apiSettings.brain, {
    provider: "openai", baseUrl: "https://example.invalid/v1", model: "example", apiKey: "mock",
    antiRefusalMode: "tool_armor", proxyMode: "direct",
  });
  function add(text: string, names: string[]) {
    chat.push({is_user: true, mes: "场外打算留到下次。"}, {mes: "<game>" + text + "</game>", swipe_id: 0});
    const floor = chat.length - 1;
    o.state = applySyncResult(o.state, {
      fact_line: "场记内部记录", fact_involved: names, fact_holders: [],
      fact_epistemic: "fact", fact_certainty: uncertainOpening && floor === 2 ? "uncertain" : "confirmed",
      consumed_spark_ids: [], expired_spark_ids: [], intensity: "calm",
    }, floor, 0, 5, { branchSig: computeBranchSig({
      floor, swipeId: 0, chatBindingKey: id.bindingKey, proseAnchor: normalizeProseForTimelineGuard(text),
    }) }).state;
    hooks.settled?.(o, floor);
  }
  add(first, ["许遥"]);
  add(last, ["许遥", "方琳"]);
  o.state.macro.initialized = true;
  o.state.macro.lastBrainFloor = 2;
  o.state.macro.arcWave.tidalPhase = "peak";
  const before = structuredClone(o.state);
  o.state.macro.lastBrainFloor = 4;
  o.state.macro.arcWave.tidalPhase = "aftermath";
  return { o, id, chat, add, calls, before };
}

test("默认不发送，主动整理只交付可见正文，一次请求不写入编剧和场记", async () => {
  const {o, before, calls} = run();
  hooks.load?.(o);
  hooks.accepted?.(o, before);
  assert.equal(readForPlayer(o), undefined);
  assert.equal(calls.length, 0);
  const keep = structuredClone([o.state.macro, o.state.micro, o.state.checkpoints]);
  await collectNow(o);
  assert.equal(calls.length, 1);
  const body = String(calls[0].body);
  assert.ok(body.includes(first) && body.includes(last));
  for (const omitted of ["场外打算", "从未上场", "场记内部", "tool_choice"]) assert.ok(!body.includes(omitted));
  assert.deepEqual(readForPlayer(o)?.threads, reply.threads);
  assert.equal(chronicleStatus(o).calls, 1);
  assert.equal(chronicleStatus(o).auto, false);
  assert.deepEqual([o.state.macro, o.state.micro, o.state.checkpoints], keep);
  o.state = JSON.parse(JSON.stringify(o.state));
  hooks.load?.(o);
  assert.deepEqual(readForPlayer(o)?.echo, reply.echo);
  await collectNow(o);
  assert.equal(calls.length, 1);
});

test("阶段收束才自动整理，迟到结果不倒带，继续玩后不再显示旧回响", async () => {
  const {received, done} = deferred();
  const {o, before, add, calls} = run(() => received);
  setAutomatic(o, true);
  o.state.macro.arcWave.tidalPhase = "rising";
  hooks.accepted?.(o, before);
  assert.equal(calls.length, 0);
  o.state.macro.arcWave.tidalPhase = "aftermath";
  hooks.accepted?.(o, before);
  assert.ok(chronicleStatus(o).busy);
  await collectNow(o);
  assert.equal(calls.length, 1);
  add("方琳把画卷了起来。", ["方琳"]);
  done(answer(reply));
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal(chronicleStatus(o).busy, false);
  assert.equal(o.state.micro.lastSyncedFloor, 6);
  assert.equal(readForPlayer(o)?.throughFloor, 4);
  assert.equal(readForPlayer(o)?.echo, undefined);
});

test("修改、重抽、切档、关闭或取消后，在途结果不能落到新现场", async () => {
  for (const action of ["edit", "swipe", "switch", "stop", "disable", "reset"]) {
    const {received, done} = deferred();
    const {o, chat, calls, id} = run(() => received);
    setAutomatic(o, true);
    const work = collectNow(o);
    assert.equal(calls.length, 1);
    if (action === "edit") chat[1].mes = "其实我没说过那句话。";
    if (action === "swipe") chat[2].swipe_id = 1;
    if (action === "switch") id.bindingKey = "another";
    if (action === "stop") stopChronicle(o);
    if (action === "disable") setAutomatic(o, false);
    if (action === "reset") hooks.invalidate?.(o, "reset");
    done(answer(reply));
    await work;
    assert.equal(o.state.chronicle, undefined, action);
    assert.equal(chronicleStatus(o).busy, false);
    if (action === "disable" || action === "reset") assert.equal(chronicleStatus(o).auto, false);
  }
});

test("历史更正不再展示已失效的整理，聊天切换不继承额外调用许可", async () => {
  const {o, chat} = run();
  await collectNow(o);
  assert.ok(readForPlayer(o));
  setAutomatic(o, true);
  chat[2].mes += "另一个走向。";
  hooks.invalidate?.(o, "history_mutated");
  assert.equal(readForPlayer(o), undefined);
  hooks.load?.(o);
  assert.equal(o.state.chronicle, undefined);
  hooks.invalidate?.(o, "chat_switch");
  assert.equal(chronicleStatus(o).auto, false);
});

test("同档保留公开经历，原生分支、撤楼和不同选本不能携入旧解读，注入始终不变", async () => {
  const {o, chat, id, calls} = run();
  const stage = () => compileAdvisoryCompass(o.state, { observedAssistantFloor: 4 });
  const original = stage();
  await collectNow(o);
  const raw = JSON.parse(JSON.stringify(o.state));
  assert.equal(raw.chronicle?.batches?.length, 1);
  assert.ok(!JSON.stringify(raw.checkpoints).includes("柜台上的铅笔"));
  assert.ok(!JSON.stringify(raw.chronicle).includes("场外打算"));
  assert.deepEqual(stage(), original);
  const loaded = reconcileLoadedChatState(raw, id.bindingKey, 4, 0, 4);
  o.state = loaded.state;
  hooks.load?.(o);
  assert.equal(readForPlayer(o)?.throughFloor, 4);
  assert.equal(chronicleStatus(o).calls, 1);
  const branch = reconcileLoadedChatState(raw, "another::person", 4, 0, 4);
  assert.ok(branch.branchDetected);
  assert.equal(branch.state.chronicle, undefined);
  assert.equal(branch.state.chronicleCalls, undefined);
  chat[4].swipe_id = 1;
  assert.equal(readForPlayer(o), undefined);
  chat[4].swipe_id = 0;
  assert.equal(readForPlayer(o)?.throughFloor, 4);
  chat.splice(3);
  o.state = rollbackToFloor(o.state, 2).state;
  hooks.load?.(o);
  assert.equal(readForPlayer(o), undefined);
  assert.equal(calls.length, 1);
});

test("代理拒绝、返回非 JSON 或服务要求重试，最多发出一次计费请求", async () => {
  for (const status of [403, 429, 200]) {
    const {o, calls} = run(async () => new Response("no json", { status }));
    await collectNow(o);
    assert.equal(calls.filter(c => c.method === "POST").length, 1);
    assert.ok(calls.every(c => c.redirect === "error"));
    assert.equal(o.state.chronicle, undefined);
  }
});

test("保留同一个事件编号的更正会撤下历史，不能等到旧账轮换后再恢复", async () => {
  const {o, add, calls, id} = run(undefined, true);
  await collectNow(o);
  assert.ok(readForPlayer(o));
  add("次日许遥说起那支铅笔的来路。", ["许遥"]);
  const before = o.state;
  const fact = before.micro.recentFacts.find(x => x.floor === 2)!;
  assert.equal(fact.certainty, "uncertain");
  const review = beginHistoryReview({
    chatBindingKey: id.bindingKey, chatId: id.chatId, charName: id.charName, charHash: "fixture", userName: "玩家",
    lastFloor: 6, totalFloors: 7, lastIsUser: false, hasExplicitDirectorNote: false, latestUserText: "",
    isBypassMode: false, charCardBio: "", activeWorldbookLore: "", activeWorldbookKeys: [],
    mvuSnapshot: "", historicalSummaries: [], recentTurns: [], latestAssistantTurn: null,
    assistantTurnCount: 3, isBlankOrMinimalCard: false,
  }, before, o);
  review.rendered(review.text, review.text);
  const resolve = review.seal(review.text);
  assert.ok(resolve);
  const merged = mergeBrainPayload(before, {
    fact_corrections: [{ id: fact.id, fact: "笔原本在柜台。" }],
  }, 6, false, undefined, resolve);
  assert.ok(merged.accepted);
  o.state = merged.state;
  assert.equal(o.state.micro.recentFacts.find(x => x.id === fact.id)?.source, "brain");
  hooks.accepted?.(o, before);
  assert.equal(o.state.chronicle, undefined);
  o.state.micro.recentFacts = o.state.micro.recentFacts.filter(x => x.floor > 4);
  assert.equal(readForPlayer(o), undefined);
  assert.equal(calls.length, 1);
});

test("更换接口或账号后要重新选择自动整理，旧账号的在途结果不能写入", async () => {
  for (const key of ["model", "baseUrl", "apiKey", "customHeaders"] as const) {
    const {received, done} = deferred();
    const {o, before, calls} = run(() => received);
    setAutomatic(o, true);
    hooks.accepted?.(o, before);
    assert.equal(calls.length, 1);
    o.apiSettings.brain[key] += "2";
    done(answer(reply));
    await new Promise<void>(resolve => setImmediate(resolve));
    assert.equal(chronicleStatus(o).auto, false, key);
    assert.equal(readForPlayer(o), undefined, key);
    hooks.accepted?.(o, before);
    assert.equal(calls.length, 1);
  }
});

test("未配置、手动预算不足、限流、无效引文及服务故障均不增加重试费用", async () => {
  for (const reason of ["unavailable", "budget", "rate", "fallback", "quote", "offline", "failure"]) {
    const {o, calls} = run(async () => {
      if (reason === "offline") throw new TypeError("offline");
      if (reason === "failure") return new Response("failed", {status: 502});
      const bad = structuredClone(reply);
      bad.threads[0].changes[0].sources[0].quote = "根本没有这句话";
      return answer(bad);
    });
    if (reason === "unavailable") o.apiSettings.brain.apiKey = "";
    if (reason === "budget") o.apiSettings.brainContextTokenBudget = 1;
    if (reason === "rate") o.state.usage.recentCallTimestamps = Array(o.apiSettings.maxCallsPerMinute).fill(Date.now());
    if (reason === "fallback") o.apiSettings.brain.provider = "st_fallback";
    await collectNow(o);
    const cost = ["quote", "offline", "failure"].includes(reason) ? 1 : 0;
    assert.equal(calls.length, cost, reason);
    assert.equal(chronicleStatus(o).calls, cost);
    assert.equal(o.state.chronicle, undefined);
    assert.equal(chronicleStatus(o).busy, false);
  }
});
