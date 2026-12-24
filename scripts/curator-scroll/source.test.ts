import assert from "node:assert/strict";
import { test } from "node:test";
import { openScroll, type ScrollSession } from "./source";

type Chat = ReturnType<ScrollSession["host"]["getSTContext"]>["chat"];

function fixture(chat: Chat = [{ mes: "渡口开门了。" }, { is_user: true, mes: "等一等。" }]) {
  const id = { isReliable: true, groupId: "", bindingKey: "island::current" };
  const session = {
    apiSettings: { customProseTags: "", customStripTags: "" },
    state: { chatBindingKey: id.bindingKey },
    host: { getSTContext: () => ({ chat }) },
    resolveLiveChatIdentity: () => id,
  };
  return { session, id, chat };
}

test("只读至当前可见楼，原文区分玩家输入和合演，整楼无截尾", () => {
  const text = "旧时的夸口。".repeat(1500) + "末尾他又加了一句。";
  const { session, chat } = fixture([
    { mes: "<game>校门开了。</game>" },
    { mes: "我去看看。{{// 私注}}<ooc>私信</ooc>", is_user: true },
    { mes: "<audit>过稿</audit><game><content>" + text + "</content></game><summary>后记</summary>" },
  ]);
  const snapshot = structuredClone(chat);
  const book = openScroll(session)!;
  assert.equal(book.throughFloor, 2);
  assert.deepEqual(book.pages, [
    { floor: 0, role: "assistant", text: "校门开了。" },
    { floor: 1, role: "user", text: "我去看看。" },
    { floor: 2, role: "assistant", text },
  ]);
  assert.deepEqual(chat, snapshot);
  Object.defineProperty(chat, "2", { get() { throw Error("禁止尝试读取后来的正文"); } });
  const past = openScroll(session, 1)!;
  assert.deepEqual(past.pages, book.pages.slice(0, 2));
  assert.equal(past.isCurrent(), true);
  assert.deepEqual(openScroll(session, 0)?.pages, book.pages.slice(0, 1));
  for (const end of [-1, 1.2, 3, Infinity, NaN, null, "1"]) assert.equal(openScroll(session, end as number), null);
});

test("逐层核对真实选稿，不打开未选稿、系统行、后台提议或变量", () => {
  const swipes = ["旧", "<draft>里面的内稿</draft><game>他说了实话。</game>"];
  const forbidden = { get(): never { throw Error("不可读取"); } };
  Object.defineProperty(swipes, "0", forbidden);
  const { session } = fixture([
    Object.defineProperty({ is_system: true }, "mes", forbidden),
    Object.defineProperty({ extra: { type: "narrator_system" } }, "mes", forbidden),
    Object.defineProperty({ extra: { is_system: true } }, "mes", forbidden),
    Object.defineProperty({ is_hidden: true }, "mes", forbidden),
    { swipe_id: 1, swipes, mes: swipes[1], extra: Object.defineProperty({}, "reasoning", forbidden) },
  ]);
  Object.defineProperty(session.state, "macro", forbidden);
  const book = openScroll(session)!;
  assert.deepEqual(book.pages, [{ floor: 4, role: "assistant", text: "他说了实话。" }]);
  assert.equal(book.isCurrent(), true);
});

test("版本冲突、未闭合正文、纯摘要和修订标记只留缺页，不展示猜测或错误原因原文", () => {
  const { session } = fixture([
    { swipes: ["旧答"], mes: "尚未合并" },
    { swipes: ["仅有一份"], swipe_id: 2, mes: "未知" },
    { swipes: ["旧答", "新答"], mes: "旧答" },
    { mes: "<draft>内稿</draft><game><patch><find>储物箱</find></patch></game><summary>旧记录</summary>" },
    { mes: "先修正。<patch><replace>新版本</replace></patch>保留前文。" },
    { mes: "<wave_summary>转述</wave_summary>" },
    { mes: "<game>仍在生成" },
    { mes: "<game><span hidden>密信</span></game>" },
    { mes: "<div style='display:none'>私语</div>" },
    { mes: "<game>未闭合{{//密信</game>" },
    { mes: '{"notes":"structured"}' },
    { mes: "照旧。", swipe_id: -1 },
  ]);
  assert.deepEqual(openScroll(session)?.pages, session.host.getSTContext().chat.map((_, floor) =>
    ({ floor, role: "gap", text: "" })));
});

test("宿主采集和 Curator 双方都认的原文才可见，冲突不救回隐藏内容", () => {
  const { session } = fixture([
    { mes: "<scene>藏起来。</scene>", is_user: true },
    { mes: "<game><scene>也隐藏。</scene></game>" },
    { mes: "<audit>旧例<game>内稿。</game></audit><game>换稿。</game>" },
    { mes: "<game>喂！<internal_note>私语</internal_note>看这边。</game>" },
    { mes: "<game><strong>先走。</strong></game>" },
    { mes: "<note>预设指定</note><game>另一种</game>" },
  ]);
  session.apiSettings.customStripTags = "scene";
  session.apiSettings.customProseTags = "note";
  assert.deepEqual(openScroll(session)?.pages.map(p => p.text), ["", "", "", "喂！看这边。", "先走。", ""]);
});

test("不跨档借用，切档、删除、原地修改、换同文重抽、隐藏和配置变化使打开的绘卷失效", () => {
  for (const change of [
    ({ id }) => { id.groupId = "group"; },
    ({ id }) => { id.isReliable = false; },
    ({ id }) => { id.bindingKey = "elsewhere"; },
    ({ session }) => { session.state.chatBindingKey = ""; },
  ] as Array<(f: ReturnType<typeof fixture>) => void>) {
    const f = fixture();
    const book = openScroll(f.session)!;
    change(f);
    assert.equal(book.isCurrent(), false);
    assert.equal(openScroll(f.session), null);
  }
  for (const change of [
    ({ chat }) => { chat.pop(); },
    ({ chat }) => { chat[0].mes = "渡口已经打烊。"; },
    ({ chat }) => { chat[1].is_user = false; },
    ({ chat }) => { chat[0].is_system = true; },
    ({ chat }) => { chat[0].swipe_id = 1; },
    ({ chat }) => { chat[0].swipes![0] = "版本切换中"; },
    ({ session }) => { session.apiSettings.customStripTags = "note"; },
    ({ session }) => { session.host.getSTContext = () => { throw Error("no active chat"); }; },
  ] as Array<(f: ReturnType<typeof fixture>) => void>) {
    const f = fixture();
    const text = f.chat[0].mes!;
    Object.assign(f.chat[0], { swipe_id: 0, swipes: [text, text] });
    const book = openScroll(f.session)!;
    assert.equal(book.isCurrent(), true);
    change(f);
    assert.equal(book.isCurrent(), false);
  }
});
