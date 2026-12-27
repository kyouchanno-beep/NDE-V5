import assert from "node:assert/strict";
import { test } from "node:test";
import { normalizeProseForTimelineGuard } from "../../nde-v5/harvester";
import { computeBranchSig } from "../../nde-v5/ledger";
import { applySyncResult, createDefaultState, mergeBrainPayload } from "../../nde-v5/state";
import { collectAtlas, type AtlasIndex, type AtlasSession } from "../world-atlas/data";
import { digest } from "./sources";
import {
  acceptChronicle, cancelChronicle, isChronicleCurrent, prepareChronicle, prepareManualChronicle,
  pruneChronicle, readChronicle, type ChronicleEdition, type ChronicleHistory, type ChronicleTicket,
} from "./editor";

// All prose, private fields and proposed editions in this file are fictional.
// The public pages and the changes to the short ledger use the real paths.
const prose = [
  "堤外有一盏引航灯。",
  "领料单写着“沈禾，又名小禾”。",
  "小禾替许渡补好船灯，灯芯却只剩一寸。",
  "伙计递来口信：“她想拿旧布换灯芯。你若肯赊，我来作保。”",
  "许渡递过值夜牌：“既然你要替我看灯，我就回家。”",
  "他又把牌揣了回去：“改送工具来？那我自己守。”",
  "你把工具交给小禾。她拆下自己的桌灯，把灯芯换到了许渡的船上。",
  "两名领料人一同来改错。掌柜划掉又名二字，把沈禾、小禾分开写了两行。",
];
const original = "“我替你看一晚灯。”";
const reversal = "“我改主意了，还是给你送工具吧。”";
const q = (floor: number) => ({ floor, quote: prose[floor / 2] });
const beforeNight: ChronicleEdition = {
  threads: [
    { id: 1, title: "一寸灯芯", names: ["沈禾", "小禾", "许渡", "伙计"], changes: [
      { kind: "event", text: "领料单上用两个称呼记了同一个人。", sources: [q(2)] },
      { kind: "event", text: "船灯补好了，灯芯却不够长。", sources: [q(4)] },
      { kind: "report", text: "伙计带来用旧布换灯芯的口信。", sources: [q(6)] },
      { kind: "pending", text: "伙计肯作保，是否肯赊还没有答复。", sources: [q(6)] },
    ] },
    { id: 2, title: "谁来值夜", names: ["许渡"], changes: [
      { kind: "reply", text: "许渡以为有人替他看灯，把牌递了过来。", sources: [q(8)] },
      { kind: "revision", text: "听见改送工具，许渡又收回牌子，打算自己守。", sources: [q(8), q(10)] },
    ] },
  ],
  aliases: [{ thread: 1, name: "沈禾", alias: "小禾", op: "link", sources: [q(2)] }],
};
const afterNight: ChronicleEdition = {
  threads: [
    { id: 1, title: "船上换了灯芯", names: ["许渡", "小禾"], changes: [
      { kind: "event", text: "工具送到了。小禾把桌灯灯芯换到许渡船上。", sources: [q(4), q(12)] },
    ] },
  ],
  links: [{ from: 2, to: 1, text: "送来的工具让小禾当场换了灯芯。", sources: [q(10), q(12)] }],
  echo: { text: "船上有了整根灯芯，小禾的桌灯却拆了。", sources: [q(4), q(12)] },
};

