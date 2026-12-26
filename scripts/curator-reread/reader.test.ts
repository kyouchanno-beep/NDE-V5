import assert from "node:assert/strict";
import { test } from "node:test";
import { cinema } from "../curator-public/sample";
import { instructions, prepareReread, type RereadDraft, type RereadInput } from "./reader";

// The observations in these tests are hand-written. No provider or host is called.
test("露台放映会经过两期公开整理，阿满坐回去那半寸才有了另一层意思", () => {
  const [first, later] = cinema();
  const current = { branch: "local-roof", revision: "first", reading: first };
  const early = prepareReread(() => current)!;
  assert.ok(early.sources.every(s => s.floor <= 24));
  current.reading = later;
  current.revision = "after";
  assert.equal(early.review({ discoveries: [] }), undefined);
  const run = prepareReread(() => current)!;
  const pick = (floor: number) => run.sources.find(s => s.floor === floor)!.id;
  const draft: RereadDraft = { discoveries: [{
    reading: "去年椅子上只有枇杷，阿满还在替电影下雨。今年最动人的是她坐下以后。别人把雨下早了，她离了椅子半寸，又笑着坐了回去。",
    support: [pick(2), pick(4), pick(20), pick(26), pick(30), pick(36), pick(38)],
    counter: [pick(8)],
    limit: "起初她还邀人一起配音，不能说她早就想把差事交出去，也不知道明年谁来。",
  }] };
  const result = run.review(JSON.stringify(draft))!;
  const note = result.discoveries[0];
  assert.equal(result.throughFloor, later.throughFloor);
  assert.deepEqual(note.support.map(s => s.floor), [2, 4, 20, 26, 30, 36, 38]);
  assert.equal(note.counter[0].floor, 8);
  assert.equal(note.limit, draft.discoveries[0].limit);
  assert.equal(note.support.at(-1)?.quote, later.threads[1].changes.at(-1)?.sources.at(-1)?.quote);
  assert.equal(run.review({ discoveries: [] }), undefined);
  assert.equal(run.read(), result);
  current.reading = first;
  assert.equal(run.read(), undefined);
});

function fixture() {
  const old = { floor: 2, quote: "周姨把阅览室的钥匙挂回了钩子。", backstage: "禁入材料" };
  return {
    branch: "private-branch", revision: "private-swipe",
    reading: {
      fromFloor: 2, throughFloor: 102, echo: { text: "旧感言" }, threads: [
        { title: "旧标题", names: ["隐藏的称呼"], changes: [
          { text: "旧解读", kind: "event", sources: [old] },
          { kind: "report", sources: [{ floor: 2, quote: "报童说图书馆要拆了。" }] },
        ] },
        { changes: [
          { kind: "revision", sources: [old, { floor: 102, quote: "馆员把钥匙递给周姨，等她开门。" }] },
        ] },
      ],
    },
  };
}
const hypothesis = {
  reading: "从归还钥匙到有人等她开门。",
  support: [1, 3], counter: [2], limit: "报童的话仍是传闻。",
};
const draft = { discoveries: [hypothesis] };

test("每处引文只读一次，同楼两句话各有出处，改口和转述标记保留，解释与本地身份都不出门", () => {
  const input = fixture();
  const untouched = structuredClone(input);
  const run = prepareReread(() => input)!;
  assert.equal(run.messages[0].content, instructions);
  assert.deepEqual(run.sources, [
    { id: 1, floor: 2, quote: "周姨把阅览室的钥匙挂回了钩子。", kinds: ["event", "revision"] },
    { id: 2, floor: 2, quote: "报童说图书馆要拆了。", kinds: ["report"] },
    { id: 3, floor: 102, quote: "馆员把钥匙递给周姨，等她开门。", kinds: ["revision"] },
  ]);
  assert.deepEqual(JSON.parse(run.messages[1].content), { fromFloor: 2, throughFloor: 102, sources: run.sources });
  assert.ok(Object.isFrozen(run.sources[0]) && Object.isFrozen(run.sources[0].kinds));
  assert.equal(run.review(draft)?.discoveries[0].counter[0].quote, "报童说图书馆要拆了。");
  assert.deepEqual(input, untouched);
});

test("可以没有发现。明确撤回后旧稿、材料和重试一起失效", () => {
  const run = prepareReread(fixture)!;
  assert.equal(run.read(), undefined);
  assert.deepEqual(run.review({ discoveries: [] }), { throughFloor: 102, discoveries: [] });
  run.revoke();
  assert.equal(run.read(), undefined);
  assert.deepEqual(run.sources, []);
  assert.deepEqual(run.messages, []);
  assert.equal(run.review(draft), undefined);
});

test("拒收借同楼冒名、同句自证、缺少解释边界、反证无出处和越出协议的回包", () => {
  const bad = [
    { support: [1, 2], counter: [] }, { support: [1, 1, 3] }, { support: [1, 102] },
    { support: [0, 3] }, { support: ["1", 3] }, { support: [1.5, 3] }, { support: [] },
    { counter: [1] }, { counter: [2, 2] }, { counter: [4] }, { counter: null },
    { reading: "" }, { limit: " " }, { fact: true },
  ].map(fields => ({ discoveries: [{ ...hypothesis, ...fields }] }));
  const inherited = Object.assign(Object.create(draft), { fact: true });
  for (const reply of [...bad, null, "{", {}, inherited, { ...draft, fact: true }, { discoveries: Array(1) }]) {
    const run = prepareReread(fixture)!;
    assert.equal(run.review(reply), undefined);
    assert.equal(run.review(draft), undefined);
    assert.equal(run.read(), undefined);
  }
});

test("越过时点或不能跨楼对读时不准备材料", () => {
  const input = fixture();
  const { reading } = input;
  assert.equal(prepareReread(() => undefined), undefined);
  assert.equal(prepareReread(() => ({ ...input, branch: "" })), undefined);
  assert.equal(prepareReread(() => ({ ...input, revision: " " })), undefined);
  for (const fields of [{ throughFloor: 101 }, { fromFloor: 3 }, { threads: [] }, { threads: [reading.threads[0]] }])
    assert.equal(prepareReread(() => ({ ...input, reading: { ...reading, ...fields } })), undefined);
  reading.threads[0].changes[0].kind = "私有标记";
  assert.equal(prepareReread(() => input), undefined);
});

test("换档、选本改变、仅追加、删改反证或无法复查，均拒收迟稿并撤下已读解释", () => {
  const changed = fixture();
  changed.reading.threads[0].changes[1].sources[0].quote = "报童说要拆的是隔壁的楼。";
  for (const next of [
    { ...fixture(), branch: "elsewhere" }, { ...fixture(), revision: "new-swipe" },
    { ...fixture(), reading: { ...fixture().reading, throughFloor: 104 } }, changed, undefined,
  ]) {
    let value: RereadInput | undefined = fixture();
    const late = prepareReread(() => value)!;
    const done = prepareReread(() => value)!;
    assert.ok(done.review(draft));
    value = next;
    assert.equal(late.review(draft), undefined);
    assert.equal(done.read(), undefined);
    value = fixture();
    assert.equal(done.read(), undefined);
  }
});
