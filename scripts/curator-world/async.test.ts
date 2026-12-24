import assert from "node:assert/strict";
import { test } from "node:test";
import { callLlmApi } from "../../nde-v5/llm";
import { checkCircuitBreaker, createDefaultApiSettings, createDefaultState, saveFloorCheckpoint } from "../../nde-v5/state";
import type { HarvestedContext } from "../../nde-v5/types";
import { context } from "../agency-playtest/test-support";
import { after, attach, cancel, prepare, stamp, status, toggle, type Engine, type Session } from "./runtime";
import { accept, collect, type Ripple } from "./world";

const engineer = "黎荻";
const fact = "当班播音员黎荻获准临时使用地下电台。";
const proposed: Ripple = {
  actor: engineer,
  basis: "F2-0",
  quote: "黎荻获准",
  kind: "move",
  authority: "npc",
  development: "黎荻已借地下电台转播天气预报",
  effect: "机车队可以提前调整路线",
  access: "值守者听见了预报",
  condition: "发射塔供电正常",
  window: { source: "F2-0", quote: "临时使用" },
};
const response = { changes: [proposed], retire: [] };
const tail = "执行编排。";
const first = context("告辞。", fact, "灯塔在检修。", 2);
const next = () => context("关掉电源。", "地下电台停电，广播没有发出。", first.charCardBio, 4);

// Only transport is faked. Exercise the real request envelope, JSON parser,
// response validation, and production checkpoint function.
function fixture() {
  const chat: ReturnType<Session["host"]["getSTContext"]>["chat"] = [
    { mes: "清晨。" },
    { mes: first.latestUserText, is_user: true },
    { mes: fact, swipe_id: 0 },
  ];
  const state = createDefaultState(first.chatBindingKey);
  state.enabled = true;
  state.macro.initialized = true;
  state.macro.lastBrainFloor = 0;
  state.macro.arcWave.tidalPhase = "peak";
  state.macro.dormantFacts = [{ floor: 0, fact: "清晨。", source: "sync", epistemicType: "fact", certainty: "confirmed" }];
  state.micro.recentFacts = [{
    source: "sync", floor: 2, swipeId: 0, fact, involvedEntities: [engineer],
    epistemicType: "fact", certainty: "confirmed",
  }];
  const apiSettings = createDefaultApiSettings();
  Object.assign(apiSettings.brain, {
    provider: "openai", proxyMode: "direct", antiRefusalMode: "off",
    apiKey: "local-only", baseUrl: "https://offline.invalid/v1", model: "offline",
  });
  const calls: string[] = [];
  let resolve!: (r: Response) => void;
  const hold = new Promise<Response>((release) => { resolve = release; });
  const reply = (raw: unknown = response) => resolve(new Response(JSON.stringify({
    choices: [{ message: { content: JSON.stringify(raw) }, finish_reason: "stop" }],
  })));
  const identity = { isReliable: true, bindingKey: first.chatBindingKey, groupId: "" };
  const o: Session = {
    state,
    apiSettings,
    host: {
      getSTContext: () => ({ chat }),
      fetchImpl: async (_url, init) => {
        calls.push(String(init?.body));
        return hold;
      },
    },
    resolveLiveChatIdentity: () => identity,
    persistState() {},
  };
  const api: Engine = { callLlmApi, checkCircuitBreaker, resolveHostFetch: (f) => f ?? null, saveFloorCheckpoint };
  toggle(o);
  const begin = () => {
    const ticket = prepare(o, first);
    o.state = structuredClone(o.state);
    o.state.macro.lastBrainFloor = 2;
    o.state.macro.arcWave.tidalPhase = "aftermath";
    return after(o, first, ticket, api);
  };
  function advance() {
    const ctx = next();
    chat.push({ mes: ctx.latestUserText, is_user: true }, { mes: ctx.latestAssistantTurn!.proseExcerpt });
    o.state = structuredClone(o.state);
    o.state.micro.lastSyncedFloor = 4;
    o.state.macro.backstageVault = "新的广播站安排";
    return ctx;
  }
  const tick = (ctx: HarvestedContext) => {
    const ticket = prepare(o, ctx);
    const user = [...ctx.recentTurns.map((t) => t.proseExcerpt), tail].join("\n");
    const text = attach(o, ctx, ticket, "system", user, tail);
    return { text, commit: () => after(o, ctx, ticket, api) };
  };
  return { o, api, chat, identity, calls, reply, begin, advance, tick };
}

