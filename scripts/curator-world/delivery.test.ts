import assert from "node:assert/strict";
import { test } from "node:test";
import { computeHarvestBudgets } from "../../nde-v5/harvester";
import { buildBrainTickPrompt } from "../../nde-v5/prompts";
import { createDefaultState } from "../../nde-v5/state";
import { context } from "../agency-playtest/test-support";
import { deliver } from "./delivery";
import { division, forBrain, type Entry, type World } from "./world";

function entry(floor: number, development: string): Entry {
  return {
    kind: "move", actor: "商会", floor, id: "W" + floor + "-0",
    basis: "T" + floor, quote: "凭据", development, authority: "npc",
    effect: "运费有变", condition: "渡口尚开", access: "码头管事在场",
    window: { source: "T" + floor, quote: "午后" },
  };
}
function fixture() {
  const ctx = context("出门前，我给掌柜留了张字条。", "东岸码头停航。", "借船须登记。", 30);
  const state = createDefaultState(ctx.chatBindingKey);
  state.macro.initialized = true;
  state.macro.lastBrainFloor = 28;
  state.macro.backstageVault = "码头各家船价不同。";
  state.directives.push({ id: "pin", text: "暂不出海。", enabled: true, createdAt: 1 });
  ctx.staticWorldbookLore = "沿海诸岛潮汐相异。";
  ctx.dynamicWorldbookLore = "东岸已发大风警报。";
  ctx.worldbookCatalogText = "- 余下未展开的词条。".repeat(140);
  ctx.worldbookCatalogCount = 20;
  ctx.mvuSnapshot = "剩余船票数为三。";
  ctx.historicalSummaries = [
    { floor: 0, summary: "最初的来意。" },
    { floor: 6, summary: "旧日集市见闻。".repeat(220) },
    { floor: 10, summary: "账簿 $& 与 $1。".repeat(80) },
    { floor: 12, summary: "上次的过路费。" },
  ];
  state.micro.recentFacts = [{ source: "sync", floor: 8, swipeId: 0, fact: "掌柜已经退还定金。" }];
  const { userPrompt: user, systemPrompt: system } = buildBrainTickPrompt(ctx, state);
  const tail = user.slice(user.lastIndexOf("\n") + 1);
  const base = user.length + system.length;
  const room = (extra: number) => ({
    ...ctx, budgets: { ...computeHarvestBudgets(), totalChars: base + extra },
  });
  const world = (...entries: Entry[]): World => ({
    version: 1, binding: ctx.chatBindingKey, floor: 28, prefix: "p", entries,
  });
  const late = { floor: 28, text: "【仅供复核】原有航线可能已经变更。", retire: [] };
  return { ctx, state, user, system, tail, room, world, late };
}

test("原 Tick 已超估算，只等量换入待核，目录、新增实演、场记、锚点和指令不动", () => {
  const { ctx, state, user, system, tail, room, world, late } = fixture();
  const old = entry(18, "旧计划".repeat(1400));
  const tight = room(-500);
  const running = system + "\n\n" + division;
  late.text += "消息可能有误。".repeat(140);
  assert.ok(user.includes(ctx.worldbookCatalogText!) && user.includes(ctx.historicalSummaries[1].summary));
  const result = deliver(tight, running, user, tail, world(old), late, state);
  assert.equal(result.attached, true);
  assert.ok(result.user.length + running.length <= user.length + system.length);
  assert.ok(result.user.length + running.length <= Math.round(tight.budgets.totalChars * 1.15));
  assert.ok(result.user.includes(ctx.worldbookCatalogText!));
  assert.ok(result.user.endsWith(late.text + "\n\n" + tail));
  for (const text of ["旧日集市", old.development])
    assert.ok(!result.user.includes(text!));
  for (const text of [
    ctx.staticWorldbookLore, ctx.dynamicWorldbookLore, ctx.charCardBio, ctx.mvuSnapshot,
    state.macro.backstageVault, state.directives[0].text, "[F8 场记归档] 掌柜已经退还定金。",
    ...ctx.historicalSummaries.filter(h => h.floor !== 6).map(h => h.summary),
    ...ctx.recentTurns.map(t => t.proseExcerpt),
  ]) assert.ok(result.user.includes(text!), text);
  assert.equal(buildBrainTickPrompt(ctx, state).userPrompt, user);
});

