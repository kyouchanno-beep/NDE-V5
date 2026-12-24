import assert from "node:assert/strict";
import { test } from "node:test";
import { createDefaultState } from "../../nde-v5/state";
import { context } from "../agency-playtest/test-support";
import { periodAt } from "./period";
import { forReview, pending, readReview } from "./retention";
import { accept, collect, forBrain, readWorld, type State, type Ripple } from "./world";

// Invented replies. These tests check which links survive a change of
// premise. They cannot tell us whether a model will invent a good link.
function example() {
  const ctx = context("我先回去了。", "停电三天后，东港终于恢复供电。", "", 6);
  const state: State = createDefaultState(ctx.chatBindingKey);
  state.macro.initialized = true;
  state.macro.lastBrainFloor = 4;
  state.macro.dormantFacts = [
    ["电工罗澜负责旧冰库，正在等东港来电。", "罗澜"],
    ["鱼贩彭叔手里有一批货，急着找冷库。", "彭叔"],
    ["姚芸要向彭叔收鱼，准备在码头压价。", "姚芸"],
  ].map(([fact, actor], i) => ({
    id: "old" + i, floor: 2, source: "sync", fact, involvedEntities: [actor],
    epistemicType: "fact", certainty: "confirmed",
  }));
  state.micro.recentFacts = [{
    id: "power", floor: 6, source: "sync", fact: ctx.latestAssistantTurn!.proseExcerpt,
    involvedEntities: ["东港"], epistemicType: "fact", certainty: "confirmed",
  }];
  const common = { kind: "move", authority: "npc", window: { source: "F6-0", quote: "恢复供电" } } as const;
  const repair: Ripple = {
    ...common, actor: "罗澜", basis: "D0", quote: "电工罗澜负责旧冰库",
    development: "罗澜为保住班组的活，修好旧冰库，给常客送去复业通知。",
    access: "鱼贩收到了通知，外地收货人未必知道。", effect: "隔夜保鲜有了着落。", condition: "有空位且不断电。",
  };
  const lease: Ripple = {
    ...common, actor: "彭叔", basis: "D1", quote: "急着找冷库", via: [1],
    development: "彭叔付定金租了半间库。", access: "他收到复业通知，姚芸不在场。",
    effect: "彭叔不必当天贱卖，姚芸想靠天热压价得另找办法。", condition: "租期未满。",
  };
  const choice: Ripple = {
    kind: "opening", authority: "open", actor: "姚芸", basis: "D2", quote: "码头压价", via: [2],
    development: "照原价收鱼很可能落空。", effect: "她仍能拿长期订货换折让。",
    access: "姚芸仍按断电时的行情出价，没听说旧冰库重开。", condition: "尚未成交。",
  };
  return { ctx, state, repair, lease, choice };
}

test("各人有自己的来由。作用可以传到不知情的一方，机会和知情都不会自动成为下一步行动", () => {
  const { ctx, state, repair, lease, choice } = example();
  const input = collect(ctx, state);
  const submit = (...changes: Ripple[]) => accept(input, { changes, retire: [] }, "same");
  const w = submit(repair, lease, choice)!;
  assert.deepEqual(w.entries.map(e => e.dependsOn), [undefined, ["W6-0"], ["W6-1"]]);
  assert.equal(w.entries[2].via, undefined);
  const shown = JSON.parse(forBrain(w).split("\n")[2]);
  assert.deepEqual(shown.幕后已采取的行动.map((x: any) => x.当事方), ["罗澜", "彭叔"]);
  assert.deepEqual(shown.尚未确定的可能[0].承接行动不代表知情, ["W6-1"]);
  assert.equal(shown.尚未确定的可能[0].知情途径, choice.access);
  assert.equal(submit(lease, choice), undefined);
  assert.equal(submit(repair, { ...lease, actor: choice.actor }), undefined);
  assert.equal(submit(repair, { ...lease, window: undefined }), undefined);
  for (const via of [[2], [0], [1, 1], ["W6-0"], ["D0"]]) {
    assert.equal(submit(repair, { ...lease, via }), undefined);
  }
  for (const kind of ["pursuit", "belief", "opening"] as const) {
    assert.equal(submit({ ...repair, kind, authority: "open" }, lease), undefined);
  }
  state.macro.curatorWorld = structuredClone(w);
  assert.equal(readWorld(state, 6, () => "same")?.entries.length, 3);
  state.macro.dormantFacts![1].supersededById = "deposit-refused";
  const corrected = readWorld(state, 6, () => "same")!;
  assert.deepEqual(corrected.entries.map(x => x.actor), ["罗澜"]);
  assert.ok(!forBrain(corrected).includes(choice.effect));
  assert.equal(state.macro.curatorWorld.entries.length, 3, "读时投影不篡改老快照");
});

