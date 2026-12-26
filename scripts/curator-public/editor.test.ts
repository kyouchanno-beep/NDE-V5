import assert from "node:assert/strict";
import { test } from "node:test";
import { normalizeProseForTimelineGuard } from "../../nde-v5/harvester";
import { computeBranchSig } from "../../nde-v5/ledger";
import { applySyncResult, createDefaultState } from "../../nde-v5/state";
import { openScroll } from "../curator-scroll/source";
import { collectAtlas, type AtlasIndex, type AtlasSession } from "../world-atlas/data";
import {
  acceptPublic, cancelPublic, preparePublic, readPublic, type Edition, type PublicHistory,
} from "./editor";

// Fictional prose. Deliberately use normal Sync settlement, then let
// confirmed evidence rotate out of its short ledger.
const start = "石叔把旧车钥匙递给小阮。明天我叫你去接早班。";
const correction = "“等等，我收回刚才的话。你先去考证。”";
const finish = "小阮把钥匙放回抽屉，请石叔在路考表上签了字。";
const first: Edition = { threads: [{
  title: "早班车", names: ["石叔", "小阮"],
  changes: [{ text: "说好的早班改了主意，先报名。", sources: [
    { floor: 2, quote: start }, { floor: 4, quote: correction }, { floor: 6, quote: finish },
  ] }],
}] };

function fixture() {
  const live = { bindingKey: "private-key", groupId: "", isReliable: true };
  const chat: ReturnType<AtlasSession["host"]["getSTContext"]>["chat"] = [{ mes: "路口。" }];
  const o = {
    host: { getSTContext: () => ({ chat }) }, apiSettings: { customStripTags: "" },
    resolveLiveChatIdentity: () => live, state: createDefaultState(live.bindingKey),
  };
  let index: AtlasIndex;
  function next(text: string, names = ["小阮"], raw = text, player = "玩家没有同意，场外另有安排。") {
    chat.push({ mes: player, is_user: true }, { mes: raw, swipe_id: 0 });
    const floor = chat.length - 1;
    o.state = applySyncResult(o.state, {
      fact_line: "场记推断", fact_involved: names, fact_holders: ["局内知情者"],
      consumed_spark_ids: [], expired_spark_ids: [], intensity: "calm",
    }, floor, 0, 5, { branchSig: computeBranchSig({
      floor, swipeId: 0, chatBindingKey: live.bindingKey, proseAnchor: normalizeProseForTimelineGuard(text),
    }) }).state;
    index = collectAtlas(o, index, floor)!;
  }
  o.state.macro.backstageVault = "未演设想";
  next(start, ["石叔", "小阮"], "<think>幕后</think><game>" + start + "</game><summary>摘要</summary>");
  next(correction, []);
  next(finish, ["小阮", "石叔"]);
  function transition() {
    const before = structuredClone(o.state);
    before.macro.initialized = true;
    before.macro.lastBrainFloor = chat.length - 3;
    before.macro.arcWave.tidalPhase = "peak";
    const committed = structuredClone(before.macro);
    committed.lastBrainFloor = chat.length - 1;
    committed.arcWave.tidalPhase = "aftermath";
    return { before, committed };
  }
  function issue(history?: PublicHistory) {
    const { before, committed } = transition();
    return preparePublic(o, index, before, committed, history);
  }
  return { live, chat, o, next, transition, issue, get index() { return index; } };
}

test("完整公开片段连同无称呼的改口一起交付，数十次结算的中段没有被轮换掉", () => {
  const f = fixture();
  for (let i = 1; i <= 58; i++) f.next("小阮在场地练车第" + i + "天。");
  f.next("藏起的变化");
  f.chat.at(-1)!.is_hidden = true;
  f.next("拼接未完成", [], "<patch>补丁</patch>拼接未完成");
  f.next("小阮又来练车。");
  assert.ok(!f.o.state.micro.recentFacts.some(x => x.floor === 2));
  const latest = f.chat.at(-1)!;
  latest.swipes = [latest.mes!, "其他选本"];
  const original = structuredClone(f.o.state);
  const ticket = f.issue()!;
  const content = ticket.messages[1].content;
  for (const privateText of ["private-key", "玩家没有同意", "幕后", "摘要", "局内知情者", "场记推断",
    "藏起的变化", "未演设想", "其他选本", "拼接未完成", "补丁"]) assert.ok(!content.includes(privateText));
  const { pages }: { pages: { floor: number; text: string }[] } = JSON.parse(content);
  assert.deepEqual(pages.filter(p => p.floor <= 6).map(p => p.text), ["路口。", start, correction, finish]);
  assert.equal(pages.at(-1)!.text, latest.mes);
  const h = acceptPublic(f.o, f.index, ticket, JSON.stringify(first))!;
  assert.ok(h && !JSON.stringify(h).includes(correction));
  assert.deepEqual(readPublic(f.o, f.index, JSON.parse(JSON.stringify(h)))?.threads, first.threads);
  assert.deepEqual(f.o.state, original);
});

