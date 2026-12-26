import assert from "node:assert/strict";
import { after, test } from "node:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import vm from "node:vm";
import type { NdeV5State as State } from "../../nde-v5/types";
import { context, merge } from "../agency-playtest/test-support";
import { probeBrowserScript } from "../agency-playtest/build-agency-playtest.mjs";
import { replaceExactOnce } from "../composition-playtest/transforms.mjs";
import { buildTwenty, deriveTwenty } from "./build.mjs";

const dir = mkdtempSync(join(tmpdir(), "nde-twenty-"));
after(() => rmSync(dir, { force: true, recursive: true }));
const files = await buildTwenty(dir);
function load(file: string) {
  const pkg = JSON.parse(readFileSync(file, "utf8"));
  const source = replaceExactOnce(pkg.content, "\n})();\n",
    "\nreturn {Engine:_NdeV5Orchestrator,saveFloorCheckpoint,rollbackToFloor};\n})();\n", "twenty");
  const api = vm.runInNewContext(source, { console, setTimeout, clearTimeout, AbortController, URL, Response, Headers },
    { timeout: 5000 });
  return { pkg, rt: probeBrowserScript(pkg.content), api };
}
const builds = [load(files.twenty), load(files.twentyAtlas)];
const old = load(files.nineteen);
type Version = typeof old;

// A sound effect can buy the passengers enough time to hear the ending.
// Recording a demo, airing it and obtaining a new time slot are distinct.
const offer = "拟音师照着司机寄来的进出隧道时刻表，摇豆子试一场刚好下到出洞的雨。要挪出这段时间，他愿意让出自己的片尾独奏。";
const when = "今夜广播剧仍能调整顺序";
const stance = "拟音师负责这段独奏，自己的节目时间可以让。";
const afterYes = "若主编同意改序，司机才请全车人在出洞那头一起报站。";
const side = "售票员带来村里孩子录好的片头。";
const decision = "我只请他试一试音。";
const ending = "他录好了雨，问今晚能不能就这么播。";
const plan = (text = offer) => [
  "===【导演便签】===", "卷名：山里的夜班", "潮汐：涨潮发酵", "当前主调：晚班车上的听众",
  "===【后台底牌与后手】===", "①【题材底色与红线】：小城电台。", "②【远景主轴与长期关系】：山路通车。",
  "③【当前中观一幕与选定局面】：末班车错过了上回揭晓真凶的片段。",
  "④【各方力场、热账与演化条件】：" + afterYes, "⑤【休眠闲笔仓】：无。",
  "===【当期台前风向与引子】===", "场域气压：夜班前的忙碌。", "关系与分寸：同事。", "世界重力：隧道里收不到信号。",
  "1. " + text + "｜适用时机：" + when + "｜角色当下态度：" + stance,
  "2. " + side + "｜适用时机：售票员下班来电台",
].join("\n");
function start(v: Version, proposal = offer): State {
  return merge(v.rt, v.rt.createDefaultState("fixture::test"), plan(proposal), 0);
}
const show = (v: Version, state: State) => v.rt.compileAdvisoryCompass(state, { d0MaxPlotSparks: 2 });
const scene = (input = decision, prose = ending, floor = 2) => ({
  ...context(input, prose, "玩家是主编。", floor), replyInputFloors: [floor - 1],
});
function settle(v: Version, state: State, t: ReturnType<typeof scene>, data: object) {
  const offeredPremises = new Map();
  const req = v.rt.buildSyncPrompt(t, state, { offeredPremises });
  const parsed = v.rt.validateAndSanitizeSyncResult({
    fact_line: t.latestAssistantTurn!.proseExcerpt, intensity: "calm", scene_shifted: false,
    player_stance: "observing", next_stage_mode: "play_picks", ...data,
  }, { knownSparkIds: state.macro.sparks.map(sp => sp.id) });
  assert.ok(parsed.ok, parsed.reason);
  const result = v.rt.applySyncResult(state, parsed.value, t.lastFloor, 0, 2, {
    offeredPremises, reviewedChoice: req.reviewedChoice, replyInputFloors: t.replyInputFloors,
    hasReplyInputText: true, d0MaxPlotSparks: 2,
  });
  return v.api.saveFloorCheckpoint(result.state, t.lastFloor) as State;
}