test("承接上期行动与编剧临时构想分开。去掉前因、冒认猜想、无新窗口均不得确认后果", () => {
  const { ctx, state, repair, lease } = example();
  const prior = accept(collect(ctx, state), { retire: [], changes: [repair] }, "past")!;
  const next = context("继续。", "一夜过去，码头刚开市。", "", 8);
  state.micro.recentFacts.push({
    floor: 8, source: "sync", fact: next.latestAssistantTurn!.proseExcerpt,
    epistemicType: "fact", certainty: "confirmed",
  });
  const answer = { ...lease, via: ["W6-0"], window: { source: "F8-1", quote: "一夜过去" } };
  const book = (w?: typeof prior, row = answer) => accept(collect(next, state, w), { retire: [], changes: [row] }, "new");
  assert.deepEqual(book(prior)?.entries[1].dependsOn, ["W6-0"]);
  state.macro.backstageVault = repair.development;
  assert.equal(book(), undefined);
  assert.equal(book(prior, { ...answer, window: lease.window! }), undefined);
  assert.equal(book({ ...prior, entries: [{ ...prior.entries[0], endedAt: 6 }] }), undefined);
  assert.equal(book({ ...prior, entries: [{ ...prior.entries[0], kind: "belief", authority: "open" }] }), undefined);
});

test("换卷紧接余波时，旧场失效且未决当事人有新实演才重看。迟到线索只能提供原始依据", () => {
  const { state, ctx, lease } = example();
  const volume = state.macro.arcWave.volumeNumber;
  const closed = { volume, end: "aftermath" as const };
  const wish = { ...lease, via: undefined, kind: "pursuit", authority: "open", development: "彭叔想保住这船鱼。" };
  const old = accept(collect(ctx, state), { changes: [wish], retire: [] }, "old")!;
  state.macro.curatorReview = pending(old, state.chatSessionId, ctx.userName, closed);
  state.macro.lastBrainFloor = 6;
  state.macro.arcWave.tidalPhase = "aftermath";
  const next = structuredClone(state.macro);
  next.volumeStartFloor = next.lastBrainFloor = 8;
  next.arcWave.volumeNumber++;
  const review = readReview(state, 8, ctx.userName, undefined, () => "old")!;
  const check = () => periodAt(state, next, 8, undefined, { ...closed, floor: 6 }, review);
  state.micro.recentFacts = [{
    floor: 8, source: "sync", fact: "港口迁移后彭叔又来问价。", involvedEntities: ["彭叔"],
    epistemicType: "fact", certainty: "confirmed",
  }];
  assert.equal(check(), undefined);
  Object.assign(state.micro, { staleOnstageDirection: true, pendingTopologyChange: true, topologyDriftFloor: 8 });
  assert.equal(check()?.end, "volume");
  state.micro.recentFacts[0].involvedEntities = ["旁人"];
  assert.equal(check(), undefined);
  state.macro.dormantFacts = [];
  const material = collect({ ...ctx, lastFloor: 8 }, state, undefined, review);
  assert.ok(!JSON.stringify(material.evidence).includes(wish.development));
  assert.equal(material.evidence["W6-0-origin"].current, false);
  const claim = { ...lease, via: undefined, basis: "W6-0-origin", window: { source: "F8-0", quote: "港口迁移后" } };
  const submit = (move: Ripple) => accept(material, { retire: [], changes: [move] }, "now");
  assert.equal(submit({ ...claim, via: ["W6-0"] }), undefined);
  assert.equal(submit({ ...claim, quote: wish.development }), undefined);
  assert.ok(submit(claim));
});

test("跨期按已演顺序给出行动窗口，旧依据不冒充本期时间，新的可能可溯源到已成立的行动", () => {
  const { ctx, state, repair, choice } = example();
  const prior = accept(collect(ctx, state), { retire: [], changes: [repair] }, "past")!;
  const next = context("继续。", "天黑时，姚芸才看完报价。", "", 12);
  state.micro.recentFacts.push({
    floor: 12, source: "sync", fact: next.latestAssistantTurn!.proseExcerpt, swipeId: 0,
    involvedEntities: ["姚芸"], epistemicType: "fact", certainty: "confirmed",
  });
  state.macro.dormantFacts!.push({
    floor: 8, source: "sync", fact: "清晨，复业通知还在路上。", epistemicType: "fact", certainty: "confirmed",
  });
  const input = collect(next, state, prior);
  const payload = JSON.parse(input.userPrompt);
  const timeline = payload.本期实演按楼序.map((id: string) => payload.证据表[id]);
  assert.deepEqual(timeline.map((e: any) => e.floor), [8, 12, 12]);
  assert.ok(timeline.every((e: any) => e.current));
  assert.ok(input.systemPrompt.includes("本期末"));
  const w = accept(input, { retire: [], changes: [{ ...choice, via: [prior.entries[0].id] }] }, "later")!;
  const review = forReview(pending(w, "session", next.userName, { volume: 2, end: "aftermath" }, prior))!;
  assert.deepEqual(review.priorIds, [prior.entries[0].id]);
  assert.ok(review.text.includes('"可能承接的旧行动":["W6-0"]'));
  assert.ok(!review.text.includes(repair.development));
});