test("普通换盒与无公开收束不准备请求，同一机会不能并发、重试或重复消费", () => {
  const f = fixture();
  const { before, committed } = f.transition();
  committed.arcWave.tidalPhase = "rising";
  assert.equal(preparePublic(f.o, f.index, before, committed), undefined);
  committed.arcWave.volumeNumber++;
  committed.volumeStartFloor = committed.lastBrainFloor;
  f.chat[6].is_hidden = true;
  assert.equal(preparePublic(f.o, f.index, before, committed), undefined);
  f.chat[6].is_hidden = false;
  const ticket = preparePublic(f.o, f.index, before, committed)!;
  assert.ok(ticket);
  assert.equal(f.issue(), undefined);
  const quiet = acceptPublic(f.o, f.index, ticket, { threads: [] })!;
  assert.deepEqual(readPublic(f.o, f.index, quiet), { fromFloor: 0, throughFloor: 6, threads: [] });
  assert.equal(acceptPublic(f.o, f.index, ticket, first), undefined);
  assert.equal(f.issue(quiet), undefined);
  assert.equal(preparePublic({ ...f.o }, f.index, before, committed, quiet), undefined);
  const g = fixture();
  const pending = g.issue()!;
  cancelPublic(g.o, pending);
  assert.equal(acceptPublic(g.o, g.index, pending, first), undefined);
  assert.equal(g.issue(), undefined);
});

test("迟到仍可作为历史，重编只读上次整理和新增正文，过时回响静置，回滚只保留当时可用的部分", () => {
  const f = fixture();
  const ticket = f.issue()!;
  const newText = "入夏后，石叔下了夜班，正赶上小阮开的头班车。";
  f.next(newText, ["石叔", "小阮"]);
  const old = { ...first, echo: first.threads[0].changes[0] };
  const h = acceptPublic(f.o, f.index, ticket, old)!;
  assert.deepEqual(readPublic(f.o, f.index, h), { fromFloor: 0, throughFloor: 6, threads: first.threads });
  const later = f.issue(h)!;
  const { pages, previous } = JSON.parse(later.messages[1].content);
  assert.deepEqual(pages, [{ floor: 8, text: newText, names: ["石叔", "小阮"] }]);
  assert.deepEqual(previous, first.threads);
  const change = { text: "再见时，司机和乘客换了位置。", sources: [
    { floor: 4, quote: correction }, { floor: 8, quote: newText },
  ] };
  const follow = { threads: [{ title: "头班车", follow: 0, names: ["小阮"], changes: [change] }], echo: change };
  const h2 = acceptPublic(f.o, f.index, later, follow, h)!;
  const reading = readPublic(f.o, f.index, h2)!;
  assert.equal(reading.threads.length, 1);
  assert.deepEqual(reading.threads[0].names, ["石叔", "小阮"]);
  assert.equal(reading.threads[0].changes.length, 2);
  assert.deepEqual(reading.echo, change);
  f.chat.push({ is_user: true, mes: "下一回。" });
  assert.equal(readPublic(f.o, f.index, h2)?.echo, undefined);
  f.chat.splice(7);
  assert.equal(readPublic(f.o, f.index, h2)?.throughFloor, 6);
});

