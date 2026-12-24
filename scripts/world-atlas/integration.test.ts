import { after, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import vm from "node:vm";
import { context } from "../agency-playtest/test-support";
import { probeBrowserScript } from "../agency-playtest/build-agency-playtest.mjs";
import { openScroll } from "../curator-scroll/source";
import { stamp } from "../curator-world/runtime";
import { projectAtlas } from "./data";
import { buildAtlas, deriveAtlas } from "./build.mjs";

const dir = mkdtempSync(join(tmpdir(), "nde-atlas-"));
after(() => rmSync(dir, { recursive: true, force: true }));
const builds = await buildAtlas(dir);
const read = (file: string) => JSON.parse(readFileSync(file, "utf8"));
const seven = read(builds.seven), atlas = read(builds.atlas);
const rt = probeBrowserScript(atlas.content);

test("绘卷独立构建，示例不随酒馆打包，共用阅读器，锚点漂移拒绝打包", () => {
  assert.notEqual(seven.id, atlas.id);
  assert.equal(atlas.enabled, false);
  assert.equal(atlas.content.split("function extractCleanTurnProse(").length, 2);
  assert.ok(atlas.content.includes("curatorLiveSix.showAtlas(dialog, book, check, ui.orch)"));
  assert.ok(!seven.content.includes("recordAtlas("));
  assert.ok(!atlas.content.includes("海湾电台"));
  assert.ok(readFileSync(builds.demo, "utf8").includes("海湾电台"));
  assert.throws(() => deriveAtlas({ ...seven, content: seven.content.replace("this.state = reconciled.state;", "") }), /锚点/);
  assert.throws(() => deriveAtlas(read(builds.control)));
});

const prose = "贺秋把厂房借给小冯，自己去办开闸的手续。";
const move = "上游清淤队已经腾出旧仓";
const secret = "没人见过的猜测不能交给重编";
const story = `===【导演便签】===
卷名：春天
潮汐：退潮余波
当前主调：休息。
===【后台底牌与后手】===
①【题材底色与红线】：河口。
②【远景主轴与长期关系】：通航仍待复查。
③【当前中观一幕与选定局面】：众人在休息。
④【各方力场、热账与演化条件】：贺秋在等批复。
⑤【休眠闲笔仓】：无。
===【当期台前风向与引子】===
场域气压：开春。
关系与分寸：借用者要记得还。
世界重力：
- 暂无新切口`;

function hostApp(script: string) {
  const browser = vm.runInNewContext(script.replace("\n})();\n",
    "\nreturn { Orch:_NdeV5Orchestrator, createDefaultState, createDefaultApiSettings, rollbackToFloor };\n})();\n"),
    { console, URL, Headers, Response, setTimeout, clearTimeout, AbortController }, { timeout: 5000 });
  const ctx = context("我来还船。", prose, "河道待开。", 2);
  const chat = [{ mes: "逆水行舟。" }, { mes: ctx.latestUserText, is_user: true }, { mes: prose, swipe_id: 0 }];
  const s = browser.createDefaultState(ctx.chatBindingKey);
  s.macro.initialized = true;
  s.macro.lastBrainFloor = 0;
  const api = browser.createDefaultApiSettings();
  api.maxCallsPerMinute = 20;
  for (const role of ["brain", "sync"])
    api[role] = { ...api[role], provider: "openai", proxyMode: "direct", antiRefusalMode: "off",
      apiKey: "not-a-key", baseUrl: "https://offline.invalid/v1", model: role };
  const calls: {model: string; messages: unknown[]}[] = [];
  let reply = story;
  const metadata: Record<string, unknown> = {};
  const host = {
    getSTContext: () => ({ chat, name1: ctx.userName, chatMetadata: metadata }),
    fetchImpl: async (_: unknown, init: RequestInit) => {
      const request = JSON.parse(String(init.body));
      calls.push(request);
      return new Response(JSON.stringify({ choices: [{ message: { content: reply }, finish_reason: "stop" }] }),
        { headers: { "Content-Type": "application/json" } });
    },
  };
  const o = new browser.Orch(host);
  const live = { isReliable: true, chatId: ctx.chatId, bindingKey: ctx.chatBindingKey, groupId: "", lastFloor: 2 };
  Object.assign(o, { state: s, apiSettings: api, host,
    resolveLiveChatIdentity: () => live,
    ensureActiveChatSynced() {}, syncBridgeToTavern() {}, emit() {},
    harvestCurrentContext: async () => ctx,
    probeLiveChatTimeline: () => ({ lastFloor: ctx.lastFloor, latestAssistant: ctx.latestAssistantTurn }),
  });
  const run = o.runBrain.bind(o);
  // Do not run a second task from Sync in a test of the two individual responses.
  o.runBrain = async () => false;
  const sync = async (invalid = false) => {
    reply = invalid ? "invalid" : JSON.stringify({
      fact_line: ctx.latestAssistantTurn!.proseExcerpt, fact_involved: ["贺秋", "小冯", "未出场称呼"],
      fact_holders: ["贺秋"], fact_epistemic: "fact", next_stage_mode: "live_scene", d0_pick_ids: [],
      consumed_spark_ids: [], expired_spark_ids: [], intensity: "calm",
    });
    return o.runMicroSync(false);
  };
  const tick = async () => { reply = story; return run("brain_tick", false); };
  return { o, ctx, live, calls, chat, metadata, browser, sync, tick };
}

test("实际 Sync 采纳后入同一次存档，开图与还原不发请求，不复制入楼层快照，失败不推进", async () => {
  const app = hostApp(atlas.content);
  const { o, calls, chat, metadata, ctx, live } = app;
  assert.ok(await app.sync(), o.statusBanner);
  const view = () => projectAtlas(o, openScroll(o)!, o.state.worldAtlas);
  assert.deepEqual(new Set(view().names), new Set(["贺秋", "小冯"]));
  const index = structuredClone(o.state.worldAtlas);
  assert.equal(index.anchors.length, 1);
  assert.doesNotMatch(JSON.stringify(index), /贺秋|小冯|未出场称呼|借给/);
  assert.doesNotMatch(JSON.stringify(o.state.checkpoints), /worldAtlas/);
  assert.deepEqual(structuredClone((metadata.nde_v5_story_ecology as any).worldAtlas), index);
  o.state = app.browser.createDefaultState(ctx.chatBindingKey);
  o.loadStateFromChat();
  assert.deepEqual(structuredClone(o.state.worldAtlas), index);
  assert.equal(view().names.length, 2);
  const next = context("回去吧。", "小冯还在仓库那边。", "河道待开。", 4);
  chat.push({ is_user: true, mes: next.latestUserText }, { mes: next.latestAssistantTurn!.proseExcerpt });
  live.lastFloor = 4;
  Object.assign(ctx, next);
  assert.equal(await app.sync(true), false);
  assert.equal(o.state.micro.lastSyncedFloor, 2);
  assert.deepEqual(structuredClone(o.state.worldAtlas), index);
  assert.equal(view().scenes.length, 1);
  assert.deepEqual(calls.map(c => c.model), ["sync", "sync"]);
});

test("两包的实际请求相同。旧档只读仍成立的行动，旧推测和绘卷均不进新请求或台前", async () => {
  const requests = [];
  for (const pack of [seven, atlas]) {
    const { o, ctx, chat, calls, tick, sync } = hostApp(pack.content);
    assert.ok(await sync(), o.statusBanner);
    const before = rt.compileAdvisoryCompass(o.state).d0Text;
    const action = { id: "W1", floor: 2, kind: "move", authority: "npc",
      window: { source: "F2", quote: "厂房" }, actor: "贺秋", basis: "F2", quote: "厂房",
      development: move, effect: "行船的人多了一处卸货点", access: "凭交接单", condition: "泊位可用" };
    o.state.macro.curatorWorld = {
      binding: ctx.chatBindingKey, version: 1, floor: 2, prefix: stamp(chat, 2),
      entries: [action, { ...action, id: "W2", kind: "belief", authority: "open", development: secret }],
    };
    Object.defineProperty(o.state.macro, "curatorReview", { enumerable: false, configurable: true,
      get() { throw Error("禁止读取待核批次"); } });
    assert.equal(rt.compileAdvisoryCompass(o.state).d0Text, before);
    assert.ok(await tick(), o.statusBanner);
    assert.deepEqual(calls.map(c => c.model), ["sync", "brain"]);
    const wire = JSON.stringify(calls[1].messages);
    assert.ok(wire.includes(move) && wire.includes("用同一批人和条件另排一次"));
    for (const part of [secret, "worldAtlas", "世界推演已开启", "你负责世界推演", "海湾电台"])
      assert.ok(!wire.includes(part), part);
    assert.ok(!rt.compileAdvisoryCompass(o.state).d0Text.includes(move));
    assert.ok(!o.state.debugLogs.at(-1).userPromptPreview.includes(move));
    requests.push(calls.map(c => c.messages));
    chat[0].mes = "改写旧文。";
    assert.ok(await tick(), o.statusBanner);
    assert.equal(calls.length, 3);
    assert.ok(!JSON.stringify(calls[2].messages).includes(move));
  }
  assert.deepEqual(requests[0], requests[1]);
});
