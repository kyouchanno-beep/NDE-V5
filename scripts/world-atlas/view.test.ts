import assert from "node:assert/strict";
import { test } from "node:test";
import type { Atlas } from "./data";
import { mountAtlas, passages } from "./view";

test("菱形只打开两个称呼都在的自然段，不连同楼异段、包含的称呼或后来才有的索引", () => {
  const atlas: Atlas = {
    names: ["简宁", "小鹤", "鹤", "琴匠"],
    scenes: [
      { floor: 1, names: ["简宁"], quotes: ["简宁第一次看见小鹤。"] },
      { floor: 3, names: ["简宁", "小鹤"], quotes: ["简宁提笔。", "另一头，小鹤还在等。"] },
      { floor: 7, names: ["简宁", "小鹤", "琴匠"], quotes: ["简宁给小鹤留了信。", "琴匠告诉简宁，他该走了。"] },
      { floor: 9, names: ["小鹤", "鹤"], quotes: ["一幅小鹤的画。"] },
    ],
  };
  const before = structuredClone(atlas);
  assert.deepEqual(passages(atlas, "小鹤", "简宁").rows, [
    { floor: 7, names: ["简宁", "小鹤"], quotes: ["简宁给小鹤留了信。"] },
  ]);
  assert.deepEqual(passages(atlas, "小鹤").alongside, new Set(["简宁"]));
  assert.equal(passages(atlas, "小鹤").fresh.size, 0);
  assert.deepEqual(atlas, before);
});

test("同名片段按可见顺序原样保留，金色只表示最新片段里也有这两个称呼", () => {
  const atlas: Atlas = {
    names: ["阿宁", "安姨", "站长"],
    scenes: [
      { floor: 2, names: ["阿宁", "站长"], quotes: ["阿宁请站长代寄账本。"] },
      { floor: 4, names: ["阿宁", "安姨"], quotes: ["安姨只听说过阿宁。"] },
      { floor: 6, names: ["阿宁", "安姨"], quotes: ["安姨整理旧物，翻出另一位阿宁的信。"] },
    ],
  };
  const { rows, alongside, fresh } = passages(atlas, "阿宁");
  assert.deepEqual(rows, atlas.scenes);
  assert.deepEqual(alongside, new Set(["安姨", "站长"]));
  assert.deepEqual(fresh, new Set(["安姨"]));
  assert.deepEqual(passages(atlas, "安姨", "站长").rows, []);
});

test("会话过期或宿主消失时立即清空，既不读索引，也不重建画面", () => {
  let clean = 0;
  const container = { replaceChildren: () => clean++ } as unknown as HTMLElement;
  const unreadable = Object.defineProperty({}, "names", { get() { throw Error("不可读取"); } }) as Atlas;
  mountAtlas(container, unreadable, () => false);
  mountAtlas(container, unreadable, () => { throw Error("已关闭"); });
  assert.equal(clean, 2);
});
