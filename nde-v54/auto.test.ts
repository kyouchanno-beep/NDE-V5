import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { NdeV5Orchestrator, type RuntimeHost } from "./orchestrator";

function fixture() {
  const text = "他把借出的书带回了店里。";
  const ref = { index: 2, id: 10 };
  const draft = { ...ref, swipeId: 0, draft: { mes: text } };
  const row = { mes: text, swipe_id: 0, extra: { auto_rewrite_inplace: draft },
    swipe_info: [{ extra: { auto_rewrite_inplace: ref } }] };
  const data = { chatId: "book", name1: "客人", name2: "店主",
    chat: [{ mes: "欢迎。" }, { mes: "借的书呢？", is_user: true }, row],
    chatMetadata: {}, extensionSettings: {}, chatCompletionSettings: {} };
  const o = new NdeV5Orchestrator({ topWindow: {}, getSTContext: () => data,
    fetchImpl: assert.fail } as unknown as RuntimeHost);
  return { o, data, row, ref, draft, busy: () => (o as any).isHostGenerationBusy() };
}

test("自动重写已有当前末楼原稿事务时，让宿主先完成换页", t => {
  const {o, row, ref, draft, data, busy} = fixture();
  t.after(() => o.destroy());
  assert.equal(busy(), true);
  ref.id++;
  assert.equal(busy(), false, "别次重写的旧标记");
  ref.id--;
  row.swipe_id++;
  assert.equal(busy(), false, "改稿没有这个事务");
  row.swipe_id--;
  data.chat.unshift({ mes: "起初。" });
  assert.equal(busy(), false, "已经换层");
  data.chat.shift();
  draft.draft.mes += "原稿已改";
  assert.equal(busy(), false);
});

test("重写取消或未发生时，旧标记不堵住普通结算", t => {
  const {o,row,busy} = fixture();
  t.after(() => o.destroy());
  Reflect.deleteProperty(row.extra, "auto_rewrite_inplace");
  assert.equal(busy(), false);
});

function timeline(t: TestContext, init = false) {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 10_000 });
  const runtime = Symbol.for("st.auto-rewrite.standalone");
  const top = { [runtime]: { disable() {} } };
  const settings = { rewrite_writer: { auto: true }, disabledExtensions: [] as string[] };
  const row = { mes: "本次收到的原稿。", swipe_id: 0, extra: {} };
  const player = { mes: "我来取书。", is_user: true, extra: {} };
  const ctx = { chatId: "store", name1: "客人", name2: "店主", characterId: 0,
    characters: [{ description: "书店掌柜" }], chatMetadata: {}, extensionSettings: settings,
    chat: [{ mes: "欢迎。" }, player, row] };
  const events = new Map<string, (...args: unknown[]) => unknown>();
  const o = new NdeV5Orchestrator({
    topWindow: top as unknown as RuntimeHost["topWindow"], getSTContext: () => ctx,
    eventOn: (name, fn) => { events.set(name, fn); }, fetchImpl: assert.fail,
  });
  t.after(() => o.destroy());
  o.loadStateFromChat();
  o.bindTavernEvents();
  o.state.enabled = true;
  o.state.macro.initialized = !init;
  o.apiSettings.brainTriggerMode = "auto";
  o.apiSettings.brain.provider = o.apiSettings.sync.provider = "openai";
  const calls: string[] = [];
  o.runBrain = async kind => { calls.push(kind); return true; };
  o.runMicroSync = async () => { calls.push("sync"); return true; };
  const fire = (name: string, ...args: unknown[]) => events.get(name)!(...args);
  return { o, fire, calls, row, player, settings, uninstall: () => Reflect.deleteProperty(top, runtime) };
}

for (const init of [true, false]) {
  const kind = init ? "brain_init" : "sync";
  test(`${kind} 给原稿留到生成结束后两秒，无接管则只运行一次`, async t => {
    const { fire, calls } = timeline(t, init);
    await fire("message_received", 2, "normal");
    t.mock.timers.tick(700);
    fire("generation_ended", 3);
    t.mock.timers.tick(1999);
    assert.deepEqual(calls, []);
    t.mock.timers.tick(1);
    t.mock.timers.tick(5000);
    assert.deepEqual(calls, [kind]);
  });

  test(`${kind} 翻页取消原稿，重写回复保持原延迟，保存时重复通知不再触发`, async t => {
    const { fire, calls, row } = timeline(t, init);
    await fire("message_received", 2, "normal");
    fire("generation_ended", 3);
    t.mock.timers.tick(1500);
    assert.deepEqual(calls, []);
    row.swipe_id = 1;
    row.extra = { auto_rewrite_inplace: { index: 2, swipeId: 0, id: "test" } };
    fire("message_swiped", 2);
    t.mock.timers.tick(10_000);
    assert.deepEqual(calls, []);
    row.mes = "改稿到了。";
    await fire("message_received", 2, "swipe");
    fire("generation_ended", 3);
    row.extra = { auto_rewrite_revision: {} };
    fire("message_swiped", 2);
    t.mock.timers.tick(init ? 750 : 450);
    assert.deepEqual(calls, [kind]);
    t.mock.timers.tick(4000);
    assert.deepEqual(calls, [kind]);
  });
}

test("未安装、关闭自动、停用扩展、续写和临时反馈的回文沿用原场记延迟", async t => {
  const { fire, calls, settings, player, uninstall } = timeline(t);
  async function originalTiming(type = "normal") {
    const before = calls.length;
    await fire("message_received", 2, type);
    fire("generation_ended", 3);
    t.mock.timers.tick(449);
    assert.equal(calls.length, before);
    t.mock.timers.tick(1);
    assert.equal(calls.length, before + 1);
  }
  await originalTiming("continue");
  player.extra = { auto_rewrite_temporary: { id: "test" } };
  await originalTiming();
  player.extra = {};
  settings.rewrite_writer.auto = false;
  await originalTiming();
  settings.rewrite_writer.auto = true;
  settings.disabledExtensions.push("third-party/SillyTavern-Auto-Rewrite");
  await originalTiming();
  settings.disabledExtensions.length = 0;
  uninstall();
  await originalTiming();
});

test("没有生成结束通知也会放行，手动中止清掉后续等待", async t => {
  const { o, fire, calls } = timeline(t);
  await fire("message_received", 2, "regenerate");
  t.mock.timers.tick(1999);
  assert.deepEqual(calls, []);
  t.mock.timers.tick(1);
  assert.deepEqual(calls, ["sync"]);
  await fire("message_received", 2, "swipe");
  t.mock.timers.tick(800);
  o.abortTasks();
  fire("generation_ended", 3);
  t.mock.timers.tick(5000);
  assert.deepEqual(calls, ["sync"]);
});
