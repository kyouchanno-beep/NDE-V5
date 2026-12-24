import assert from "node:assert/strict";
import { test } from "node:test";
import { ensureScroll, openScroll, readingFloor, removeScroll } from "./view";

type Row = [id: string | null, top: number, bottom: number];
function viewport(rows: Row[], top = 50, bottom = 500) {
  const chat = {
    getBoundingClientRect: () => ({ top, bottom, width: 280 }),
    lastElementChild: null as unknown,
  };
  for (const [id, start, end] of rows) {
    chat.lastElementChild = {
      previousElementSibling: chat.lastElementChild,
      matches: (selector: string) => selector === ".mes[mesid]" && id !== null,
      getAttribute: (key: string) => key === "mesid" ? id : null,
      getBoundingClientRect: () => ({ top: start, bottom: end, height: end - start, width: 280 }),
    };
  }
  return {
    defaultView: { innerHeight: 400 },
    getElementById: (key: string) => key === "chat" ? chat : null,
  } as unknown as Document;
}

test("开卷从当前看到的旧楼往回读，尊重聊天区和窗口两重裁剪", () => {
  const rows: Row[] = [
    ["8", -100, 50], ["9", 50, 180], ["10", 180, 250],
    ["11", 250, 400], ["12", 400, 510], [null, 0, 400],
  ];
  assert.equal(readingFloor(viewport(rows)), 11);
  assert.equal(readingFloor(viewport(rows, 50, 250)), 10);
  assert.equal(readingFloor(viewport([["0", -500, 900]])), 0);
});

test("未装载、聊天移出视窗、不可见楼和不可确认的楼号都不默认翻到最新", () => {
  assert.equal(readingFloor({ getElementById: () => null } as unknown as Document), -1);
  assert.equal(readingFloor(viewport([])), -1);
  assert.equal(readingFloor(viewport([["7", -500, 48], ["8", 81, 81]])), -1);
  assert.equal(readingFloor(viewport([["7", 470, 700]], 470, 700)), -1);
  for (const id of ["", "-1", "12__", "0.5", "1e3", "9999999999999999999"]) {
    assert.equal(readingFloor(viewport([["7", 50, 200], [id, 200, 500]])), -1);
  }
});

test("无宿主文档或没有原生对话框支持，不触碰引擎", () => {
  for (const doc of [undefined, viewport([["1", 0, 500]])]) {
    let calls = 0;
    const ui = { doc, get orch() { calls++; throw Error("unexpected engine access"); } } as unknown as Parameters<typeof ensureScroll>[0];
    ensureScroll(ui);
    openScroll(ui);
    removeScroll(ui);
    assert.equal(calls, 0);
  }
});