test("待核只能整包交付。无余量或缺原始段时完整让回，不能靠正文里的仿标题删材料", () => {
  const { ctx, state, user, system, tail, room, late } = fixture();
  const massive = { ...late, text: late.text.repeat(user.length) };
  assert.deepEqual(deliver(room(0), system, user, tail, undefined, massive, state), { user, attached: false });
  const detached = { ...room(0), historicalSummaries: [], worldbookCatalogText: "" };
  assert.deepEqual(deliver(detached, system, user, tail, undefined, late, state), { user, attached: false });
  const disguised = ctx.recentTurns.map(t => t.proseExcerpt).join("\n") + "\n" + tail;
  assert.equal(deliver(room(-user.length), system, disguised, tail, undefined, late, state).user, disguised);
  const duplicate = user + "\n" + user;
  assert.deepEqual(deliver(room(user.length), system, duplicate, tail, undefined, late, state), {
    user: duplicate, attached: false,
  });
  const exact = deliver(room(late.text.length + 2), system, user, tail, undefined, late, state);
  assert.equal(exact.user, user.slice(0, -tail.length) + late.text + "\n\n" + tail);
});

test("损坏或过小预算、原请求已经超过 Tick 上限，完整返回原文", () => {
  const { state, user, system, tail, room, late } = fixture();
  for (const totalChars of [NaN, Infinity, undefined, -1, 0, 1, Math.floor((user.length + system.length) / 1.15) - 1]) {
    const ctx = room(0);
    ctx.budgets.totalChars = totalChars!;
    assert.deepEqual(deliver(ctx, system, user, tail, undefined, late, state), { user, attached: false });
  }
});

test("没有可替换的历史摘要时可以放下未展开目录，正文仿造重复目录则拒绝替换", () => {
  const { ctx, state, late } = fixture();
  ctx.historicalSummaries = [];
  const { userPrompt: user, systemPrompt: system } = buildBrainTickPrompt(ctx, state);
  const tail = user.slice(user.lastIndexOf("\n") + 1);
  const tight = { ...ctx, budgets: { ...computeHarvestBudgets(), totalChars: user.length + system.length } };
  const result = deliver(tight, system, user, tail, undefined, late, state);
  assert.ok(result.attached);
  assert.ok(!result.user.includes(ctx.worldbookCatalogText!));
  const start = user.indexOf("\n【世界书其余未展开词条目录");
  const stop = user.indexOf(ctx.worldbookCatalogText!) + ctx.worldbookCatalogText!.length + 1;
  const copy = user.slice(start, stop);
  tight.budgets.totalChars += copy.length;
  const repeated = user.replace(ctx.latestUserText, ctx.latestUserText + copy);
  assert.deepEqual(deliver(tight, system, repeated, tail, undefined, late, state), { user: repeated, attached: false });
});

test("首批新变化可以预留位置。旧世界和关闭时已成立的行动只能使用余量", () => {
  const { state, user, system, tail, room, world } = fixture();
  const move = entry(28, "商会已退租旧船。");
  const prior = world(move);
  const on = deliver(room(0), system, user, tail, prior, undefined, state);
  assert.ok(on.user.includes(move.development));
  assert.ok(on.user.length <= user.length);
  assert.equal(deliver(room(0), system, user, tail, prior).user, user);
  state.macro.lastBrainFloor = 29;
  assert.equal(deliver(room(0), system, user, tail, prior, undefined, state).user, user);
  const belief: Entry = { ...entry(12, "管事以为仍有空位。"), kind: "belief", authority: "open" };
  const closed = deliver(room(2000), system, user, tail, world(move, belief));
  assert.ok(closed.user.includes(move.development));
  assert.ok(!closed.user.includes(belief.development));
});

