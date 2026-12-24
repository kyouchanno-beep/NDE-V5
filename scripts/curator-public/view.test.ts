import assert from "node:assert/strict";
import { test } from "node:test";
import { cinema } from "./sample";
import { sharedName } from "./view";

test("开映前不借用后文。无人名的改口仍有原文，单方邀请没有变成约定", () => {
  const [early] = cinema();
  assert.equal(early.throughFloor, 24);
  assert.equal(early.echo, undefined);
  assert.equal(sharedName(early.threads), "阿满");
  const [chairs, rain] = early.threads;
  assert.equal(sharedName([chairs, { ...rain, names: ["吴桐"] }]), undefined);
  assert.equal(chairs.changes.length, 3);
  const last = chairs.changes.at(-1)!;
  assert.match(last.text, /撤回邀请/);
  assert.match(last.sources.at(-1)!.quote, /我改主意了/);
  assert.ok(chairs.names.every(name => !last.sources.at(-1)!.quote.includes(name)));
  assert.ok(early.threads.every(t => t.changes.every(c => c.sources.every(s => s.floor <= 24))));
});

test("旧事从人和事两边可找回，近况各有出处，回响跨越前后两次整理", () => {
  const [early, late] = cinema();
  assert.equal(late.throughFloor, 44);
  assert.deepEqual(late.threads.map(t => t.names), [["林桥", "阿满"], ["阿满", "吴桐"]]);
  assert.equal(sharedName(late.threads), "阿满");
  for (const [i, thread] of late.threads.entries()) {
    assert.deepEqual(thread.changes.slice(0, -1), early.threads[i].changes);
    assert.ok(thread.changes.at(-1)!.sources.some(s => s.floor > 24));
  }
  assert.match(late.threads[1].changes.at(-1)!.text, /竹筛交给了吴桐/);
  assert.ok(late.echo);
  assert.deepEqual(late.echo.sources.map(s => s.floor), [2, 30, 42, 44]);
  assert.equal(late.echo.sources.at(-1)!.quote, "她一摊手，满满一把核。");
});
