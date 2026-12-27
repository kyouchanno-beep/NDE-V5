import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { NdeV5Orchestrator, type RuntimeHost } from "./orchestrator";

function setup(t: TestContext, books: Partial<RuntimeHost> = {}) {
  const ctx = {
    chatId: "read", name1: "我", name2: "掌柜", chatMetadata: {}, extensionSettings: {},
    chat: [{ mes: "灯亮着。" }, { is_user: true, mes: "还有客房吗？" }, { mes: "掌柜抬头看了眼墙上挂着的钥匙。" }],
  };
  let calls = 0;
  const o = new NdeV5Orchestrator({
    topWindow: {} as RuntimeHost["topWindow"], getSTContext: () => ctx, ...books,
    fetchImpl: async () => {
      calls++;
      return Response.json({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify({
        fact_line: "掌柜看了眼钥匙。", fact_epistemic: "fact", fact_certainty: "confirmed",
        next_stage_mode: "live_scene", intensity: "calm", d0_pick_ids: [],
      }) } }] });
    },
  });
  t.after(() => o.destroy());
  o.loadStateFromChat();
  o.state.enabled = true;
  o.state.macro.initialized = true;
  o.apiSettings.brainTriggerMode = "manual";
  Object.assign(o.apiSettings.sync, { provider: "openai", model: "sync", apiKey: "offline",
    baseUrl: "https://example.invalid/v1", proxyMode: "direct", antiRefusalMode: "off" });
  return { o, ctx, calls: () => calls };
}

test("场记读取异常和连续重试都给出结果，不泄露正文或假记账，恢复后只发一次", async t => {
  const { o, calls } = setup(t);
  const original = o.loadWorldbookEntries;
  const baseline = o.state.micro.lastSyncedFloor;
  o.loadWorldbookEntries = async () => { throw new TypeError("私密内容"); };
  for (const manual of [true, true, false]) {
    assert.equal(await o.runMicroSync(manual), false);
    assert.equal(o.busyKind, "");
    assert.match(o.statusBanner, /读取世界书失败.*未请求模型/);
    assert.doesNotMatch(o.statusBanner, /私密内容|正在/);
    assert.equal(o.state.micro.lastSyncedFloor, baseline);
    assert.equal(calls(), 0);
  }
  o.loadWorldbookEntries = original;
  assert.ok(await o.runMicroSync(true), o.statusBanner);
  assert.equal(calls(), 1);
  assert.equal(o.state.micro.lastSyncedFloor, 2);
});

test("末段没有角色回复时手动核销不留正在读取提示", async t => {
  const { o, ctx, calls } = setup(t);
  ctx.chat.forEach(row => { row.is_user = true; });
  assert.equal(await o.runMicroSync(true), false);
  assert.match(o.statusBanner, /没有可结算的角色回复/);
  assert.equal(o.busyKind, "");
  assert.equal(calls(), 0);
});

test("手动场记慢读时能停止，不加载后续世界书，不缓存残缺结果，迟到回包不能抢走停止提示", async t => {
  const books: string[] = [];
  let finish!: () => void;
  const { o, calls } = setup(t, {
    getCharWorldbookNames: () => ({ primary: "甲", additional: ["乙"] }),
    getWorldbook: name => {
      books.push(name);
      if (books.length > 1) return [];
      return new Promise<[]>(resolve => { finish = () => resolve([]); });
    },
  });
  const pending = o.runMicroSync(true);
  await new Promise(resolve => setTimeout(resolve, 1700));
  assert.match(o.statusBanner, /正在读取世界书.*尚未请求模型/);
  assert.equal(o.abortActiveTask(), true);
  finish();
  assert.equal(await pending, false);
  assert.equal(o.busyKind, "");
  assert.match(o.statusBanner, /已手动中止/);
  assert.equal(calls(), 0);
  assert.deepEqual(books, ["甲"]);
  assert.ok(await o.runMicroSync(true), o.statusBanner);
  assert.deepEqual(books, ["甲", "甲", "乙"]);
  assert.equal(calls(), 1);
});