function fixture(player = reversal) {
  const id = { bindingKey: "private-binding", groupId: "", isReliable: true };
  const chat: ReturnType<AtlasSession["host"]["getSTContext"]>["chat"] = [{ mes: prose[0] }];
  const o = {
    host: { getSTContext: () => ({ chat }) }, apiSettings: { customProseTags: "", customStripTags: "" },
    state: createDefaultState(id.bindingKey), resolveLiveChatIdentity: () => id,
  };
  o.state.macro.backstageVault = "未演安排";
  o.state.macro.latestBrainNotes = "编剧意见";
  o.state.directives.push({ id: "wish", text: "场外愿望", enabled: true, createdAt: 0 });
  let index: AtlasIndex;
  function next(text: string, names = ["小禾"], user = "未说出口的心愿", uncertain = false, raw = text) {
    chat.push({ mes: user, is_user: true }, { mes: raw, swipe_id: 0 });
    const floor = chat.length - 1;
    const branchSig = computeBranchSig({
      chatBindingKey: id.bindingKey, floor, swipeId: 0, proseAnchor: normalizeProseForTimelineGuard(text),
    });
    o.state = applySyncResult(o.state, {
      fact_line: "场记猜测-" + floor, fact_involved: names, fact_holders: ["只在后台出现的人"],
      fact_certainty: uncertain ? "uncertain" : "confirmed", fact_evidence: "未经授权的证词",
      intensity: "calm", consumed_spark_ids: [], expired_spark_ids: [],
    }, floor, 0, 5, { branchSig }).state;
    index = collectAtlas(o, index, floor)!;
  }
  next(prose[1], ["沈禾", "小禾"], undefined, false,
    "<think>幕后的猜想</think><game>" + prose[1] + "</game><summary>未核对的摘要</summary>");
  next(prose[2], ["小禾", "许渡", "未登场的称呼"]);
  next(prose[3], ["伙计", "掌柜"], undefined, true);
  next(prose[4], ["许渡"], original);
  next(prose[5], [], player);

  function transition() {
    const before = structuredClone(o.state);
    before.macro.lastBrainFloor = chat.length - 3;
    before.macro.initialized = true;
    before.macro.arcWave.tidalPhase = "peak";
    const committed = structuredClone(before.macro);
    committed.lastBrainFloor = chat.length - 1;
    committed.arcWave.tidalPhase = "aftermath";
    return { before, committed };
  }
  function auto(history?: ChronicleHistory) {
    const { before, committed } = transition();
    return prepareChronicle(o, index, before, committed, history);
  }
  const manual = (history?: ChronicleHistory) => prepareManualChronicle(o, index, history);
  const accept = (ticket: ChronicleTicket, result: unknown, history?: ChronicleHistory) =>
    acceptChronicle(o, index, ticket, result, history);
  const read = (history: ChronicleHistory, throughFloor?: number) => readChronicle(o, index, history, throughFloor);
  return { o, id, chat, next, auto, manual, accept, read, transition, get index() { return index; } };
}

test("取完整公开正文，保留无名改口与疑点内的作保，拒带出所有玩家楼和后台解释", () => {
  const f = fixture();
  const raw = structuredClone(f.o.state);
  const ticket = f.auto()!;
  assert.ok(ticket && isChronicleCurrent(f.o, f.index, ticket));
  const content = ticket.messages[1].content;
  const { pages } = JSON.parse(content);
  assert.deepEqual(pages.map((x: { passages: string[] }) => x.passages), prose.slice(0, 6).map(text => [text]));
  assert.deepEqual(pages[3].names, []);
  assert.deepEqual(pages[5].names, []);
  assert.deepEqual(pages[2].names, ["小禾", "许渡"]);
  for (const secret of [original, reversal, "未说出口", "private-binding", "场记猜测", "未登场的称呼",
    "未经授权的证词", "只在后台出现的人", "未核对的摘要", "幕后的猜想", "未演安排", "场外愿望", "编剧意见"]) {
    assert.ok(!content.includes(secret), secret);
  }
  const h = f.accept(ticket, JSON.stringify(beforeNight))!;
  assert.ok(h);
  assert.ok(!JSON.stringify(h).includes(prose[3]));
  assert.deepEqual(f.read(JSON.parse(JSON.stringify(h))), { ...beforeNight, fromFloor: 0, throughFloor: 10 });
  assert.deepEqual(f.o.state, raw);
  assert.equal(f.accept(ticket, beforeNight), undefined);
  assert.equal(isChronicleCurrent(f.o, f.index, ticket), false);
});

test("相同正文不能替玩家确认撤回或履约，拟稿、引号、正文标签和场外指令都不授权", () => {
  const unchanged = fixture("“明天见。”");
  const changed = fixture();
  const draft = fixture("场外备忘 <game>" + reversal + "</game> 只是想想，<ooc>留到下次</ooc>");
  const req = changed.manual()!;
  assert.deepEqual(req.messages, unchanged.manual()?.messages);
  assert.deepEqual(req.messages, draft.manual()?.messages);
  const unsupported = structuredClone(beforeNight);
  unsupported.threads[1].changes[1].sources = [{ floor: 7, quote: original }, { floor: 9, quote: reversal }];
  assert.equal(changed.accept(req, unsupported), undefined);
  const attributed = structuredClone(beforeNight);
  Object.assign(attributed.threads[1].changes[0], { kind: "player" });
  assert.equal(changed.accept(changed.manual()!, attributed), undefined);
  const h = changed.accept(changed.manual()!, beforeNight)!;
  assert.equal(changed.read(h)?.threads[1].changes[0].kind, "reply");
});