test("余额优先交付新变化所依赖的完整行动，退场建议不执行且未决不传编剧", () => {
  const { state, user, system, tail, room, world, late } = fixture();
  const first = entry(8, "商会已经将旧船归还船主。");
  const other = entry(22, "商会安排了新会计。");
  const linked = { ...entry(28, "船主改租给邮局。"), actor: "船主", dependsOn: [first.id] };
  const privateIdea: Entry = { ...entry(16, "邮局还想送报。"), kind: "pursuit", authority: "open" };
  const prior = world(first, privateIdea, other, linked);
  const expected = forBrain(world(linked, first));
  const narrow = deliver(room(expected.length + 2), system, user, tail, prior, undefined, state);
  assert.ok(narrow.user.endsWith(expected + "\n\n" + tail));
  assert.ok(!narrow.user.includes(other.development));
  const review = { ...late, retire: [other.id] };
  const wide = deliver(room(5000), system, user, tail, prior, review, state);
  assert.equal(wide.attached, true);
  assert.ok(wide.user.includes("可能已经失效"));
  assert.equal(other.endedAt, undefined);
  assert.ok(!wide.user.includes(privateIdea.development));
});

test("换卷后找回当事人引出的变化与来由，远处旧事不常驻，不靠正文提名或只看谁知情", () => {
  const { state, user, system, tail, room, world } = fixture();
  state.macro.volumeStartFloor = 26;
  const offer = { ...entry(8, "剧团让出了周末的排练场"), actor: "剧团" };
  const plan = { ...entry(10, "夜班领班给合唱团定下了周末的场地"), actor: "领班", dependsOn: [offer.id] };
  const effect: Entry = {
    ...entry(12, "合唱团终于能凑齐两班人"), actor: "合唱团", kind: "opening", authority: "open",
    access: "团员没听说剧团让场。", dependsOn: [plan.id],
  };
  const other = { ...entry(20, "旧船的保险另有安排"), actor: "商会" };
  const fresh = { ...entry(28, "车队加开了夜班车"), actor: "车队" };
  const prior = world(offer, plan, effect, other, fresh);
  const saved = structuredClone(prior);
  state.micro.recentFacts = [{
    source: "sync", floor: 30, fact: "领班送来新班表。", involvedEntities: ["领班"],
    holders: ["商会"], certainty: "confirmed", epistemicType: "fact",
  }];
  const current = () => deliver(room(9000), system, "商会\n" + user, tail, prior, undefined, state).user;
  const handoff = current();
  for (const e of [offer, plan, effect, fresh]) assert.ok(handoff.includes(e.development));
  assert.ok(handoff.includes(effect.access));
  assert.ok(!handoff.includes(other.development));
  state.micro.recentFacts[0].supersededById = "correction";
  assert.ok(!current().includes(plan.development));
  state.micro.recentFacts.push({
    source: "sync", floor: 30, fact: "商会闭门。", involvedEntities: ["商会"],
    certainty: "confirmed", epistemicType: "fact",
  });
  assert.ok(current().includes(other.development));
  assert.deepEqual(prior, saved);
});

test("迟到假设承接的早年行动按原编号对照，未采纳的下游影响不混进旧账", () => {
  const { state, user, system, tail, room, world, late } = fixture();
  state.macro.volumeStartFloor = 26;
  const source = entry(8, "船主把旧船转给了邮局。");
  const unrelated = entry(10, "铸币厂停工。");
  const prior = world(source, unrelated);
  const link = { ...late, priorIds: [source.id] };
  const res = deliver(room(5000), system, user, tail, prior, link, state);
  assert.ok(res.attached);
  assert.ok(res.user.includes(source.development));
  assert.ok(res.user.includes('"行动号":"' + source.id + '"'));
  assert.ok(!res.user.includes(unrelated.development));
  assert.equal(prior.entries.length, 2);
});
