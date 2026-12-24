import assert from "node:assert/strict";
import { test } from "node:test";
import { callLlmApi } from "../../nde-v5/llm";
import {
  buildSlimBackupState, checkCircuitBreaker, createDefaultApiSettings, createDefaultState,
  reconcileLoadedChatState, rollbackToFloor, saveFloorCheckpoint,
} from "../../nde-v5/state";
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
    id: "permit", source: "sync", floor: 2, swipeId: 0, fact, involvedEntities: [engineer],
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
        return (await hold).clone();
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
  const { macro, micro, checkpoints } = structuredClone(o.state);
  reply();
  await request;
  const { curatorReview, ...live } = o.state.macro;
  assert.deepEqual(live, macro);
  assert.deepEqual(o.state.micro, micro);
  assert.deepEqual(o.state.checkpoints, checkpoints);
  assert.equal(curatorReview?.entries[0].development, proposed.development);
  assert.equal(curatorReview?.entries[0].origin?.factId, "permit");
  assert.equal(curatorReview?.entries[0].windowOrigin?.floor, 2);
  assert.ok(!("authority" in curatorReview!.entries[0]));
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
  assert.deepEqual(o.state.macro.curatorReview?.retire, [old.entries[0].id]);
  await review.commit();
  const later = tick(ctx);
  assert.ok(later.text.includes(prior.development) && !later.text.includes(proposed.development));
  assert.ok(later.text.includes("该项可能已经失效"));
  assert.equal(o.state.macro.curatorWorld?.entries[0].endedAt, undefined);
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
    assert.equal(o.state.macro.curatorReview?.entries[0].development, personal.development);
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

test("自然续玩后重开存档，未同意时不发送，重启后只送一次。回到此前楼层不能看到未来材料", async () => {
  const { o, chat, calls, reply, begin, advance, tick } = fixture();
  o.state = saveFloorCheckpoint(o.state, 0, 0);
  let saved = structuredClone(o.state);
  o.persistState = () => { saved = JSON.parse(JSON.stringify(o.state)); };
  const request = begin();
  const ctx = advance();
  const cp = structuredClone(o.state.checkpoints);
  reply();
  await request;
  assert.deepEqual(saved.checkpoints, cp);
  assert.equal(saved.macro.curatorReview?.entries[0].development, proposed.development);

  // Exercise the production load/reconcile path, including the slim mirror.
  for (const snapshot of [saved, buildSlimBackupState(saved)]) {
    cancel(o, true);
    o.state = reconcileLoadedChatState(snapshot, ctx.chatBindingKey, ctx.lastFloor).state;
    const disabled = tick(ctx);
    assert.ok(!disabled.text.includes(proposed.development));
    await disabled.commit();
    assert.equal(status(o).enabled, false);
    toggle(o);
    assert.ok(tick(ctx).text.includes(proposed.development));
  }
  o.state = reconcileLoadedChatState(saved, ctx.chatBindingKey, ctx.lastFloor).state;
  const second = tick(ctx);
  o.state = saveFloorCheckpoint(o.state, ctx.lastFloor, 0);
  await second.commit();
  assert.equal(saved.macro.curatorReview?.deliveredAt, ctx.lastFloor);
  cancel(o, true);
  o.state = reconcileLoadedChatState(saved, ctx.chatBindingKey, ctx.lastFloor).state;
  toggle(o);
  assert.ok(!tick(ctx).text.includes(proposed.development));
  o.state = rollbackToFloor(saved, ctx.lastFloor).state;
  assert.ok(!tick(ctx).text.includes(proposed.development));
  o.state = rollbackToFloor(saved, 0).state;
  assert.equal(o.state.macro.curatorReview, undefined);
  assert.equal(chat.length, 5);
  assert.equal(calls.length, 1);
});

test("换分支、改旧楼、事实更正、旧快照或损坏的待核记录不会跨档交接。主动关闭也清理快照副本", async () => {
  const { o, chat, identity, begin, reply, advance, tick } = fixture();
  const request = begin();
  const ctx = advance();
  reply();
  await request;
  const provisional = structuredClone(o.state);
  for (const why of ["branch", "edit", "swipe", "correction", "binding", "forged", "future", "player"]) {
    cancel(o, true);
    o.state = structuredClone(provisional);
    const r = o.state.macro.curatorReview!;
    const key = why === "branch" ? "other::branch" : ctx.chatBindingKey;
    if (why === "branch") o.state = reconcileLoadedChatState(provisional, key, ctx.lastFloor).state;
    if (why === "edit") chat[0].mes = "另一条时间线。";
    if (why === "swipe") Object.assign(chat[2], { swipe_id: 1, swipes: [fact, fact] });
    if (why === "correction") o.state.micro.recentFacts[0].supersededById = "new-fact";
    if (why === "binding") r.session = "other-session";
    if (why === "forged") Object.assign(r.entries[0], { authority: "npc" });
    if (why === "future") r.floor = 8;
    if (why === "player") r.player = "另一名玩家";
    identity.bindingKey = key;
    toggle(o);
    assert.ok(!tick({ ...ctx, chatBindingKey: key }).text.includes(proposed.development), why);
    chat[0].mes = "清晨。";
    chat[2] = { mes: fact, swipe_id: 0 };
  }
  o.state = saveFloorCheckpoint(provisional, ctx.lastFloor, 0);
  toggle(o);
  assert.equal(status(o).enabled, false);
  assert.ok(!JSON.stringify(o.state).includes(proposed.development));
  toggle(o);
  assert.ok(!tick(ctx).text.includes(proposed.development));
});

