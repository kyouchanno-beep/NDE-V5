import assert from "node:assert/strict";
import { after, test } from "node:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import vm from "node:vm";
import type { NdeV5State as State, HarvestedContext } from "../../nde-v5/types";
import { context, merge } from "../agency-playtest/test-support";
import { probeBrowserScript } from "../agency-playtest/build-agency-playtest.mjs";
import { replaceExactOnce } from "../composition-playtest/transforms.mjs";
import { buildSeventeen, deriveSeventeen } from "./build.mjs";

const dir = mkdtempSync(join(tmpdir(), "nde-seventeen-"));
after(() => rmSync(dir, { force: true, recursive: true }));
const files = await buildSeventeen(dir);
function load(file: string) {
  const pack = JSON.parse(readFileSync(file, "utf8"));
  const source = replaceExactOnce(pack.content, "\n})();\n",
    "\nreturn {Engine:_NdeV5Orchestrator,saveFloorCheckpoint,rollbackToFloor};\n})();\n", "test");
  const api = vm.runInNewContext(source, { console, setTimeout, clearTimeout, AbortController, URL, Response, Headers },
    { timeout: 5000 });
  return { pack, rt: probeBrowserScript(pack.content), api };
}
const both = [load(files.seventeen), load(files.seventeenAtlas)];
const previous = load(files.sixteen);
type Version = typeof previous;
type Turn = HarvestedContext & { replyInputFloors: number[] };
function turn(floor: number, user: string, reply: string, prior?: Turn): Turn {
  const t = context(user, reply, "书店的读书会", floor);
  return { ...t, replyInputFloors: [floor - 1], recentTurns: [...prior?.recentTurns ?? [], ...t.recentTurns] };
}

// The player did not invent the next encounter. These are hand-authored
// stubs for the two model responses; they cannot test literary merit.
const secret = "书商想租下隔壁的铺面。";
const first = "店员把旧书摊开，邀我和她各猜一回。";
const future = "周末邻居来取修好的地图集。";
const refund = "会计请人出示票根，去柜台办退款。";
const newIdea = "小满只裁开了毛边本的第一桩案子。她想把裁纸刀交给我保管，这回两个人都不知道谜底。";
const newWhen = "两人有空同读新书时";
const note = "小满改变读法，想和我同时猜。";
const offer = "上回仍在续演";
const active = "【现场仍在进行】";
type Entry = [string, string];
const side: Entry = [future, "周末邻居到店"];
const book: Entry = [newIdea, newWhen];
const plan = (...cards: Entry[]) => [
  "===【导演便签】===", "卷名：旧街", "潮汐：涨潮发酵", "当前主调：读书",
  "===【后台底牌与后手】===", "①【题材底色与红线】：旧书。", "②【远景主轴与长期关系】：书友。",
  "③【当前中观一幕与选定局面】：重读。", "④【各方力场、热账与演化条件】：" + secret,
  "⑤【休眠闲笔仓】：无。", "===【当期台前风向与引子】===",
  "场域气压：店里安静。", "关系与分寸：两人常借书。", "世界重力：珍本不外借。",
  ...cards.map(([text, when], i) => (i + 1) + ". " + text + "｜适用时机：" + when),
].join("\n");
function start(v: Version, draft = plan([first, "读书会开始"], side)): State {
  return merge(v.rt, v.rt.createDefaultState("fixture::test"), draft, 0);
}
const a = turn(2, "我换个嫌疑人。", "小满问我为什么。");
const b = turn(4, "我觉得旅馆老板在撒谎。你先别告诉我答案。", "小满说她已经读过结尾。", a);
const c = turn(6, "我想听听你还没看过结尾时怎么猜。", note, b);
const d = turn(8, "我把书放回去。", "旧书已经收好。", c);
const show = (v: Version, s: State) => v.rt.compileAdvisoryCompass(s, { d0MaxPlotSparks: 1 });
const ongoing = (id: string, vote: string) => ({
  player_stance: vote, next_stage_mode: "play_picks", d0_pick_ids: [id], in_progress_spark_ids: [id],
});
function reply(t: Turn, data: object) {
  return { fact_line: t.latestAssistantTurn!.proseExcerpt, player_stance: "observing", intensity: "calm",
    scene_shifted: false, next_stage_mode: "live_scene", consumed_spark_ids: [], d0_pick_ids: [], ...data };
}
function settle(v: Version, s: State, t: Turn, data: object, cooldown = 2): State {
  const offeredPremises = new Map();
  const req = v.rt.buildSyncPrompt(t, s, { offeredPremises });
  const parsed = v.rt.validateAndSanitizeSyncResult(reply(t, data), { knownSparkIds: s.macro.sparks.map(sp => sp.id) });
  assert.ok(parsed.ok, parsed.reason);
  const result = v.rt.applySyncResult(s, parsed.value, t.lastFloor, 0, cooldown, {
    offeredPremises, reviewedChoice: req.reviewedChoice, replyInputFloors: t.replyInputFloors,
    hasReplyInputText: true, d0MaxPlotSparks: 1,
  });
  if (parsed.value.expired_spark_ids?.length)
    assert.deepEqual(Array.from(result.retiredColdIds), Array.from(parsed.value.expired_spark_ids));
  return v.api.saveFloorCheckpoint(result.state, t.lastFloor);
}
function progress(v: Version, s = start(v)) {
  const id = s.macro.sparks[0].id;
  const once = settle(v, s, a, ongoing(id, "starting"));
  const pair = settle(v, once, b, ongoing(id, "F1"));
  return { id, once, pair };
}
const soft = (id: string) => ({ next_stage_mode: "replan_now", player_stance: "F3",
  in_progress_spark_ids: [id], brief_for_brain: note });