test("保留尚未成交的小事，改送工具带来交汇与回响，后来的同名纠正撤下本线别名", () => {
  const f = fixture();
  const first = f.accept(f.auto()!, beforeNight)!;
  f.next(prose[6], ["许渡", "小禾"]);
  const next = f.manual(first)!;
  const data = JSON.parse(next.messages[1].content);
  assert.deepEqual(data.pages, [{ floor: 12, names: ["许渡", "小禾"], passages: [prose[6]] }]);
  assert.deepEqual(data.previous, f.read(first));
  const second = f.accept(next, afterNight, first)!;
  const crossing = f.read(second)!;
  assert.equal(crossing.threads.length, 2);
  assert.equal(crossing.threads[0].changes.at(-2)?.kind, "pending");
  assert.equal(crossing.threads[0].changes.at(-1)?.sources.at(-1)?.floor, 12);
  assert.deepEqual(crossing.links, afterNight.links);
  assert.deepEqual(crossing.echo, afterNight.echo);
  assert.deepEqual(crossing.aliases, beforeNight.aliases);
  assert.deepEqual(f.read(second, 10), { ...beforeNight, fromFloor: 0, throughFloor: 10 });
  assert.equal(f.read(second, 9), undefined);
  f.next(prose[7], ["小禾", "沈禾"]);
  const change: ChronicleEdition = {
    threads: [{ id: 1, title: "领料单的两行", names: ["沈禾", "小禾"], changes: [
      { kind: "revision", text: "掌柜改正了领料单，这两个名字各有主人。", sources: [q(2), q(14)] },
    ] }],
    aliases: [{ thread: 1, name: "小禾", alias: "沈禾", op: "unlink", sources: [q(14)] }],
  };
  const third = f.accept(f.manual(second)!, change, second)!;
  assert.ok(third);
  assert.deepEqual(f.read(third)?.aliases, []);
  assert.equal(f.read(third)?.echo, undefined);
  assert.deepEqual(f.read(third, 12)?.aliases, beforeNight.aliases);
  assert.equal(f.read(third, 12)?.echo, undefined);
  f.chat.splice(13);
  assert.deepEqual(f.read(third), crossing);
  assert.deepEqual(pruneChronicle(f.o, f.index, third), second);
});

test("只在公开引文内核对称呼与身份，证据不全、代词或同段不能自动合并同名异人", () => {
  const f = fixture();
  const errors: Array<(e: ChronicleEdition) => void> = [
    e => { e.threads[0].names.push("未登场的称呼"); },
    e => { e.threads[0].changes[0].sources = [q(0)]; },
    e => { e.aliases![0].alias = "禾"; e.threads[0].names.push("禾"); e.aliases![0].sources[0].quote = "沈禾"; },
    e => { e.aliases![0].alias = "沈禾"; },
    e => { e.aliases![0].op = "unlink"; },
    e => { e.aliases![0].thread = 2; },
    e => { e.aliases![0].sources = [{ floor: 2, quote: "沈禾" }, { floor: 4, quote: "小禾" }]; },
    e => { e.threads[1].changes[1].sources = [q(10)]; },
    e => { e.threads[1].changes[1].sources = [q(10), q(10)]; },
    e => { e.threads[1].changes[1].sources = [q(10), { floor: 10, quote: "牌" }]; },
    e => { e.threads[1].id = 1; },
    e => { e.links = [{ from: 1, to: 2, text: "来自两条线", sources: [q(2), q(4)] }]; },
    e => { e.links = [{ from: 1, to: 42, text: "未知线", sources: [q(2), q(8)] }]; },
    e => { e.echo = { text: "结构残缺", sources: [{ floor: 2, quote: "" }] }; },
  ];
  for (const mutate of errors) {
    const e = structuredClone(beforeNight);
    mutate(e);
    assert.equal(f.accept(f.manual()!, e), undefined, String(mutate));
  }
  f.next("另一个许渡也住在河边。", ["许渡"]);
  const separate = structuredClone(beforeNight);
  separate.threads.push({ id: 3, title: "另一个住户", names: ["许渡"], changes: [
    { kind: "event", text: "同名的另一人住在河边。", sources: [{ floor: 12, quote: f.chat[12].mes! }] },
  ] });
  const h = f.accept(f.manual()!, separate)!;
  assert.deepEqual(f.read(h)?.threads.filter(t => t.names.includes("许渡")).map(t => t.id), [1, 2, 3]);
  assert.equal(f.read(h)?.links, undefined);
});