test("有待核材料也不封锁下期推演。迟到的行动、想法和退场意见给下期独立复查", async () => {
  for (const complete of [false, true]) {
    const { o, chat, begin, reply, advance, tick } = fixture();
    const oldCtx = context("先回去。", "仍在检修。", first.charCardBio, 0);
    const old = accept(collect(oldCtx, o.state), {
      changes: [{ ...proposed, kind: "belief", authority: "open", basis: "card", quote: "灯塔", development: "值守者相信设备可靠" }],
      retire: [],
    }, stamp(chat, 0))!;
    o.state.macro.curatorWorld = old;
    const request = begin();
    const ctx = advance();
    const aim = "仍想和机车队建立联络";
    reply({ changes: [proposed, { ...proposed, kind: "pursuit", authority: "open", development: aim }], retire: ["W0-0"] });
    await request;

    cancel(o, true);
    o.state = reconcileLoadedChatState(o.state, ctx.chatBindingKey, ctx.lastFloor).state;
    toggle(o);
    o.state.macro.arcWave.tidalPhase = "peak";
    o.state.micro.recentFacts.push({
      source: "sync", floor: 4, fact: ctx.latestAssistantTurn!.proseExcerpt, epistemicType: "fact", certainty: "confirmed",
    });
    if (!complete) ctx.recentTurns[0].wasTruncated = true;
    const t = tick(ctx);
    assert.equal(t.text.includes(proposed.development), complete);
    assert.ok(!t.text.includes(aim));
    o.state = structuredClone(o.state);
    o.state.macro.lastBrainFloor = 4;
    o.state.macro.arcWave.tidalPhase = "aftermath";
    let prompt: any;
    o.host.fetchImpl = async (_url, init) => {
      prompt = JSON.parse(JSON.parse(String(init?.body)).messages.find((m: any) => m.role === "user").content);
      return new Response(JSON.stringify({
        choices: [{ message: { content: '{"changes":[],"retire":[]}' }, finish_reason: "stop" }],
      }));
    };
    await t.commit();
    const check = prompt.迟到线索未经核实;
    assert.ok(JSON.stringify(check).includes(aim));
    assert.ok(JSON.stringify(check).includes(proposed.development));
    assert.ok(JSON.stringify(check).includes("W0-0"));
    assert.ok(!JSON.stringify(prompt.证据表).includes(proposed.development));
    assert.equal(prompt.证据表["W2-0-origin"].current, false);
    assert.equal(o.state.macro.curatorReview, undefined);
    assert.deepEqual(o.state.macro.curatorWorld?.entries, JSON.parse(JSON.stringify(old.entries)));
  }
});

test("待核因果链不升格为事实，上游被更正后其下游机会也不会单独交付", async () => {
  const { o, begin, reply, advance, tick } = fixture();
  const request = begin();
  const ctx = advance();
  const opportunity = {
    ...proposed, actor: "机车队", kind: "opening", authority: "open", basis: "card", quote: "灯塔",
    development: "队长可能凭预报调整夜里行驶路线", via: [1],
  };
  reply({ changes: [proposed, opportunity], retire: [] });
  await request;
  const preview = tick(ctx);
  assert.match(preview.text, /"假设号":"W2-0"/);
  assert.match(preview.text, /"承接假设不代表知情":\["W2-0"\]/);
  assert.ok(preview.text.includes(opportunity.development));
  assert.ok(!preview.text.includes("幕后已采取的行动"));
  o.state.micro.recentFacts[0].supersededById = "new-fact";
  assert.ok(!tick(ctx).text.includes(opportunity.development));
});

