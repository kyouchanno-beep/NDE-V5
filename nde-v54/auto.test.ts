import { test } from "node:test";
import assert from "node:assert/strict";
import { NdeV5Orchestrator, type RuntimeHost } from "./orchestrator";

function fixture() {
  const text = "他把借出的书带回了店里。";
  const ref = { index: 2, id: 10 };
  const draft = { ...ref, swipeId: 0, draft: { mes: text } };
  const row = { mes: text, swipe_id: 0, extra: { auto_rewrite_inplace: draft },
    swipe_info: [{ extra: { auto_rewrite_inplace: ref } }] };
  const data = { chatId: "book", name1: "客人", name2: "店主",
    chat: [{ mes: "欢迎。" }, { mes: "借的书呢？", is_user: true }, row],
    chatMetadata: {}, extensionSettings: {}, chatCompletionSettings: {} };
  const o = new NdeV5Orchestrator({ topWindow: {}, getSTContext: () => data,
    fetchImpl: assert.fail } as unknown as RuntimeHost);
  return { o, data, row, ref, draft, busy: () => (o as any).isHostGenerationBusy() };
}

test("自动重写已有当前末楼原稿事务时，让宿主先完成换页", t => {
  const {o, row, ref, draft, data, busy} = fixture();
  t.after(() => o.destroy());
  assert.equal(busy(), true);
  ref.id++;
  assert.equal(busy(), false, "别次重写的旧标记");
  ref.id--;
  row.swipe_id++;
  assert.equal(busy(), false, "改稿没有这个事务");
  row.swipe_id--;
  data.chat.unshift({ mes: "起初。" });
  assert.equal(busy(), false, "已经换层");
  data.chat.shift();
  draft.draft.mes += "原稿已改";
  assert.equal(busy(), false);
});

test("重写取消或未发生时，旧标记不堵住普通结算", t => {
  const {o,row,busy} = fixture();
  t.after(() => o.destroy());
  Reflect.deleteProperty(row.extra, "auto_rewrite_inplace");
  assert.equal(busy(), false);
});