test("独立两包拒绝错误来源。Init、Tick 和工具壳标清实演先后，场记无新字段", () => {
  const t = scene();
  const schema = (v: Version) => v.rt.buildSyncPrompt(t, start(v)).systemPrompt.split("仅输出严格合法 JSON（不要多余解释）：").at(-1);
  for (const v of builds) {
    const { rt, pkg } = v;
    assert.equal(pkg.enabled, false);
    assert.equal(pkg.id, rt.spec.scriptId);
    assert.equal(rt.spec.id, v === builds[0] ? "v5-agency-20" : "v5-agency-20-atlas");
    assert.throws(() => deriveTwenty(pkg), /十九稿/);
    assert.throws(() => deriveTwenty({ ...old.pkg, content: old.pkg.content.replace("function brainSceneTranscript", "function changed") }));
    assert.equal(schema(v), schema(old));
    const sync = rt.buildSyncPrompt(t, start(v));
    assert.ok(sync.systemPrompt.includes("只换了开场") && sync.systemPrompt.includes("核对整张原案"));
    for (const prompt of [rt.buildBrainInitPrompt(t, rt.createDefaultState("")), rt.buildBrainTickPrompt(t, start(v))]) {
      const { userPrompt: u } = prompt;
      assert.ok(u.indexOf(decision) >= 0 && u.indexOf(decision) < u.lastIndexOf(ending));
      assert.ok(u.lastIndexOf(ending) < u.indexOf("【实演止于 F2】F1"));
      assert.ok(u.endsWith(rt.spec.userTailReplacement));
      for (const useArmor of [true, false]) {
        const body = rt.buildProviderRequestBody({ profile: { provider: "openai", model: "offline" }, ...prompt, expectJson: false, useArmor });
        assert.equal(!!body.tools, useArmor);
        const wire = JSON.stringify(body);
        for (const snippet of [decision, ending, "【实演止于 F2】F1", "意想不到的用处", "能公开的随提议摆到眼前", "后果连同前提留在④区", "未定的保持未定"])
          assert.ok(wire.includes(snippet), snippet);
        assert.ok(!wire.includes("等玩家答应的仍留幕后"));
      }
    }
  }
});

test("续写不借旧输入补签，末楼是玩家、缺楼或节选时不虚报时间顺序", () => {
  const v = builds[0], t = scene();
  const tick = (opts: Partial<typeof t>) => v.rt.buildBrainTickPrompt({ ...t, ...opts }, start(v)).userPrompt as string;
  const continued = tick({ recentTurns: [t.latestAssistantTurn!], replyInputFloors: [] });
  assert.ok(continued.includes("【实演止于 F2】此后未见") && !continued.includes("F1 的玩家输入"));
  assert.ok(!tick({ lastFloor: 4 }).includes("实演止于"));
  const user = { ...t.recentTurns[0], floor: 3, proseExcerpt: "今晚可以播，你自己排吧。" };
  const last = tick({ lastIsUser: true, lastFloor: 3, recentTurns: [...t.recentTurns, user] });
  assert.ok(last.includes(user.proseExcerpt) && !last.includes("实演止于"));
  const clipped = tick({ recentTurns: [{ ...t.latestAssistantTurn!, wasTruncated: true }] });
  assert.ok(clipped.includes("【实演止于 F2·节选"));
});

const ready = (v: Version, first = offer) => {
  const s = start(v, first);
  return settle(v, s, scene("先把灯开开。", "主编和拟音师已经在录音室聊了好一会儿。"),
    { d0_pick_ids: [s.macro.sparks[0].id] });
};

test("新盒和开场已过的旧案均保留完整机会、代价与公开时机。两种挂载同样不泄露后手", () => {
  for (const v of builds) {
    for (const carried of [false, true]) {
      const state = carried ? ready(v) : start(v);
      const stage = show(v, state);
      assert.equal(stage.selectedSparkIds.length, 1);
      assert.equal(stage.d0CuesText, show(old, state).d0CuesText);
      assert.equal(stage.d0HeaderText.includes("这里有先前的构思"), carried);
      for (const prompt of [stage.d0Text, stage.d0HeaderText + stage.d0CuesText]) {
        for (const bit of [offer, stance, when, "提议本身不算双方已谈妥"]) assert.ok(prompt.includes(bit), bit);
        for (const bit of [side, afterYes, "重大选择只承接", "合演依原有授权"]) assert.ok(!prompt.includes(bit), bit);
      }
    }
  }
});

