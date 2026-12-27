import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { setImmediate } from "node:timers/promises";
import { NdeV5Orchestrator, type RuntimeHost } from "./orchestrator";

const first = "码头上的工人给乘客发放票据，又挨个收回签名回执。".repeat(10);
const game = (s: string) => "<game>" + s + "</game>";
const shell = "<think>仅有草稿</think>";
const summary = "<summary>引文留在摘要。</summary>";

async function settled(t: TestContext, fact: string, opts: { raw?: string; reload?: boolean; fail?: boolean } = {}) {
  const row = { mes: opts.raw ?? game(first), swipe_id: 0 };
  const chat = [{ mes: "码头迎来了新船。" }, { mes: "我去看看。", is_user: true }, row];
  const data = { chatId: "port", name1: "旅人", name2: "旁白", chat, chatMetadata: {},
    extensionSettings: {}, chatCompletionSettings: {} };
  const events = new Map<string, (...args: unknown[]) => unknown>();
  const calls: string[] = [];
  const o = new NdeV5Orchestrator({
    topWindow: {} as RuntimeHost["topWindow"],
    getSTContext: () => data,
    eventOn: (name, fn) => { events.set(name, fn); },
    eventOff: name => { events.delete(name); },
    messageUpdatedDebounceMs: 20,
    fetchImpl: async (_, init) => {
      const body = JSON.parse(String(init?.body));
      calls.push(JSON.stringify(body.messages));
      const result = opts.fail && calls.length === 1 ? {} : {
        fact_line: fact, fact_epistemic: "fact", fact_certainty: "confirmed", player_stance: "observing",
        intensity: "calm", scene_shifted: false, next_stage_mode: "live_scene", d0_pick_ids: [],
      };
      return Response.json({ choices: [{ message: { content: JSON.stringify(result) }, finish_reason: "stop" }] });
    },
  });
  t.after(() => o.destroy());
  o.loadStateFromChat();
  o.bindTavernEvents();
  o.state.enabled = true;
  o.state.macro.initialized = true;
  o.apiSettings.brainTriggerMode = "manual";
  Object.assign(o.apiSettings.sync, { baseUrl: "https://example.invalid/v1", model: "sync", apiKey: "offline",
    provider: "openai", proxyMode: "direct", antiRefusalMode: "off" });
  assert.equal(await o.runMicroSync(false), !opts.fail, o.statusBanner);
  assert.equal(calls.length, 1);
  const snapshot = JSON.stringify(data.chatMetadata);
  if (opts.reload) {
    o.loadStateFromChat();
    assert.equal(JSON.stringify(data.chatMetadata), snapshot);
  }
  return { o, row, calls, fire: (name: string, ...args: unknown[]) => events.get(name)!(...args) };
}

// Exercise the real event handlers, including the debounce and the host-idle
// scheduler, without using elapsed wall-clock time to infer completion.
async function drain(t: TestContext) {
  for (const ms of [20, 200, 450, 900]) {
    t.mock.timers.tick(ms);
    await setImmediate();
  }
}

test("重载后只更新元数据、短改动或重复通知，事实措辞都不会触发额外核销", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  for (const fact of ["船工截断旧缆绳。", "船工剪断旧缆绳。"]) {
    const { calls, row, fire } = await settled(t, fact, { reload: true });
    fire("message_updated", 2);
    await drain(t);
    row.mes += summary + "<think>不可见部分</think>";
    fire("message_updated", 2);
    await drain(t);
    row.mes = game(first + "一".repeat(75));
    fire("message_updated", 2);
    await drain(t);
    assert.equal(calls.length, 1);
  }
});

test("原地大幅续写、超出摘录上限的续写、外壳恢复与失败后真实增长都只再核一次", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const second = "来领最后一张收据的是一位白发老人。";
  for (const { raw, next, reload, fail } of [
    { raw: game(first), next: game(first + second.repeat(12)), reload: true, fail: false },
    { raw: game(first.repeat(120)), next: game(first.repeat(120) + second.repeat(12)), reload: true, fail: false },
    { raw: shell, next: game(second), reload: true, fail: false },
    { raw: shell, next: game(second), reload: false, fail: false },
    { raw: game(first), next: game(first + second.repeat(5)), reload: false, fail: true },
  ]) {
    const { o, row, calls, fire } = await settled(t, "码头的工人正在收票。", { raw, reload, fail });
    const turns = o.state.micro.turnsSinceBrain;
    row.mes = next;
    fire("message_updated", 2);
    fire("message_updated", 2);
    await drain(t);
    assert.equal(calls.length, 2, o.statusBanner);
    assert.ok(calls[1].includes(second));
    assert.equal(o.state.micro.lastSyncedFloor, 2);
    assert.equal(o.state.micro.turnsSinceBrain, turns);
    fire("message_updated", 2);
    await drain(t);
    assert.equal(calls.length, 2);
  }
});

test("同楼 Continue 完成事件能核销三字续段，两段正文同时保留，摘要、隐藏区与用户楼都不变", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  for (const reload of [false, true]) {
    const { o, row, calls, fire } = await settled(t, "乘客依次核对票据。", { reload });
    const turns = o.state.micro.turnsSinceBrain;
    fire("generation_started", "continue", {}, false);
    row.mes += summary + "<think>不公开的草稿</think>" + game("她说不。");
    const original = row.mes;
    await fire("message_received", 2, "continue");
    fire("generation_ended", 2);
    fire("message_updated", 2);
    await drain(t);
    assert.equal(calls.length, 2);
    assert.ok(calls[1].includes(first.trim()) && calls[1].includes("她说不。"));
    assert.ok(!calls[1].includes("不公开的草稿"));
    assert.equal(o.state.micro.turnsSinceBrain, turns);
    assert.equal(o.state.micro.lastSyncedFloor, 2);
    assert.equal(row.mes, original);
  }
});