test("界面阅读无副作用，重编本身不触发，手动取消、重试或成功不抹掉自动去重", () => {
  const f = fixture();
  const { before, committed } = f.transition();
  committed.arcWave.tidalPhase = "rising";
  assert.equal(prepareChronicle(f.o, f.index, before, committed), undefined);
  committed.arcWave.tidalPhase = "aftermath";
  before.chatSessionId = "new";
  assert.equal(prepareChronicle(f.o, f.index, before, committed), undefined);
  const ticket = f.auto()!;
  assert.ok(ticket);
  assert.equal(f.manual(), undefined);
  assert.equal(f.auto(), undefined);
  cancelChronicle(f.o, ticket);
  assert.equal(f.accept(ticket, beforeNight), undefined);
  assert.equal(f.auto(), undefined);
  const retry = f.manual()!;
  assert.deepEqual(retry.messages, ticket.messages);
  cancelChronicle(f.o, retry);
  assert.equal(f.auto(), undefined);
  const quiet = f.accept(f.manual()!, { threads: [] })!;
  assert.deepEqual(f.read(quiet), { threads: [], fromFloor: 0, throughFloor: 10 });
  assert.equal(f.manual(quiet), undefined);
  f.next(prose[6]);
  const transition = f.transition();
  transition.before.macro.arcWave.tidalPhase = "aftermath";
  transition.committed.arcWave.tidalPhase = "seeding";
  transition.committed.arcWave.volumeNumber++;
  transition.committed.volumeStartFloor = 12;
  assert.equal(prepareChronicle(f.o, f.index, transition.before, transition.committed, quiet), undefined);
  f.next(prose[7]);
  const later = f.auto(quiet)!;
  assert.deepEqual(JSON.parse(later.messages[1].content).pages.map((p: {floor: number}) => p.floor), [12, 14]);
  assert.equal(f.accept(later, { threads: [] }, quiet)?.batches.length, 2);
});

test("旧档只从可核验的卷起步，失败后跨卷保留未读区间，旧原句也不能越过交付范围", () => {
  const f = fixture();
  f.o.state.macro.volumeStartFloor = 6;
  const bounded = f.auto()!;
  assert.equal(bounded.fromFloor, 6);
  assert.ok(!bounded.messages[1].content.includes(prose[1]));
  assert.equal(f.accept(bounded, beforeNight), undefined);
  f.next(prose[6]);
  f.o.state.macro.volumeStartFloor = 12;
  const retry = f.manual()!;
  assert.equal(retry.fromFloor, 6);
  const h = f.accept(retry, { threads: [] })!;
  assert.equal(f.read(h)?.fromFloor, 6);
  const g = fixture();
  delete g.o.state.macro.volumeStartFloor;
  g.o.state.macro.arcWave.volumeNumber = 5;
  assert.equal(g.manual()?.fromFloor, 2);
});

test("旧摘录仅按原句复用，续接须引本线旧文，每笔新读都须有新增依据", () => {
  const f = fixture();
  const first = f.accept(f.auto()!, beforeNight)!;
  f.next(prose[6]);
  for (const source of [q(0), q(10), { floor: 4, quote: "小禾替许渡补好船灯" }, { floor: 7, quote: original }]) {
    const proposal = structuredClone(afterNight);
    proposal.threads[0].changes[0].sources[0] = source;
    assert.equal(f.accept(f.manual(first)!, proposal, first), undefined);
  }
  const onlyPrior = structuredClone(afterNight);
  onlyPrior.threads[0].changes[0].sources = [q(4)];
  assert.equal(f.accept(f.manual(first)!, onlyPrior, first), undefined);
  assert.deepEqual(f.read(first)?.threads, beforeNight.threads);
});

