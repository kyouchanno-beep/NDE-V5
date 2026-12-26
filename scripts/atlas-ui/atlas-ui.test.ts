import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { context } from "../agency-playtest/test-support";
import { probeBrowserScript } from "../agency-playtest/build-agency-playtest.mjs";
import { buildTwentyOne } from "../agency-twenty-one/build.mjs";
import { deriveAtlasUI } from "./build.mjs";
import { connections, initialFocus, storyGroups } from "./view";

const atlas = {
  names: ["帆船", "码头", "客人", "店主", "小店", "店"],
  scenes: [
    { floor: 2, names: ["店主", "客人", "小店"], quotes: ["店主在等客人。", "小店歇业。"] },
    { floor: 5, names: ["小店", "店", "客人"], quotes: ["客人拾起小店的钥匙。"] },
    { floor: 7, names: ["客人", "店主"], quotes: ["客人归还钥匙给店主。", "店主请客人吃茶。"] },
    { floor: 9, names: ["帆船", "码头"], quotes: ["帆船消失。", "码头依旧喧闹。"] },
  ],
};

test("最近只有孤点时优先打开确有交集的组合，孤点仍可查", () => {
  assert.equal(initialFocus(atlas), "客人");
  assert.deepEqual(connections(atlas, "帆船"), []);
  assert.deepEqual(storyGroups(atlas, "帆船"), [[{ names: ["帆船"], quote: "帆船消失。" }]]);
  assert.equal(initialFocus({ names: ["帆船", "码头"], scenes: atlas.scenes.slice(-1) }), "帆船");
});

test("线上的点沿可见片段排序，同楼合点，展开分别看段落，异段与焦点子串不连线", () => {
  assert.deepEqual(connections(atlas, "店主"), [["客人", [0, 2]]]);
  assert.deepEqual(connections(atlas, "小店"), [["客人", [1]]]);
  assert.deepEqual(storyGroups(atlas, "客人", "店主").flat().map(e => e.quote),
    ["店主在等客人。", "客人归还钥匙给店主。", "店主请客人吃茶。"]);
  assert.deepEqual(storyGroups(atlas, "").at(-1)?.map(e => e.names), [["帆船"], ["码头"]]);
});

test("故事脉络与筛选按楼折叠，保留楼内顺序与每个自然段各自的称呼", () => {
  const all = storyGroups(atlas, "");
  assert.equal(all.length, atlas.scenes.length);
  assert.deepEqual(all[0], [
    { names: ["店主", "客人"], quote: "店主在等客人。" },
    { names: ["小店"], quote: "小店歇业。" },
  ]);
  const filtered = storyGroups(atlas, "店主");
  assert.equal(filtered.length, 2);
  assert.deepEqual(filtered[0], [all[0][0]]);
  assert.deepEqual(filtered[1].map(e => e.quote), atlas.scenes[2].quotes);
});

test("独立脚本只替换绘卷界面，二十一稿 Init、Tick、Sync 与 D0 不变", async t => {
  const dir = mkdtempSync(join(tmpdir(), "nde-atlas-ui-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const files = await buildTwentyOne(dir);
  const read = (p: string) => JSON.parse(readFileSync(p, "utf8"));
  const base = read(files.twentyOneAtlas);
  const pkg = deriveAtlasUI(base);
  assert.notEqual(pkg.id, base.id);
  assert.equal(pkg.enabled, false);
  assert.throws(() => deriveAtlasUI(read(files.twentyOne)), /二十一稿绘卷/);
  assert.throws(() => deriveAtlasUI({ ...base, content: base.content.replace("var atlasStyle =", "var changed =") }));
  assert.ok(!pkg.content.includes("wa-sky"));
  const before = probeBrowserScript(base.content);
  const after = probeBrowserScript(pkg.content);
  assert.equal(after.spec.id, "v5-agency-21-atlas-ui");
  const ctx = context("我来还钥匙。", "店主请客人进门。", "小店歇业。", 2);
  const s = before.createDefaultState("test::test");
  const sends = (rt: typeof before) => JSON.stringify([
    rt.buildBrainInitPrompt(ctx, s), rt.buildBrainTickPrompt(ctx, s),
    rt.buildSyncPrompt(ctx, s), rt.compileAdvisoryCompass(s, { d0MaxPlotSparks: 2 }),
  ]);
  assert.equal(sends(after), sends(before));
});