test("合演开、关、未声明均不改变注入内容。世界书扫描只收到原有切口", () => {
  for (const v of builds) for (const scan of [false, true]) {
    const outputs = ["顺着输入合演。", "只演其他人。", ""].map(preset => {
      const rows: { content: string; should_scan: boolean }[] = [];
      const host = { chatId: "twenty", chat: [{ mes: "电台" }], name1: "苏乐", name2: "旁白",
        chatMetadata: {}, extensionSettings: {}, chatCompletionSettings: { prompts: [{ role: "system", content: preset }] } };
      const engine = new v.api.Engine({ topWindow: {}, getSTContext: () => host,
        injectPrompts: (items: typeof rows) => rows.push(...items), fetchImpl: assert.fail });
      engine.loadStateFromChat();
      Object.assign(engine.apiSettings, { d0WorldbookScan: scan });
      engine.state = { ...ready(v), enabled: true, chatBindingKey: engine.state.chatBindingKey };
      rows.length = 0;
      engine.syncBridgeToTavern(false, { latestUserInput: "我想听听怎么回事。" });
      assert.equal(rows.length, scan ? 2 : 1);
      const wire = rows.map(r => r.content).join("");
      assert.ok(wire.includes(offer) && !wire.includes(afterYes));
      assert.equal(rows[0].should_scan, false);
      if (scan) {
        assert.equal(rows[1].should_scan, true);
        assert.equal(rows[1].content, show(old, engine.state).d0CuesText);
      }
      return wire;
    });
    assert.equal(new Set(outputs).size, 1);
  }
});

test("同场有两件可办的事，三种力度都保留。现场续演和没有新卡的轮次不加停笔令", () => {
  for (const v of builds) {
    const s = start(v);
    const ids = s.macro.sparks.map(sp => sp.id);
    const both = settle(v, s, scene("我在录音棚。", "两位客人碰个正着。"), { d0_pick_ids: ids });
    for (const mode of ["subtle", "guided", "assertive"]) {
      const opts = { d0MaxPlotSparks: 2, d0PressureMode: mode };
      const stage = v.rt.compileAdvisoryCompass(both, opts);
      assert.equal(stage.selectedSparkIds.length, 2);
      assert.equal(stage.d0CuesText, old.rt.compileAdvisoryCompass(both, opts).d0CuesText);
      for (const value of [offer, side, "有先后依赖的等前提成立"]) assert.ok(stage.d0Text.includes(value));
    }
    const live = settle(v, s, scene(), { d0_pick_ids: [], next_stage_mode: "live_scene" });
    const blank = show(v, live);
    assert.equal(blank.stageMode, "live_scene");
    assert.equal(blank.d0Text, show(old, live).d0Text);
    const next = v.rt.buildBrainTickPrompt(scene(), live).userPrompt;
    assert.ok(next.includes("连同值得商量的条件候场") && !next.includes("等玩家答应的仍留幕后"));
  }
});

test("已试音不重演，玩家同意后的实播照记，拒绝不连坐别人的机会，回退仍能重选", () => {
  for (const v of builds) {
    const s = ready(v);
    const [a, b] = s.macro.sparks;
    const trial = settle(v, s, scene(decision, ending, 4), { d0_pick_ids: [a.id], in_progress_spark_ids: [a.id] });
    const hold = show(v, trial).d0Text;
    assert.ok(hold.includes("进行中承接") && !hold.includes(offer) && !hold.includes(afterYes));
    const aired = "片尾独奏换成了雨声，出洞后全车听见了真凶的名字。";
    const yes = scene("就这么播，时长你定。", aired, 6);
    const done = settle(v, trial, yes, { consumed_spark_ids: [a.id], d0_pick_ids: [b.id] });
    assert.equal(done.macro.sparks.find(sp => sp.id === a.id)?.status, "consumed");
    const p = v.rt.buildBrainTickPrompt(yes, done).userPrompt;
    assert.ok(p.includes(yes.latestUserText) && p.includes(aired) && p.includes("先前已定或交托的按最新实况办"));
    const prior = v.api.rollbackToFloor(done, 4).state;
    assert.ok(!v.rt.buildBrainTickPrompt(scene(decision, ending, 4), prior).userPrompt.includes(aired));
    const no = settle(v, prior, scene("不改顺序。", "售票员到了。", 6),
      { expired_spark_ids: [a.id], d0_pick_ids: [a.id, b.id] });
    const changed = show(v, no);
    assert.ok(changed.d0Text.includes(side) && !changed.d0Text.includes(offer));
    assert.equal(no.macro.sparks.find(sp => sp.id === a.id)?.status, "expired");
    assert.ok(!v.rt.buildBrainTickPrompt(scene("我不改。", "售票员到了。", 6), no).userPrompt.includes(offer));
  }
});

test("诚实界限：原案夹有失实前提且场记误选时，不凭剧情词猜哪半段要删", () => {
  const mixed = "主编已经同意换掉独奏，拟音师正在找司机核对时刻表。";
  for (const v of builds) {
    const s = start(v, mixed);
    const id = s.macro.sparks[0].id;
    assert.ok(show(v, ready(v, mixed)).d0CuesText.includes(mixed));
    const retired = settle(v, s, scene(), { expired_spark_ids: [id], d0_pick_ids: [id] });
    assert.ok(!show(v, retired).d0Text.includes(mixed));
  }
});