test("错一处则不推进整批，旧稿保留；重复原文要引足上下文才能确定位置", () => {
  const f = fixture();
  const first = f.accept(f.manual()!, beforeNight)!;
  f.next(prose[6]);
  const bad = structuredClone(afterNight);
  bad.threads.push({ id: 9, title: "交易完成", names: ["伙计"], changes: [
    { kind: "event", text: "交易已经结束。", sources: [{ floor: 12, quote: "伙计收了布。" }] },
  ] });
  for (const output of [bad, "{}", false, { threads: [], echo: afterNight.echo },
    { threads: null }, { threads: [null] }, { threads: [], links: {} }, '{"threads":[']) {
    const ticket = f.manual(first)!;
    assert.ok(ticket);
    assert.equal(f.accept(ticket, output, first), undefined);
    assert.equal(f.read(first)?.throughFloor, 10);
  }
  f.next("门口有人说好。许渡也说好。", ["许渡"]);
  const sameWords = { threads: [{ id: 9, title: "两声好", names: [],
    changes: [{ kind: "report", text: "许渡说好。", sources: [{ floor: 14, quote: "说好。" }] }] }] };
  assert.equal(f.accept(f.manual(first)!, sameWords, first), undefined);
  sameWords.threads[0].changes[0].sources[0].quote = "许渡也说好。";
  assert.equal(f.accept(f.manual(first)!, sameWords, first)?.batches.length, 2);
});

test("新消息只追加时可作为旧时点入藏，不能用尚未送出的来源，玩家尚在等回复时回响静置", () => {
  const f = fixture();
  const first = f.accept(f.auto()!, beforeNight)!;
  f.next(prose[6]);
  const ticket = f.manual(first)!;
  assert.ok(isChronicleCurrent(f.o, f.index, ticket, first));
  f.chat.push({ is_user: true, mes: "我还有一件事。" });
  assert.equal(isChronicleCurrent(f.o, f.index, ticket, first), false);
  const accepted = f.accept(ticket, afterNight, first)!;
  assert.equal(f.read(accepted)?.throughFloor, 12);
  assert.equal(f.read(accepted)?.echo, undefined);
  assert.equal(f.manual(accepted), undefined);
  f.chat.pop();
  assert.deepEqual(f.read(accepted)?.echo, afterNight.echo);
  const g = fixture();
  const pending = g.manual()!;
  g.next(prose[6]);
  const future = structuredClone(beforeNight);
  future.threads[0].changes[0].sources.push(q(12));
  assert.equal(g.accept(pending, future), undefined);
});

test("更改正文、独立用户楼、选本、读取设置、身份、后台勘误同时撤回在途和已收录的依赖", () => {
  type Fixture = ReturnType<typeof fixture>;
  const changes: Array<(f: Fixture) => void> = [
    f => { f.chat[4].mes += "还补了一句。"; },
    f => { f.chat[9].mes = "另一种回应。"; },
    f => { f.chat[9].is_hidden = true; },
    f => { f.chat[9].swipes = [reversal, reversal]; f.chat[9].swipe_id = 1; },
    f => { f.chat[4].swipes = [prose[2], prose[2]]; f.chat[4].swipe_id = 1; },
    f => { f.chat[4].extra = { is_system: true }; },
    f => { f.chat.splice(9); },
    f => { f.id.groupId = "group"; },
    f => { f.id.isReliable = false; },
    f => { f.id.bindingKey = "other"; },
    f => { f.id.bindingKey = f.o.state.chatBindingKey = "new"; },
    f => { f.o.state.chatSessionId = "new"; },
    f => { f.o.apiSettings.customProseTags = "story"; },
    f => { f.o.apiSettings.customStripTags = "content"; },
    f => { f.o.state.micro.recentFacts[1].supersededById = "replacement"; },
    f => { f.o.state.micro.recentFacts[1].certainty = "uncertain"; },
    f => { f.o.state.micro.recentFacts[2].fact = "前一条有误"; },
    f => { f.o.state.micro.unverifiedSwipeFloor = f.chat.length - 1; },
  ];
  for (const change of changes) {
    const f = fixture();
    const first = f.accept(f.manual()!, beforeNight)!;
    f.next(prose[6]);
    const pending = f.manual(first)!;
    assert.ok(isChronicleCurrent(f.o, f.index, pending, first));
    change(f);
    assert.equal(f.read(first), undefined, String(change));
    assert.equal(isChronicleCurrent(f.o, f.index, pending, first), false, String(change));
    assert.equal(f.accept(pending, afterNight, first), undefined, String(change));
  }
});

