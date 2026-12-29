import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { setImmediate } from "node:timers/promises";
import { computeBranchSig, computeClockTickKey } from "./ledger";
import { extractGameProse, normalizeProseForTimelineGuard } from "./harvester";
import { LAST_ACTIVE_CHAT_SLIM_KEY, METADATA_STATE_KEY, NdeV5Orchestrator, type RuntimeHost } from "./orchestrator";
import { saveFloorCheckpoint } from "./state";
import type { NdeV5State } from "./types";

const labels = ["取到蓝票。", "绿票改签。", "红票待定。"];
const game = (s: string) => "<game>" + s + "</game>";
const common = "柜台的钟敲了一下，店主抬头看了看我手里的票。".repeat(9);

async function desk(t: TestContext, count: number, same = false) {
  const row = { mes: "", swipe_id: 0, swipes: [] as string[] };
  const data = { accountStorage: {getItem: () => "test", setItem() {}}, chatId: "desk", name1: "旅客", name2: "店主", chatMetadata: {} as Record<string, NdeV5State>,
    chat: [{ mes: "开门了。" }, { mes: "来取票。", is_user: true }, row] };
  const local = new Map<string, string>();
  const events = new Map<string, (...args: unknown[]) => unknown>();
  const fire = (name: string, ...args: unknown[]) => events.get(name)?.(...args);
  const calls: string[] = [];
  let fact = "", hold: Promise<void> | undefined;
  const open = () => {
    const o = new NdeV5Orchestrator({
      topWindow: { localStorage: { getItem: (k: string) => local.get(k), setItem: (k: string, v: string) => local.set(k, v),
        removeItem: (k: string) => local.delete(k) } } as unknown as RuntimeHost["topWindow"],
      getSTContext: () => data, eventOn: (key, fn) => events.set(key, fn), eventOff: key => events.delete(key),
      messageUpdatedDebounceMs: 20,
      fetchImpl: async (_, init) => {
        calls.push(String(init?.body));
        const result = { fact_line: fact, fact_epistemic: "fact", fact_certainty: "confirmed", player_stance: "observing",
          clock_ticks: [{ id: "boat", delta: 1 }], intensity: "calm", scene_shifted: false, next_stage_mode: "live_scene" };
        if (hold) await hold;
        return Response.json({ choices: [{ message: { content: JSON.stringify(result) }, finish_reason: "stop" }] });
      },
    });
    o.loadStateFromChat();
    o.bindTavernEvents();
    o.apiSettings.brainTriggerMode = "manual";
    Object.assign(o.apiSettings.sync, { baseUrl: "https://example.invalid/v1", model: "sync", apiKey: "offline",
      provider: "openai", proxyMode: "direct", antiRefusalMode: "off" });
    return o;
  };
  let o = open();
  t.after(() => o.destroy());
  o.state.enabled = true;
  Object.assign(o.state.macro, { initialized: true, initializedAtFloor: 0, lastBrainFloor: 0 });
  o.state.macro.clocks.push({ id: "boat", title: "开船", status: "ticking", progress: 0, maxSteps: 5,
    onstage_sign: "", trigger_hint: "", secret_consequence: "" });
  o.state = saveFloorCheckpoint(o.state, 0, 0);
  function select(i: number) {
    row.swipe_id = i;
    row.mes = row.swipes[i];
    fire("message_swiped", 2);
  }
  for (let i = 0; i < count; i++) {
    fact = labels[i];
    row.swipes.push(game(common + (same ? "请收好。" : fact)));
    select(i);
    assert.ok(await o.runMicroSync(false), o.statusBanner);
    assert.equal(o.state.micro.recentFacts.at(-1)?.fact, fact);
  }
  // ST 1.20.1 deleteSwipe: splice and publish the post-delete index BEFORE
  // updating mes. Deleting a hidden candidate does not emit MESSAGE_SWIPED.
  function remove(swipeId: number, delayed = false) {
    const current = row.swipe_id;
    row.swipes.splice(swipeId, 1);
    const newSwipeId = row.swipe_id = current > swipeId ? current - 1 : Math.min(current, row.swipes.length - 1);
    fire("message_swipe_deleted", { messageId: 2, swipeId, newSwipeId });
    const finish = () => {
      if (current !== swipeId) return;
      row.mes = row.swipes[newSwipeId];
      fire("message_updated", 2);
      fire("message_swiped", 2);
    };
    if (!delayed) finish();
    return finish;
  }
  function check(expected: string[]) {
    const sid = row.swipe_id;
    const slim: NdeV5State = JSON.parse(local.get("nde.v54.cache.test." + LAST_ACTIVE_CHAT_SLIM_KEY)!);
    for (const state of [o.state, data.chatMetadata[METADATA_STATE_KEY], slim]) {
      assert.equal(state.micro.recentFacts.at(-1)?.fact, expected[sid]);
      const points = state.checkpoints.filter(cp => cp.floor === 2).sort((a, b) => a.swipeId - b.swipeId);
      if (state !== slim) assert.deepEqual(points.map(cp => cp.swipeId), expected.map((_, i) => i));
      for (const { micro, macro, swipeId } of [...points, { ...state, swipeId: sid }]) {
        const sig = computeBranchSig({ chatBindingKey: state.chatBindingKey, floor: 2, swipeId,
          proseAnchor: normalizeProseForTimelineGuard(extractGameProse(row.swipes[swipeId])) });
        const f = micro.recentFacts.at(-1)!;
        assert.deepEqual([f.fact, f.floor, f.swipeId, f.branchSig], [expected[swipeId], 2, swipeId, sig]);
        assert.deepEqual([micro.activeSwipeFloor, micro.activeSwipeId, micro.lastBranchSig], [2, swipeId, sig]);
        assert.deepEqual(micro.clockTickedKeys, { [computeClockTickKey(state.chatBindingKey, 2, swipeId)]: ["boat"] });
        assert.deepEqual([macro.clocks[0].lastTickedSwipeId, macro.clocks[0].progress], [swipeId, 1]);
      }
    }
  }
  return { row, calls, select, remove, check, fire, data, local,
    get o() { return o; },
    reopen() { o.destroy(); data.chatMetadata = structuredClone(data.chatMetadata); o = open(); },
    async start(next: string, delay?: Promise<void>) { fact = next; hold = delay; return o.runMicroSync(false); },
  };
}