test("迟到的行动只供复核，不能覆盖之后停播的事实。失败或预算不足未消费，通过一次才结束", async () => {
  const { o, calls, reply, begin, advance, tick } = fixture();
  const request = begin();
  assert.equal(calls.length, 1);
  const ctx = advance();
  const { macro, micro } = structuredClone(o.state);
  reply();
  await request;
  assert.deepEqual(o.state.macro, macro);
  assert.deepEqual(o.state.micro, micro);
  assert.ok(!JSON.stringify(o.state).includes(proposed.development));
  assert.match(status(o).label, /待下次编排复核.*已尝试 1 次/);
  const small = tick({ ...ctx, budgets: { ...ctx.budgets!, totalChars: 3 } });
  assert.ok(!small.text.includes(proposed.development));
  await small.commit();
  const failed = tick(ctx); // Prompt built, no accepted Brain commit.
  assert.match(failed.text, /停电.*\n【迟到的世界推演.*F2/);
  assert.ok(failed.text.includes(proposed.development));
  assert.ok(!failed.text.includes('"move"') && !failed.text.includes('"authority"'));
  assert.ok(failed.text.endsWith(tail));
  const ok = tick(ctx);
  assert.equal(ok.text, failed.text);
  await ok.commit();
  assert.ok(!tick(ctx).text.includes(proposed.development));
  assert.equal(calls.length, 1);
  assert.equal(o.state.macro.curatorWorld, undefined);
});

test("推演返回时新用户楼还在等待正文，下一次完整编排可复核", async () => {
  const { chat, reply, begin, tick } = fixture();
  const request = begin();
  const ctx = next();
  chat.push({ mes: ctx.latestUserText, is_user: true });
  reply();
  await request;
  chat.push({ mes: ctx.latestAssistantTurn!.proseExcerpt });
  assert.ok(tick(ctx).text.includes(proposed.development));
});

test("新 Brain 已经发出时才迟到，不让正在合并的请求误消费，也不并发多付一次", async () => {
  for (const arrivesDuring of [true, false]) {
    const { o, calls, reply, begin, advance, tick } = fixture();
    const request = begin();
    const ctx = advance();
    o.state.micro.pendingTopologyChange = true;
    const earlier = tick(ctx);
    if (!arrivesDuring) await earlier.commit();
    reply();
    await request;
    if (arrivesDuring) await earlier.commit();
    assert.ok(!earlier.text.includes(proposed.development));
    assert.ok(tick(ctx).text.includes(proposed.development));
    assert.equal(calls.length, 1);
  }
});

test("迟到的退场意见不能撤销已登记的认知，二者不重复交接", async () => {
  const { o, chat, reply, begin, advance, tick } = fixture();
  const then = context("去港口。", "灯塔值班交接。", first.charCardBio, 0);
  const prior = {
    ...proposed,
    kind: "belief",
    authority: "open",
    basis: "card",
    quote: "灯塔",
    development: "电台值守人员以为灯塔将关闭",
  };
  const old = accept(collect(then, o.state), { changes: [prior], retire: [] }, stamp(chat, 0))!;
  o.state.macro.curatorWorld = old;
  const request = begin();
  const ctx = advance();
  reply({ changes: [proposed], retire: [old.entries[0].id] });
  await request;
  const review = tick(ctx);
  assert.equal(review.text.split(prior.development).length, 2);
  assert.equal(review.text.split(proposed.development).length, 2);
  assert.equal(o.state.macro.curatorWorld?.entries[0].endedAt, undefined);
  await review.commit();
  const later = tick(ctx);
  assert.ok(later.text.includes(prior.development) && !later.text.includes(proposed.development));
});