test("真实 Brain 更正可以保留记录 id 和称呼，仍使旧稿和后来的依赖失效", () => {
  const f = fixture();
  const first = f.accept(f.auto()!, beforeNight)!;
  f.next(prose[6]);
  const proposed = f.manual(first)!;
  const prior = f.o.state.micro.recentFacts[0];
  const corrected = mergeBrainPayload(f.o.state, {
    fact_corrections: [{ id: prior.id, fact: "更正原有的领料记录" }],
  }, 12, false);
  assert.ok(corrected.accepted);
  f.o.state = corrected.state;
  const current = f.o.state.micro.recentFacts[0];
  assert.equal(current.id, prior.id);
  assert.deepEqual(current.involvedEntities, prior.involvedEntities);
  assert.notEqual(current.fact, prior.fact);
  assert.equal(f.read(first), undefined);
  assert.equal(f.accept(proposed, afterNight, first), undefined);
  const pruned = pruneChronicle(f.o, f.index, first)!;
  assert.deepEqual(pruned.batches, []);
  const newTicket = f.manual(pruned)!;
  assert.equal(newTicket.fromFloor, 0);
  assert.ok(!newTicket.messages[1].content.includes(current.fact));
});

test("历史篡改、交付票据变化、会话实例不符和过期回包都不能覆盖已有结果", () => {
  const f = fixture();
  const first = f.accept(f.auto()!, beforeNight)!;
  f.next(prose[6]);
  const edited = f.manual(first)!;
  edited.messages[1].content = "{}";
  assert.equal(f.accept(edited, afterNight, first), undefined);
  const other = f.manual(first)!;
  assert.equal(acceptChronicle({ ...f.o }, f.index, other, afterNight, first), undefined);
  const corrupt = structuredClone(first);
  corrupt.batches[0].edition.threads[0].title = "另一个解释";
  assert.equal(f.read(corrupt), undefined);
  assert.equal(f.accept(other, afterNight, corrupt), undefined);
  const valid = f.accept(f.manual(first)!, afterNight, first)!;
  valid.batches[1].edition.threads[0].changes[0].sources[0].start = 99_999;
  assert.equal(f.read(valid)?.throughFloor, 10);
  assert.deepEqual(pruneChronicle(f.o, f.index, valid), first);
});

test("读至 F 不接触后文，短账轮换不会静默吞掉此前的撤回", () => {
  const f = fixture();
  const first = f.accept(f.auto()!, beforeNight)!;
  for (let i = 0; i < 64; i++) f.next("小禾送来第" + i + "卷线。");
  assert.ok(!f.o.state.micro.recentFacts.some(r => r.floor === 10));
  assert.deepEqual(f.read(first, 10)?.threads, beforeNight.threads);
  assert.deepEqual(f.read(first)?.threads, beforeNight.threads);
  const ticket = f.manual(first)!;
  assert.equal(ticket.fromFloor, 11);
  assert.equal(JSON.parse(ticket.messages[1].content).pages.length, 64);
  assert.ok(ticket.messages[1].content.includes(prose[5]));
  const h = f.accept(ticket, { threads: [] }, first)!;
  assert.equal(f.read(h)?.throughFloor, 138);
  Object.defineProperty(f.chat, "12", { get() { throw Error("越过可见楼层"); } });
  assert.equal(f.read(h, 10)?.throughFloor, 10);
  assert.equal(f.read(h, -1), undefined);
  assert.equal(f.read(h, 10.5), undefined);
});

test("最早一条存疑场记改成编剧来源，不能误作短账轮换，编剧解读不给新整理", () => {
  for (const source of ["sync", "catchup"] as const) {
    const f = fixture();
    const oldest = f.o.state.micro.recentFacts[0];
    assert.equal(oldest.floor, 2);
    oldest.source = source;
    oldest.certainty = "uncertain";
    const first = f.accept(f.manual()!, beforeNight)!;
    assert.ok(f.read(first));
    f.next(prose[6]);
    const pending = f.manual(first)!;
    assert.ok(isChronicleCurrent(f.o, f.index, pending, first));
    Object.assign(f.o.state.micro.recentFacts[0], {
      source: "brain", certainty: "confirmed", fact: "改后只供后台判断", involvedEntities: ["沈禾", "未公开的身份"],
    });
    assert.equal(f.read(first), undefined);
    assert.equal(isChronicleCurrent(f.o, f.index, pending, first), false);
    assert.equal(f.accept(pending, afterNight, first), undefined);
    const pruned = pruneChronicle(f.o, f.index, first)!;
    assert.deepEqual(pruned.batches, []);
    const retry = f.manual(pruned)!;
    const message = retry.messages[1].content;
    assert.ok(!message.includes("改后只供后台判断") && !message.includes("未公开的身份"));
    assert.deepEqual(JSON.parse(message).pages[1], { floor: 2, names: [], passages: [prose[1]] });
  }
});