test("两份成品独立默认关闭，静态模板漂移停止构建，测试桥段不进成品", () => {
  for (const v of both) {
    assert.ok(v.rt.spec.id.startsWith("v5-agency-17"));
    assert.equal(v.rt.spec.scriptId, v.pack.id);
    assert.equal(v.pack.enabled, false);
    assert.ok(!v.pack.content.includes(newIdea));
    assert.throws(() => deriveSeventeen(v.pack), /十六稿/);
  }
  const content = previous.pack.content.replace("让玩家碰得着人物自己的行动", "漂移");
  assert.throws(() => deriveSeventeen({ ...previous.pack, content }), /锚点/);
});

test("开卷和重编的草稿与交付模板同向，普通与工具请求均可见，场记无新答复字段", () => {
  for (const { rt } of both) {
    const s = start(previous);
    for (const p of [rt.buildBrainInitPrompt(a, rt.createDefaultState("fixture::test")), rt.buildBrainTickPrompt(b, s)]) {
      for (const useArmor of [false, true]) {
        const body = rt.buildProviderRequestBody({ profile: { provider: "openai", model: "offline" }, ...p, expectJson: false, useArmor });
        const msg = JSON.stringify(body);
        assert.equal(!!body.tools, useArmor);
        for (const key of ["换个人代劳", "别按动作拆", "单独候场", "经手人另作", "这件事仍需的公开条件", "略过现场已能接完"])
          assert.ok(msg.includes(key), key);
      }
    }
    const before = previous.rt.buildSyncPrompt(a, s).systemPrompt;
    const after = rt.buildSyncPrompt(a, s).systemPrompt;
    const schema = (text: string) => text.split("仅输出严格合法 JSON").at(-1);
    assert.ok(schema(after)?.includes("d0_pick_ids"));
    assert.equal(schema(after), schema(before));
    assert.ok(after.includes("进行中只递承接提醒") && after.includes("经手人自己加了什么"));
  }
});

