import assert from "node:assert/strict";
import { test } from "node:test";
import { normalizeProseForTimelineGuard } from "../../nde-v5/harvester";
import { computeBranchSig } from "../../nde-v5/ledger";
import { createDefaultState } from "../../nde-v5/state";
import { openScroll } from "../curator-scroll/source";
import { collectAtlas, projectAtlas, type AtlasSession } from "../world-atlas/data";
import {
  acceptChronicle, isChronicleCurrent, prepareManualChronicle, projectPublicAtlas, publicScroll, readChronicle,
} from "./editor";

const left = "许渡请沈禾把工具送到门口。";
const right = "沈禾摸到一枚湿漉漉的铜纽扣。";
const macro = "[X9|船夫|蓝色|台词|没说的主意|藏格]";
function sample(block = macro) {
  const key = "canal";
  const state = createDefaultState(key);
  const prose = [left, block, right].join("\n");
  const chat: ReturnType<AtlasSession["host"]["getSTContext"]>["chat"] = [
    { is_user: true, mes: "我想先问问船夫，等下轮再说。" },
    { mes: "<game>" + prose + "</game>" },
  ];
  const o = {
    host: { getSTContext: () => ({ chat }) }, apiSettings: {}, state,
    resolveLiveChatIdentity: () => ({ bindingKey: key, isReliable: true, groupId: "" }),
  };
  state.micro.lastSyncedFloor = 1;
  state.micro.recentFacts.push({
    floor: 1, swipeId: 0, id: "log", source: "sync", certainty: "confirmed", epistemicType: "fact",
    fact: "不公开的场记", involvedEntities: ["许渡", "沈禾", "船夫", "藏格"],
    branchSig: computeBranchSig({
      floor: 1, swipeId: 0, chatBindingKey: key, proseAnchor: normalizeProseForTimelineGuard(prose),
    }),
  });
  const index = collectAtlas(o, undefined, 1)!;
  const raw = openScroll(o)!;
  return { o, index, chat, raw };
}

test("多字段标记原能通过正文双验，公开读本、图谱、请求和引文验收共用隔离范围", () => {
  const { o, index, raw } = sample();
  assert.ok(raw.pages[1].text.includes(macro));
  assert.ok(projectAtlas(o, raw, index).names.includes("船夫"));
  const clean = publicScroll(raw, o);
  assert.deepEqual(clean.pages, [
    { floor: 0, role: "gap", text: "" },
    { floor: 1, role: "assistant", text: left + "\n\n" + right },
  ]);
  assert.deepEqual(clean.segments.get(1), [left, right]);
  const atlas = projectPublicAtlas(o, raw, index);
  assert.deepEqual(atlas.names, ["许渡", "沈禾"]);
  assert.deepEqual(atlas.scenes[0].quotes, [left, right]);
  const ticket = prepareManualChronicle(o, index)!;
  const data = JSON.parse(ticket.messages[1].content);
  assert.deepEqual(data.pages, [{ floor: 1, names: atlas.names, passages: [left, right] }]);
  const proposed = (quote: string) => ({
    threads: [{ id: 0, title: "铜纽扣", names: ["沈禾"], changes: [
      { kind: "event", text: "她摸到一枚铜纽扣。", sources: [{ floor: 1, quote }] },
    ] }],
  });
  for (const quote of [macro, "船夫", left + "\n\n" + right, "我想先问问船夫"]) {
    const request = quote === macro ? ticket : prepareManualChronicle(o, index)!;
    assert.ok(request);
    assert.equal(acceptChronicle(o, index, request, proposed(quote)), undefined);
  }
  const history = acceptChronicle(o, index, prepareManualChronicle(o, index)!, proposed(right));
  assert.deepEqual(readChronicle(o, index, history)?.threads, proposed(right).threads);
});

test("多行、嵌套、内联、转义和空字段一起隔离，其他独立段落原样留下", () => {
  for (const block of [
    "门外有人。" + macro + "仍在说话。",
    "[完全不同的协议||旁白[内层]|没说的主意|藏格]",
    "[前缀\n船夫|蓝色|台词\n没说的主意\n藏格]",
    "[任意|船夫|[样式|文本]\n台词\n没说的主意|藏格]",
    "[任意|船夫|台词\\]\n没说的主意|藏格]",
    "\\[任意|船夫|台词\n没说的主意\n藏格]",
    "［别处｜船夫｜台词｜没说的主意｜藏格］",
    "【船夫|藏格】",
    "{船夫|藏格}",
    "|船夫|藏格|",
  ]) {
    const { raw, o, index } = sample(block);
    assert.ok(raw.pages[1].text.includes("藏格"));
    assert.deepEqual(publicScroll(raw, o).segments.get(1), [left, right], block);
    const ticket = prepareManualChronicle(o, index)!;
    assert.ok(ticket);
    assert.deepEqual(JSON.parse(ticket.messages[1].content).pages[0].passages, [left, right]);
    assert.ok(!JSON.stringify(projectPublicAtlas(o, raw, index)).includes("藏格"));
  }
});