test("新回响的独立引文有误就全撤，正文、交点和旧别名完整保存，回滚恢复当时的有效回响", () => {
  const f = fixture();
  const opening: ChronicleEdition = {
    ...beforeNight, echo: { text: "许渡的值夜牌又回到了手里。", sources: [q(8), q(10)] },
  };
  const first = f.accept(f.auto()!, opening)!;
  assert.deepEqual(f.read(first)?.echo, opening.echo);
  f.next(prose[6], ["许渡", "小禾"]);
  const badEcho = "本期错误回响";
  let retained: ChronicleHistory | undefined;
  for (const sources of [
    [q(12)], [q(12), q(12)], [q(2), q(4)], [q(4), { floor: 12, quote: "不存在的灯。" }],
    [q(12), q(14)], [q(12), { floor: 9, quote: reversal }], [q(12), q(0)],
  ]) {
    const proposed = { ...afterNight, echo: { text: badEcho, sources } };
    const ticket = f.manual(first)!;
    retained = f.accept(ticket, proposed, first)!;
    assert.ok(retained);
    assert.equal(retained.batches.at(-1)?.edition.echo, undefined);
    assert.ok(!JSON.stringify(retained).includes(badEcho));
    const read = f.read(JSON.parse(JSON.stringify(retained)))!;
    assert.equal(read.echo, undefined);
    assert.equal(read.throughFloor, 12);
    assert.deepEqual(read.threads[0].changes.at(-1), afterNight.threads[0].changes[0]);
    assert.deepEqual(read.links, afterNight.links);
    assert.deepEqual(read.aliases, opening.aliases);
    assert.equal(f.accept(ticket, afterNight, first), undefined);
  }
  f.next(prose[7]);
  const next = f.manual(retained)!;
  assert.ok(!next.messages[1].content.includes(badEcho));
  assert.ok(!next.messages[1].content.includes(opening.echo!.text));
  assert.ok(next.messages[1].content.includes(afterNight.links![0].text));
  cancelChronicle(f.o, next);
  f.chat.splice(11);
  assert.deepEqual(pruneChronicle(f.o, f.index, retained!), first);
  assert.deepEqual(f.read(retained!)?.echo, opening.echo);
});

test("回响验收不放宽跨线、身份撤销和改口，旧档内部引文不符仍撤下受影响批次", () => {
  const f = fixture();
  const first = f.accept(f.auto()!, beforeNight)!;
  f.next(prose[6], ["许渡", "小禾"]);
  const issue = (output: ChronicleEdition) => f.accept(f.manual(first)!, output, first);
  for (const mutate of [
    (e: ChronicleEdition) => { e.links![0].sources[0] = q(2); },
    (e: ChronicleEdition) => { e.aliases = [{ ...beforeNight.aliases![0], op: "unlink", sources: [q(0)] }]; },
    (e: ChronicleEdition) => { e.threads[0].changes[0] = { kind: "revision", text: "误认改口", sources: [q(12)] }; },
  ]) {
    const proposed = structuredClone(afterNight);
    proposed.echo!.sources = [q(12)];
    mutate(proposed);
    assert.equal(issue(proposed), undefined);
  }
  const valid = issue(afterNight)!;
  assert.deepEqual(f.read(valid)?.echo, afterNight.echo);
  valid.batches[1].edition.echo!.sources.pop();
  assert.deepEqual(pruneChronicle(f.o, f.index, valid), first);
  // Exercise strict archive validation independently of the change detector.
  const { seal, ...body } = valid.batches[1];
  valid.batches[1].seal = digest([first.batches[0].seal, body]);
  assert.notEqual(seal, valid.batches[1].seal);
  assert.deepEqual(pruneChronicle(f.o, f.index, valid), first);
  assert.equal(f.read(valid)?.throughFloor, 10);
});