test("失效证据、越权结果、缺楼、关开、换档及换版本均不得带来新事实或待核材料", async () => {
  const reasons = [
    "edit", "swipe", "switch", "session", "stop", "off", "invalid", "hidden",
    "trim", "gap", "revoke", "player", "unreliable", "pin", "patch", "mismatch",
  ];
  for (const why of reasons) {
    const { o, chat, identity, begin, reply, advance, tick } = fixture();
    const request = begin();
    const ctx = advance();
    if (why === "switch") identity.bindingKey = "another";
    if (why === "session") o.state.chatSessionId = "new";
    if (why === "unreliable") identity.isReliable = false;
    if (why === "edit") chat[0].mes = "消息已改写";
    if (why === "stop") cancel(o);
    if (why === "pin") o.state.directives.push({ id: "p", text: "暂停", enabled: true, createdAt: 5 });
    reply(why === "invalid" ? { changes: [{ ...proposed, authority: "open" }], retire: [] } : response);
    await request;
    if (why === "swipe") Object.assign(chat[2], { swipe_id: 1, swipes: [fact, fact] });
    if (why === "player") ctx.userName = "其他玩家";
    if (why === "hidden") chat[3].is_hidden = true;
    if (why === "patch") chat[3].mes = "<patch>尚未合并</patch>";
    if (why === "mismatch") ctx.recentTurns[1].swipeId = 1;
    if (why === "trim") ctx.recentTurns[0].wasTruncated = true;
    if (why === "gap") ctx.recentTurns.shift();
    if (why === "off") { toggle(o); toggle(o); }
    if (why === "revoke") cancel(o, true);
    identity.bindingKey = first.chatBindingKey;
    identity.isReliable = true;
    const reviewed = tick(ctx);
    assert.ok(!reviewed.text.includes(proposed.development), why);
    assert.equal(o.state.macro.curatorWorld, undefined, why);
  }
});

test("迟到的未决事项只回到下一期推演，既不传编剧也不能自行作为行动证据", async () => {
  for (const reset of ["none", "prefix", "off"]) {
    const { o, chat, calls, begin, advance, tick, reply } = fixture();
    const personal = {
      ...proposed, kind: "pursuit", authority: "open", development: "黎荻还想为夜班工人开个人广播",
    };
    const running = begin();
    const ctx = advance();
    reply({ retire: [], changes: [personal] });
    await running;
    assert.ok(!JSON.stringify(o.state).includes(personal.development));
    assert.ok(!tick(ctx).text.includes(personal.development));
    assert.equal(o.state.macro.curatorWorld, undefined);
    if (reset === "off") { toggle(o); toggle(o); }
    if (reset === "prefix") chat[0].mes = "更早的事已改";
    o.state.micro.recentFacts.push({
      floor: 4, source: "sync", certainty: "confirmed", epistemicType: "fact",
      fact: ctx.latestAssistantTurn!.proseExcerpt, involvedEntities: ["工人"],
    });
    o.state.macro.arcWave.tidalPhase = "peak";
    const close = tick(ctx);
    o.state = structuredClone(o.state);
    o.state.macro.lastBrainFloor = 4;
    o.state.macro.arcWave.tidalPhase = "aftermath";
    await close.commit();
    assert.equal(calls.length, 2);
    const input = JSON.parse(JSON.parse(calls[1]).messages.find((m: any) => m.role === "user").content);
    assert.equal(JSON.stringify(input).includes(personal.development), reset === "none");
    assert.ok(!JSON.stringify(input.证据表).includes(personal.development));
    assert.ok(!close.text.includes(personal.development));
  }
});