for (const size of [2, 3]) for (const same of [false, true]) {
  test(`末楼 ${size} 页${same ? "同文" : "异文"}，逐一删当前和其他页，切回和重开均只取幸存页`, async t => {
    for (let current = 0; current < size; current++) for (let deleted = 0; deleted < size; deleted++) {
      const d = await desk(t, size, same);
      d.select(current);
      d.check(labels.slice(0, size));
      d.remove(deleted);
      const keep = labels.slice(0, size);
      keep.splice(deleted, 1);
      d.check(keep);
      d.reopen();
      d.check(keep);
      for (let i = 0; i < keep.length; i++) {
        d.select(i);
        d.check(keep);
      }
      d.reopen();
      d.check(keep);
      assert.equal(d.calls.length, size);
      d.o.destroy();
    }
  });
}

test("删前页后，Continue 保留已结算部分，同楼时钟不跳两次", async t => {
  const d = await desk(t, 3);
  d.row.mes += game("成功取回。");
  d.row.swipes[2] = d.row.mes;
  const done = "红票取回。";
  assert.ok(await d.start(done));
  d.remove(0);
  d.check([labels[1], done]);
  d.reopen();
  d.select(0);
  d.select(1);
  d.check([labels[1], done]);
  d.row.mes += game("回到岸边。");
  d.row.swipes[1] = d.row.mes;
  assert.ok(await d.start("红票持有人回到岸边。"));
  d.check([labels[1], "红票持有人回到岸边。"]);
  assert.equal(d.calls.length, 5);
});

test("删掉仍在结算的页，旧回包即使同文同号也不得覆盖新选本", async t => {
  const d = await desk(t, 2, true);
  d.select(0);
  let release!: () => void;
  const pending = d.start("被删除页旧回包。", new Promise<void>(resolve => { release = resolve; }));
  await setImmediate();
  assert.equal(d.calls.length, 3);
  const finish = d.remove(0, true);
  release();
  assert.equal(await pending, false);
  finish();
  d.check([labels[1]]);
  d.reopen();
  d.check([labels[1]]);
  assert.equal(d.calls.length, 3);
});

test("删另一页，选本页号不变时让本页 Continue 正常完成", async t => {
  const d = await desk(t, 2);
  d.select(0);
  d.row.swipes[0] = d.row.mes += game("已经上船。");
  let release!: () => void;
  const pending = d.start("蓝票上船。", new Promise<void>(resolve => { release = resolve; }));
  await setImmediate();
  d.remove(1);
  release();
  assert.ok(await pending);
  d.check(["蓝票上船。"]);
  assert.equal(d.calls.length, 3);
});

test("删当前页后选中未结算的新页，只回到上楼，仍能切回旧选本", async t => {
  const d = await desk(t, 2);
  d.row.swipes.push(game("第三张尚未知。"));
  d.remove(1);
  for (let i = 0; i < 2; i++) {
    assert.deepEqual(d.o.state.micro.recentFacts, []);
    assert.equal(d.o.state.macro.initialized, true);
    assert.deepEqual(d.o.state.checkpoints.map(cp => [cp.floor, cp.swipeId]), [[0, 0], [2, 0]]);
    d.reopen();
  }
  d.select(0);
  d.check([labels[0]]);
  assert.equal(d.calls.length, 2);
});