test("新活动刚好接上另一件事的投入，或只剩旧进行中标记，不把两者当作同一场", () => {
  for (const v of both) {
    const { pair, once, id } = progress(v);
    const offered = (s: State, t = c, options = {}) => v.rt.buildSyncPrompt(t, s, options).userPrompt.includes(offer);
    assert.equal(offered(once, b), false);
    assert.equal(offered(pair), true);
    assert.equal(offered(pair, c, { missedAssistantFloors: [4] }), false);
    assert.equal(offered(pair, { ...c, hasExplicitDirectorNote: true }), false);
    assert.equal(offered(pair, { ...c, latestAssistantTurn: { ...c.latestAssistantTurn!, wasTruncated: true } }), false);
    const lateStart = settle(v, settle(v, start(v), a, { player_stance: "starting" }), b, ongoing(id, "F1"));
    assert.equal(offered(lateStart), false);
    const stopped = settle(v, pair, c, { ...ongoing(id, "F3"), in_progress_spark_ids: [] });
    assert.ok(stopped.macro.sparks[0].inProgress);
    assert.equal(offered(stopped, d), false);
    assert.equal(v.rt.buildBrainTickPrompt(c, stopped).userPrompt.includes(active), false);
    for (const what of ["swipe", "new box", "no cp", "missing input", "manual", "rejected", "new directive", "mixed"]) {
      const copy = structuredClone(pair), ctx = structuredClone(c);
      if (what === "swipe") ctx.recentTurns[1].swipeId = 1;
      if (what === "new box") copy.checkpoints[0].macro.lastBrainFloor++;
      if (what === "no cp") copy.checkpoints = [];
      if (what === "missing input") ctx.recentTurns[0].wasTruncated = true;
      if (what === "manual") copy.micro.nextD0ReasonCode = "manual_pick";
      if (what === "rejected") copy.macro.pendingRejectedReplan = true;
      if (what === "new directive") copy.directives = [{ text: "我换个地方。", enabled: true } as State["directives"][number]];
      if (what === "mixed") copy.micro.nextD0PickIds!.push(copy.macro.sparks[1].id);
      assert.equal(offered(copy, ctx), false, what);
    }
    assert.equal(offered(v.api.rollbackToFloor(pair, 2).state, b), false);
  }
});

test("同一个进行中和同一对玩家选择都不能自行唤醒。常规重编仍服从冷却、手动和暂停", () => {
  for (const v of both) {
    const { pair, id } = progress(v);
    const stay = settle(v, pair, c, ongoing(id, "F3"));
    const changed = settle(v, pair, c, soft(id));
    const wake = (s: State, mode = "auto", cooldown = 2) =>
      v.rt.evaluateBrainWakeup(s, { brainTriggerMode: mode, brainCooldownTurns: cooldown }, 6, false);
    assert.equal(wake(stay).shouldWake, false);
    assert.equal(wake(changed).kind, "brain_tick");
    assert.equal(wake(changed, "paused").shouldWake, false);
    assert.equal(wake(changed, "manual").shouldWake, false);
    assert.equal(wake(settle(v, pair, c, soft(id), 5), "auto", 5).shouldWake, false);
    assert.ok(show(v, stay).d0Text.includes("进行中承接"));
    assert.equal(show(v, changed).selectedSparkIds.length, 0);
    for (const s of [stay, changed]) {
      const msg = v.rt.buildBrainTickPrompt(c, s).userPrompt;
      assert.ok(msg.includes(active) && msg.includes(future));
      assert.ok(msg.includes("【玩家输入·场记建议对照】\n" + c.latestUserText));
      for (const bit of [first, future, active, offer, secret]) assert.ok(!show(v, s).d0Text.includes(bit));
    }
  }
});