test("实际来源更新、更正、改选或失效，阅读和在途交付同步撤下受影响的稿件", () => {
  const edits: Array<(f: ReturnType<typeof fixture>) => void> = [
    f => { f.chat[4].mes += " 后来又同意了。"; },
    f => { f.chat[4].swipes = [correction, correction]; f.chat[4].swipe_id = 1; },
    f => { f.chat[4].is_hidden = true; },
    f => { f.o.state.chatSessionId = "other"; },
    f => { f.live.bindingKey = "other"; },
    f => { f.live.groupId = "group"; },
    f => { f.o.apiSettings.customStripTags = "game"; },
    f => { f.o.state.micro.recentFacts[0].supersededById = "new"; },
  ];
  for (const edit of edits) {
    const f = fixture();
    const h = acceptPublic(f.o, f.index, f.issue()!, first)!;
    assert.ok(readPublic(f.o, f.index, h));
    f.next("小阮来看车。");
    const next = f.issue(h)!;
    assert.ok(next);
    edit(f);
    assert.equal(acceptPublic(f.o, f.index, next, { threads: [] }, h), undefined);
    assert.equal(readPublic(f.o, f.index, h), undefined);
  }
});

test("证据必须来自本期交付，拒收杜撰、玩家楼、未送出的将来、无据称呼和失效旧底稿", () => {
  const changes: Array<(e: Edition) => void> = [
    e => { e.threads[0].changes[0].sources[0].quote = "报名已通过。"; },
    e => { e.threads[0].changes[0].sources[0] = { floor: 1, quote: "玩家没有同意" }; },
    e => { e.threads[0].names.push("局内知情者"); },
    e => { e.threads[0].follow = 0; },
    e => { e.echo = { text: "太早了", sources: [{ floor: 8, quote: "小阮来看车。" }] }; },
  ];
  for (const change of changes) {
    const f = fixture();
    const ticket = f.issue()!;
    f.next("小阮来看车。");
    const e = structuredClone(first);
    change(e);
    assert.equal(acceptPublic(f.o, f.index, ticket, e), undefined);
  }
  const f = fixture();
  const h = acceptPublic(f.o, f.index, f.issue()!, first)!;
  f.next("小阮来看车。");
  const ticket = f.issue(h)!;
  h.batches[0].threads[0].title = "较新的解释";
  assert.equal(acceptPublic(f.o, f.index, ticket, { threads: [] }, h), undefined);
});

test("收束时最后一笔没带人名，前面的公开线索仍能带它一起进整理", () => {
  const f = fixture();
  f.next("“这班车先空着。”", []);
  const ticket = f.issue()!;
  assert.equal(JSON.parse(ticket.messages[1].content).pages.at(-1).text, "“这班车先空着。”");
  assert.ok(acceptPublic(f.o, f.index, ticket, first));
});

test("首次只读收束前的本卷，早于请求的真实原文也不能作新凭据", () => {
  const f = fixture();
  const { before, committed } = f.transition();
  before.macro.volumeStartFloor = 4;
  committed.volumeStartFloor = 4;
  const ticket = preparePublic(f.o, f.index, before, committed)!;
  const input = JSON.parse(ticket.messages[1].content);
  assert.equal(input.fromFloor, 4);
  assert.deepEqual(input.pages.map((p: { floor: number }) => p.floor), [4, 6]);
  assert.ok(!ticket.messages[1].content.includes(start));
  assert.equal(acceptPublic(f.o, f.index, ticket, first), undefined);
  const g = fixture();
  const cut = g.transition();
  cut.before.macro.volumeStartFloor = 4;
  cut.committed.volumeStartFloor = 4;
  const req = preparePublic(g.o, g.index, cut.before, cut.committed)!;
  const h = acceptPublic(g.o, g.index, req, { threads: [] })!;
  assert.deepEqual(readPublic(g.o, g.index, h), { fromFloor: 4, throughFloor: 6, threads: [] });
  g.next("小阮开车通过了大桥。");
  g.next("小阮把车停稳。");
  const later = g.transition();
  later.before.macro.volumeStartFloor = 8;
  later.committed.volumeStartFloor = 8;
  const req2 = preparePublic(g.o, g.index, later.before, later.committed, h)!;
  assert.deepEqual(JSON.parse(req2.messages[1].content).pages.map((p: { floor: number }) => p.floor), [8, 10]);
});