test("连续删页后，复用腾出的页号不能复活旧回退点", async t => {
  const d = await desk(t, 3);
  d.remove(1);
  d.check([labels[0], labels[2]]);
  d.remove(1);
  d.check([labels[0]]);
  d.row.swipes.push(game("已经换船。"));
  d.select(1);
  assert.deepEqual(d.o.state.micro.recentFacts, []);
  assert.ok(await d.start("换船。"));
  d.reopen();
  d.check([labels[0], "换船。"]);
  assert.equal(d.calls.length, 4);
});

test("手记不跨页，微痕、原文凭据和稳定的事实 ID 跟随被移动的页", async t => {
  const d = await desk(t, 2, true);
  const item = d.o.state.micro.recentFacts.at(-1)!;
  const oldId = item.id;
  const ref = { floor: 2, swipeId: 1, branchSig: item.branchSig, excerpt: common };
  d.o.state.macro.plantedTraces = [{ ...ref, id: "t", focus: "钟", motif: "", echo: "",
    sourceFloors: [2], proseRefs: [ref], relatedFactIds: [oldId!] }];
  d.o.state.macro.lastBrainFloor = 2;
  d.o.state = saveFloorCheckpoint(d.o.state, 2, 1);
  d.select(0);
  d.o.state.macro.lastBrainFloor = 2;
  d.o.state.macro.latestBrainNotes = "只属于蓝票页。";
  d.remove(0);
  d.check([labels[1]]);
  for (const { macro, micro } of [d.o.state, d.o.state.checkpoints.at(-1)!]) {
    const trace = macro.plantedTraces![0];
    assert.equal(macro.latestBrainNotes, "");
    assert.equal(micro.recentFacts.at(-1)!.id, oldId);
    assert.deepEqual(trace.relatedFactIds, [oldId]);
    for (const point of [trace, trace.proseRefs![0]]) {
      assert.equal(point.swipeId, 0);
      assert.equal(point.branchSig, micro.lastBranchSig);
    }
  }
});

test("拒绝错误页号、越界、不同聊天和非末楼的通知", async t => {
  const d = await desk(t, 3);
  const prior = structuredClone(d.o.state);
  const event = { messageId: 2, swipeId: 0, newSwipeId: 2 };
  for (const msg of [null, {}, { ...event, swipeId: -1 }, { ...event, swipeId: 4 },
    { ...event, swipeId: "0" }, { ...event, newSwipeId: 1 }, { ...event, messageId: 1 }]) {
    d.fire("message_swipe_deleted", msg);
  }
  d.data.chatId = "other";
  d.fire("message_swipe_deleted", event);
  assert.deepEqual(d.o.state, prior);
  assert.equal(d.calls.length, 3);
});

test("同页较新的已结算状态遇上旧点，删前页和切回均保留最后一次成功 Continue", async t => {
  const d = await desk(t, 3);
  const older = structuredClone(d.data.chatMetadata);
  older[METADATA_STATE_KEY].updatedAt = Number(older[METADATA_STATE_KEY].updatedAt) - 1;
  d.row.swipes[2] = d.row.mes += game("成功取回。");
  assert.ok(await d.start("红票取回。"));
  const receipt = structuredClone(d.o.state.micro.settledPage);
  assert.ok(receipt);
  d.data.chatMetadata = older;
  d.reopen();
  assert.equal(d.o.state.micro.recentFacts.at(-1)!.fact, "红票取回。");
  assert.equal(d.o.state.checkpoints.at(-1)!.micro.recentFacts.at(-1)!.fact, "红票取回。");
  d.row.swipes[2] = d.row.mes += game("这一段还没有结算。");
  d.remove(0);
  d.check([labels[1], "红票取回。"]);
  d.select(0);
  d.select(1);
  d.reopen();
  d.check([labels[1], "红票取回。"]);
  assert.deepEqual(d.o.state.micro.settledPage, receipt);
  assert.equal(d.calls.length, 4);
});

test("退稿重编刚启动就删当前或前页，即使两页同文也不能把旧编排退回新选本", async t => {
  for (const selected of [0, 1]) {
    const d = await desk(t, 2, true);
    d.o.state.macro.directorPitch = "绿票页的编排。";
    d.o.state = saveFloorCheckpoint(d.o.state, 2, 1);
    if (selected === 0) {
      d.select(0);
      d.o.state.macro.directorPitch = "蓝票页的编排。";
    }
    const task = d.o.rejectAndReplan("换一种玩法。");
    assert.equal(d.o.busyKind, "brain");
    d.remove(0);
    assert.equal(await task, false);
    assert.equal(d.o.state.macro.directorPitch, "绿票页的编排。");
    d.check([labels[1]]);
    assert.equal(d.calls.length, 2);
    d.o.destroy();
  }
});