test("同一份过时退款和独立读书机会。整段作废不会提取后半，分清前提后只有新机会进入实际扫书区", () => {
  for (const v of both) {
    for (const grouped of [false, true]) {
      const draft = grouped ? plan([refund + newIdea, "退款时"], side) : plan([refund, "退款时"], book, side);
      const s = start(v, draft);
      const [old, fresh] = s.macro.sparks;
      const t = turn(2, "钱我在楼下已经领了。", "小满在店里等人一起读书。");
      const settled = settle(v, s, t, {
        next_stage_mode: "play_picks", expired_spark_ids: [old.id],
        d0_pick_ids: grouped ? [old.id] : [fresh.id],
      });
      const rows: { content: string; should_scan: boolean }[] = [];
      const e = new v.api.Engine({ topWindow: {}, getSTContext: () => ({ chat: [], chatMetadata: {}, extensionSettings: {} }),
        injectPrompts: (items: typeof rows) => rows.push(...items) });
      e.state = settled;
      e.apiSettings.d0WorldbookScan = true;
      e.syncBridgeToTavern(false, { latestUserInput: "我走过去看看。" });
      const sent = rows.map(r => r.content).join("");
      assert.equal(sent.includes(newIdea), !grouped);
      if (!grouped) {
        const cues = rows.find(r => r.should_scan)!.content;
        assert.ok(cues.includes(newIdea) && cues.includes(newWhen));
      }
      for (const text of [secret, refund, future, offer, active]) assert.ok(!sent.includes(text));
      // Without a dependent or a stance, an expired record can be pruned.
      assert.ok(!settled.macro.sparks.some(sp => sp.id === old.id && sp.status === "available"));
      assert.ok(!v.rt.buildSyncPrompt(b, settled).userPrompt.includes(refund));
    }
    const chained = start(v, plan(["[L1] " + refund, "退款时"], ["[L2][前置：L1] " + newIdea, newWhen]));
    const [before, after] = chained.macro.sparks;
    assert.ok(after.requiresSparkIds?.includes(before.id));
    const blocked = settle(v, chained, a, { next_stage_mode: "play_picks",
      expired_spark_ids: [before.id], d0_pick_ids: [after.id] });
    assert.ok(!show(v, blocked).d0Text.includes(newIdea));
    assert.ok(!v.rt.buildSyncPrompt(b, blocked).userPrompt.includes(newIdea));
  }
});

test("同一个决定的代价与好处可以一起到场，不按人物、标点或动作拆卡", () => {
  const whole = "领班把自己的夜班让给我，替我保住工钱。她却得赶在天亮前找到人替她开门。";
  for (const v of both) {
    const s = start(v, plan([whole, "交班前"], side));
    assert.equal(show(v, s).selectedSparkIds.length, 1);
    assert.ok(show(v, s).d0CuesText.includes(whole));
    assert.ok(!show(v, s).d0Text.includes(future));
  }
});