test("余波取消后紧接的换卷不重发，之后真正的新一段仍可整理", () => {
  const f = fixture();
  cancelPublic(f.o, f.issue()!);
  f.next("石叔带着小阮换车。");
  const { before, committed } = f.transition();
  before.macro.arcWave.tidalPhase = "aftermath";
  committed.arcWave.volumeNumber++;
  committed.volumeStartFloor = 8;
  committed.arcWave.tidalPhase = "seeding";
  assert.equal(preparePublic(f.o, f.index, before, committed), undefined);
  f.next("石叔陪小阮在车行等人。");
  assert.ok(f.issue());
});

test("旧档缺少卷首时不把所有旧卷当作本卷，所引用的真实文本必须已交付", () => {
  const f = fixture();
  const { before, committed } = f.transition();
  delete before.macro.volumeStartFloor;
  before.macro.arcWave.volumeNumber = 8;
  committed.arcWave.volumeNumber = 8;
  const ticket = preparePublic(f.o, f.index, before, committed)!;
  const packet = JSON.parse(ticket.messages[1].content);
  assert.equal(packet.fromFloor, 2);
  assert.deepEqual(packet.pages.map((p: { floor: number }) => p.floor), [2, 4, 6]);
});

// Known gap. Only the player changes their mind. Both assistant replies and
// the Sync evidence remain the same. Never fix this by forwarding all input.
test("独立玩家楼的改口在本地可读，当前公开整理无法分清改口和维持原约", () => {
  const yes = "“明早我陪你去考场。”";
  const no = "“我改主意了，明早你自己去吧。”";
  const trial = (reply: string) => {
    const f = fixture();
    f.next("小阮把路考表塞进了口袋。", undefined, undefined, yes);
    f.next("远处传来收车的铃声。", [], undefined, reply);
    const local = openScroll(f.o)!.pages;
    assert.equal(local.find(p => p.floor === 7)?.text, yes);
    const ticket = f.issue()!;
    assert.ok(ticket);
    assert.ok(!ticket.messages[1].content.includes(yes));
    const selected = local.find(p => p.floor === 9)?.text;
    assert.ok(selected);
    return { f, ticket, selected };
  };
  const keep = trial("“明早见。”");
  const withdraw = trial(no);
  assert.equal(withdraw.selected, no);
  assert.notEqual(keep.selected, no);
  assert.deepEqual(keep.ticket.messages, withdraw.ticket.messages);
  const { f, ticket } = withdraw;
  const proposal = { threads: [{ title: "去考场", names: [], changes: [
    { text: "陪考的约定撤回了。", sources: [{ floor: 7, quote: yes }, { floor: 9, quote: no }] },
  ] }] };
  assert.equal(acceptPublic(f.o, f.index, ticket, proposal), undefined);

  // A local page can also contain a direction or an unspoken draft. A quote
  // or a nested story tag does not by itself authorize its publication.
  const privateLine = "[这句留到下次] 我心里想的是 <game>" + no + "</game>，没说出口。";
  const aside = trial(privateLine + "<ooc>密注</ooc>");
  assert.ok(aside.selected.includes(no) && aside.selected.includes("这句留到下次"));
  assert.ok(!aside.selected.includes("密注"));
  assert.deepEqual(aside.ticket.messages, keep.ticket.messages);
});

test("独立玩家楼虽不作为引文，改写、隐藏或切换同文选本后也不能沿用历史和在途稿", () => {
  for (const action of ["edit", "hide", "swipe"]) {
    const f = fixture();
    const row = f.chat[3];
    row.mes = "“下次我来吧。”";
    row.swipes = [row.mes, row.mes];
    row.swipe_id = 0;
    const h = acceptPublic(f.o, f.index, f.issue()!, first)!;
    assert.ok(readPublic(f.o, f.index, h));
    f.next("石叔在门口等车。", ["石叔"]);
    const next = f.issue(h)!;
    assert.ok(next);
    if (action === "edit") row.mes = row.swipes[0] = "“下次我不来了。”";
    if (action === "hide") row.is_hidden = true;
    if (action === "swipe") row.swipe_id = 1;
    assert.equal(acceptPublic(f.o, f.index, next, { threads: [] }, h), undefined);
    assert.equal(readPublic(f.o, f.index, h), undefined);
  }
});