test("未闭合的带字段容器保守略去尾部，无分隔符的普通括注保留", () => {
  for (const block of ["[船夫|藏格\n未完", "[船夫|藏格\n（括号未完]", "[船夫\n新行|藏格"]) {
    const { raw, o } = sample(block);
    assert.deepEqual(publicScroll(raw, o).segments.get(1), [left]);
  }
  const { raw, o } = sample("【门口】[忽然起风]");
  assert.equal(publicScroll(raw, o).pages[1].text, raw.pages[1].text);
});

test("只有多字段记录的末楼不发，受遮蔽的部分被改写也能撤下旧请求", () => {
  const { o, index, chat } = sample();
  const ticket = prepareManualChronicle(o, index)!;
  assert.ok(isChronicleCurrent(o, index, ticket));
  chat[1].mes = chat[1].mes!.replace("藏格", "内页");
  assert.equal(isChronicleCurrent(o, index, ticket), false);
  assert.equal(acceptChronicle(o, index, ticket, { threads: [] }), undefined);
  chat[1].mes = macro;
  assert.equal(prepareManualChronicle(o, index), undefined);
});

test("字段中嵌套的正文标签会先剥掉外围分隔符，公开层仍要对照选中原楼，另段可以用", () => {
  for (const record of [
    "[x|人名|台词|<game>没有说出口的密注</game>|藏格]",
    "[y|人名|台词|\n<game>没有说出口的密注</game>\n|藏格]",
    "<think>没有说出口的密注</think>\n[z|台词|<game>没有说出口的密注</game>|藏格]",
    "<think>没有说出口的密注</think>\n[z|台词|<game>没有说出口的<em>密注</em></game>|藏格]",
  ]) {
    const { o, index, chat } = sample();
    chat[0] = { mes: record };
    chat[1].mes = "<game>" + right + "</game>";
    const book = openScroll(o)!;
    assert.ok(book.pages[0].text.includes("密注"));
    assert.ok(!book.pages[0].text.includes("|"));
    const clean = publicScroll(book, o);
    assert.equal(clean.segments.has(0), false);
    assert.deepEqual(clean.segments.get(1), [right]);
    const ticket = prepareManualChronicle(o, index)!;
    assert.deepEqual(JSON.parse(ticket.messages[1].content).pages, [{ floor: 1, names: [], passages: [right] }]);
    chat[1].mes = record;
    assert.deepEqual(publicScroll(book, o).pages, []);
    assert.equal(isChronicleCurrent(o, index, ticket), false);
    assert.equal(prepareManualChronicle(o, index), undefined);
  }
});

test("相同的空行外观，整段正文可连续引用，遮蔽处必须分引，回响错引仅撤下回响", () => {
  const joined = left + "\n\n" + right;
  const opening = "楼梯口的外衣少了一枚纽扣。";
  const receipt = (quote: string) => ({ floor: 1, quote });
  const change = (quote: string) => ({ kind: "event", text: "门口的工具与纽扣。", sources: [receipt(quote)] });
  const output = {
    threads: [
      { id: 1, title: "门口的工具", names: ["许渡"], changes: [change(left)] },
      { id: 2, title: "一枚纽扣", names: ["沈禾"], changes: [change(right)] },
    ],
    links: [{ from: 1, to: 2, text: "送工具时摸到了纽扣。", sources: [receipt(left), receipt(right)] }],
    echo: { text: "这一句不能留下。", sources: [{ floor: 0, quote: opening }, receipt(joined)] },
  };
  for (const omitted of [false, true]) {
    const { o, chat, index } = sample(omitted ? macro : "");
    chat[0] = { mes: opening };
    const ticket = prepareManualChronicle(o, index)!;
    const page = JSON.parse(ticket.messages[1].content).pages[1];
    assert.deepEqual(page.passages, omitted ? [left, right] : [joined]);
    assert.ok(!("text" in page));
    assert.equal(publicScroll(openScroll(o)!, o).pages[1].text, joined);
    const h = acceptChronicle(o, index, ticket, JSON.stringify(output))!;
    assert.ok(h);
    const read = readChronicle(o, index, JSON.parse(JSON.stringify(h)))!;
    assert.deepEqual(read.threads, output.threads);
    assert.deepEqual(read.links, output.links);
    assert.deepEqual(read.echo, omitted ? undefined : output.echo);
    assert.equal(JSON.stringify(h).includes(output.echo.text), !omitted);
    if (!omitted) continue;

    const proposal = (result: unknown) => acceptChronicle(o, index, prepareManualChronicle(o, index)!, result);
    const split = { ...output, echo: { text: "两处都能查到。", sources: [receipt(left), receipt(right)] } };
    assert.deepEqual(readChronicle(o, index, proposal(split))?.echo, split.echo);
    const broken = structuredClone(output);
    broken.threads[0].changes[0] = change(joined);
    assert.equal(proposal(broken), undefined);
    const badLink = structuredClone(output);
    badLink.links[0].sources.push(receipt(joined));
    assert.equal(proposal(badLink), undefined);
  }
});