test("新一期请求在途时，前期待核仍可收到交付回执。后续请求失败也不重复发送前期", async () => {
  const { o, chat, api, begin, advance, reply, tick } = fixture();
  const request = begin();
  const ctx = advance();
  reply();
  await request;

  o.state.micro.recentFacts.push({
    source: "sync", floor: 4, fact: ctx.latestAssistantTurn!.proseExcerpt, epistemicType: "fact", certainty: "confirmed",
  });
  o.state.macro.arcWave.tidalPhase = "peak";
  const ticket = prepare(o, ctx);
  o.state = structuredClone(o.state);
  o.state.macro.lastBrainFloor = 4;
  o.state.macro.arcWave.tidalPhase = "aftermath";
  let release!: () => void;
  const hold = new Promise<void>(resolve => { release = resolve; });
  o.host.fetchImpl = async () => {
    await hold;
    return new Response("unavailable", { status: 503 });
  };
  const outstanding = after(o, ctx, ticket, api);
  const last = context("先离开。", "天完全黑了。", first.charCardBio, 6);
  chat.push({ mes: last.latestUserText, is_user: true }, { mes: last.latestAssistantTurn!.proseExcerpt });
  last.recentTurns = [...ctx.recentTurns, ...last.recentTurns];
  const sent = tick(last);
  assert.ok(sent.text.includes(proposed.development));
  await sent.commit();
  assert.equal(o.state.macro.curatorReview?.deliveredAt, 6);
  release();
  await outstanding;
  assert.ok(!tick(last).text.includes(proposed.development));
  assert.equal(o.state.macro.curatorReview?.floor, 2);
  assert.equal(o.state.macro.curatorWorld, undefined);
});

test("慢接口仍能交付，按正常节奏游玩无需守着推演。没有独立倒计时或重复请求", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { o, calls, api, begin, advance, tick, reply } = fixture();
  let signal: AbortSignal | undefined;
  const request = api.callLlmApi;
  api.callLlmApi = p => {
    assert.equal(p.timeoutMs, undefined);
    return request(p);
  };
  const send = o.host.fetchImpl!;
  o.host.fetchImpl = async (url, init) => {
    signal = init!.signal!;
    return send(url, init);
  };
  const background = begin();
  const later = advance();
  t.mock.timers.tick(600_000);
  assert.equal(signal?.aborted, false);
  assert.equal(calls.length, 1);
  reply();
  await background;
  assert.equal(o.state.macro.curatorWorld, undefined);
  assert.equal(o.state.macro.curatorReview?.floor, 2);
  const next = tick(later);
  assert.ok(next.text.includes(proposed.development));
  await next.commit();
  assert.equal(o.state.macro.curatorReview?.deliveredAt, 4);
  assert.ok(!tick(later).text.includes(proposed.development));
  assert.equal(calls.length, 1);
});

test("单独停止后台请求能解开占用，保留同意。旧按钮和无视取消的旧返回都不影响下一期", async () => {
  const { o, begin, advance, tick, reply, calls } = fixture();
  const old = begin();
  const stop = status(o).stop!;
  stop();
  assert.equal(status(o).enabled, true);
  assert.equal(status(o).stop, undefined);
  const ctx = advance();
  o.state.micro.recentFacts.push({
    source: "sync", floor: 4, fact: ctx.latestAssistantTurn!.proseExcerpt,
    epistemicType: "fact", certainty: "confirmed",
  });
  o.state.macro.arcWave.tidalPhase = "peak";
  const later = tick(ctx);
  o.state = structuredClone(o.state);
  o.state.macro.lastBrainFloor = 4;
  o.state.macro.arcWave.tidalPhase = "aftermath";
  const current = later.commit();
  assert.equal(calls.length, 2);
  stop();
  assert.ok(status(o).stop);
  reply({ retire: [], changes: [] });
  await Promise.all([current, old]);
  assert.equal(o.state.macro.curatorWorld?.floor, 4);
  assert.equal(o.state.macro.curatorReview, undefined);
  assert.equal(status(o).stop, undefined);
});

test("接口失败、截断、格式错误、条目核验分别显示，不显示原始返回或重试", async () => {
  const cases = [
    [{ ok: false, errorKind: "timeout" }, "超时"],
    [{ ok: false, errorKind: "network_error" }, "网络连接"],
    [{ ok: false, errorKind: "parse_failed" }, "格式"],
    [{ ok: true, finishReason: "length", parsedJson: response }, "截断"],
    [{ ok: true, parsedJson: { ...response, changes: [{ ...proposed, quote: "捏造的依据" }] } }, "核验"],
  ] as const;
  for (const [res, reason] of cases) {
    const { o, api, begin } = fixture();
    let calls = 0;
    api.callLlmApi = async () => {
      calls++;
      return { durationMs: 0, rawText: "", thinking: "", cleanText: "", parsedJson: null,
        estPromptTokens: 0, estCompletionTokens: 0, error: "private provider detail", ...res };
    };
    await begin();
    assert.equal(calls, 1);
    assert.ok(status(o).label.includes(reason));
    assert.ok(!status(o).label.includes("private"));
    assert.equal(o.state.macro.curatorWorld, undefined);
    assert.equal(o.state.macro.curatorReview, undefined);
  }
});