async function simulate(v: Version, path: "prompt" | "late" | "stopped" | "ordinary") {
  const { pair, id } = progress(v);
  const entry = (mes: string, is_user = false) => ({ mes, is_user });
  const chat = [entry("读书会"), ...c.recentTurns.map(t => entry(t.proseExcerpt, t.role === "user"))];
  const host = { chatId: "seventeen", chat, name1: "苏乐", name2: "旁白", chatMetadata: {}, extensionSettings: {} };
  const calls: string[] = [];
  const rows: { content: string; should_scan: boolean }[] = [];
  let release!: () => void, arrived!: () => void;
  const received = new Promise<void>(resolve => { arrived = resolve; });
  const wait = new Promise<void>(resolve => { release = resolve; });
  let pending: Promise<boolean> | undefined;
  const e = new v.api.Engine({ topWindow: {}, getSTContext: () => host,
    injectPrompts: (items: typeof rows) => rows.push(...items),
    fetchImpl: async (_: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body));
      calls.push(body.model);
      if (body.model === "sync") {
        const data = calls.length > 1
          ? path === "late" ? {
            fact_line: "我们聊完旧书，想看看新到的。", next_stage_mode: "play_picks",
            d0_pick_ids: [e.lateIdeas.sparks.find((p: { onstage_spark: string }) => p.onstage_spark === newIdea).id],
          } : { fact_line: "我离开书店。", next_stage_mode: "live_scene", scene_shifted: true, player_stance: "withdrawing" }
          : path === "ordinary" ? { ...soft(id), in_progress_spark_ids: [] } : soft(id);
        const content = JSON.stringify(reply(c, data));
        return Response.json({ choices: [{ finish_reason: "stop", message: { content } }] });
      }
      assert.equal(body.model, "brain");
      arrived();
      await wait;
      const args = { result: plan(book, side) };
      const fn = { name: "nde_deliver_result", arguments: JSON.stringify(args) };
      return Response.json({ choices: [{ finish_reason: "tool_calls", message: { tool_calls: [{ function: fn }] } }] });
    },
  });
  e.loadStateFromChat();
  const profile = { provider: "openai", baseUrl: "https://example.invalid", proxyMode: "direct", apiKey: "offline" };
  Object.assign(e.apiSettings, {
    brainTriggerMode: "auto", brainCooldownTurns: 2, d0WorldbookScan: true,
    sync: { ...profile, model: "sync", antiRefusalMode: "off" },
    brain: { ...profile, model: "brain", antiRefusalMode: "tool_armor" },
  });
  e.state = { ...pair, enabled: true, chatBindingKey: e.state.chatBindingKey };
  const run = e.runBrain.bind(e);
  e.runBrain = (...args: unknown[]) => { pending = run(...args); return pending; };
  assert.equal(await e.runMicroSync(false), true, e.statusBanner);
  assert.ok(pending, e.statusBanner);
  await Promise.race([received, pending]);
  assert.deepEqual(calls, ["sync", "brain"], e.statusBanner);
  if (path === "late" || path === "stopped") {
    chat.push(entry("我把书放回去。", true), entry(path === "late" ? "我们聊完旧书，想看看新到的。" : "我离开书店。"));
  }
  release();
  const accepted = await pending;
  assert.equal(calls.length, 2);
  if (path === "late" || path === "stopped") {
    assert.equal(accepted, false);
    assert.equal(e.state.macro.lastBrainFloor, 0);
    assert.ok(!show(v, e.state).d0Text.includes(newIdea));
    assert.ok(e.lateIdeas?.sparks.some((p: { onstage_spark: string }) => p.onstage_spark === newIdea));
    e.apiSettings.brainTriggerMode = "paused";
    assert.ok(await e.runMicroSync(false), e.statusBanner);
    assert.equal(e.lateIdeas, undefined);
    assert.equal(calls.length, 3);
    assert.equal(show(v, e.state).d0CuesText.includes(newIdea), path === "late");
    return;
  }
  assert.equal(accepted, true, e.statusBanner);
  assert.equal(e.state.macro.lastBrainFloor, 6);
  const staged = e.state.macro.sparks.find((x: { onstage_spark: string }) => x.onstage_spark === newIdea);
  assert.equal(staged.status, "available");
  assert.equal(staged.shownCount, 0);
  const pause = v !== previous && path === "prompt";
  rows.length = 0;
  e.syncBridgeToTavern(false, { latestUserInput: "先说完旧书吧。" });
  const sent = rows.map(r => r.content).join("");
  assert.equal(sent.includes(newIdea), !pause, e.state.micro.nextD0Reason);
  assert.ok(!sent.includes(note) && !sent.includes(first) && !sent.includes(future));
  if (pause) {
    assert.equal(e.state.micro.nextD0ReasonCode, "live_scene_continue");
    const ready = settle(v, e.state, d, { next_stage_mode: "play_picks", d0_pick_ids: [staged.id] });
    assert.ok(show(v, ready).d0CuesText.includes(newIdea));
    const replay = v.api.rollbackToFloor(ready, 6).state;
    assert.equal(replay.micro.nextD0ReasonCode, "live_scene_continue");
    assert.ok(!show(v, replay).d0Text.includes(newIdea));
  }
}

test("提前备戏时，及时回稿也先让眼前演完。旧稿和常规重编保持首轮单卡", async () => {
  await simulate(previous, "prompt");
  for (const v of both) {
    await simulate(v, "prompt");
    await simulate(v, "ordinary");
  }
});

test("回稿时正文已经推进，仍走迟到候选核对。改道后不复活原案", async () => {
  for (const v of both) {
    await simulate(v, "late");
    await simulate(v, "stopped");
  }
});
