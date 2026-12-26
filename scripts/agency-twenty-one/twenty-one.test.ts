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
import { buildTwentyOne, deriveTwentyOne } from "./build.mjs";

const dir = mkdtempSync(join(tmpdir(), "nde-twenty-one-"));
after(() => rmSync(dir, { force: true, recursive: true }));
const files = await buildTwentyOne(dir);
function load(file: string) {
  const pkg = JSON.parse(readFileSync(file, "utf8"));
  const source = replaceExactOnce(pkg.content, "\n})();\n",
    "\nreturn {Engine:_NdeV5Orchestrator,saveFloorCheckpoint,rollbackToFloor};\n})();\n", "twenty-one");
  const api = vm.runInNewContext(source, { console, setTimeout, clearTimeout, AbortController, URL, Response, Headers },
    { timeout: 5000 });
  return { pkg, rt: probeBrowserScript(pkg.content), api };
}
const pairs = [
  [load(files.twenty), load(files.twentyOne)],
  [load(files.twentyAtlas), load(files.twentyOneAtlas)],
];
type Version = ReturnType<typeof load>;

// A private idea can outlive a missed encounter. It cannot sign for the player.
const offer = "补帆人把薄纱叠在旧图上，对齐两座灯楼，愿拿自家昨天的航迹换一条。";
const when = "旧图在手，补帆铺还开着";
const stance = "她家也出船打鱼，正在找新的渔场。";
const side = "掌柜摊开刚印好的水深图。";
const idea = "未演构思，若各家愿意互通，可将航迹缝在透明帆料上叠起来比出分歧。";
const secret = "打捞行私下怀疑有两条沉船。";
const decided = "我只买图，别再让我拿自家航线做交换。";
const scene = (line = decided, prose = "新图已交货，补帆铺打烊了。", floor = 2) => ({
  ...context(line, prose, "替药铺置办海图。", floor), replyInputFloors: [floor - 1],
});
const draft = (note: string, card = offer, reuse = false) => [
  "===【导演便签】===", "卷名：潮水", "潮汐：涨潮发酵", "当前主调：水道有变",
  "===【后台底牌与后手】===",
  ...(reuse ? ["[沿用]"] : ["①【题材底色与红线】：沿海诸岛。", "②【远景主轴与长期关系】：药船往返。",
    "③【当前中观一幕与选定局面】：洪水冲出了新的浅滩。", "④【各方力场、热账与演化条件】：" + secret + note,
    "⑤【休眠闲笔仓】：无。"]),
  "===【当期台前风向与引子】===", "场域气压：潮湿。", "关系与分寸：买卖双方。", "世界重力：吃水深浅影响通行。",
  ...(card === offer ? [
    "1. " + offer + "｜适用时机：" + when + "｜角色当下态度：" + stance,
    "2. " + side + "｜适用时机：书铺开门",
  ] : ["1. " + card + "｜适用时机：码头有人"]),
].join("\n");
const start = (v: Version, note = idea) => merge(v.rt, v.rt.createDefaultState("fixture::test"), draft(note), 0);
const send = (v: Version, s: State, observedAssistantFloor?: number) =>
  v.rt.compileAdvisoryCompass(s, { d0MaxPlotSparks: 2, observedAssistantFloor });
const tick = (v: Version, s: State, t = scene()) => v.rt.buildBrainTickPrompt(t, s).userPrompt as string;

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

test("两种候选限定来源。实际 Init、Tick 和工具请求交待何时留稿，场记请求不变", () => {
  for (const [base, v] of pairs) {
    const { rt, pkg } = v;
    assert.equal(pkg.enabled, false);
    assert.equal(pkg.id, rt.spec.scriptId);
    assert.equal(rt.spec.id, base.rt.spec.id.replace("20", "21"));
    assert.throws(() => deriveTwentyOne(pkg), /二十稿/);
    assert.throws(() => deriveTwentyOne({ ...base.pkg, id: "other" }), /二十稿/);
    for (const anchor of ["当下临时策略与局势条件", "若眼前的机会错过", "l.lastUpdatedFloor >= driftFloor"])
      assert.throws(() => deriveTwentyOne({ ...base.pkg, content: base.pkg.content.replace(anchor, "已漂移") }));
    const s = start(v, ""), t = scene();
    const sync = (x: Version) => x.rt.buildSyncPrompt(t, s);
    assert.equal(sync(v).systemPrompt, sync(base).systemPrompt);
    assert.equal(sync(v).userPrompt, sync(base).userPrompt);
    for (const init of [true, false]) {
      const prompt = init ? rt.buildBrainInitPrompt(t, rt.createDefaultState("")) : rt.buildBrainTickPrompt(t, s);
      for (const useArmor of [true, false]) {
        const body = rt.buildProviderRequestBody({ profile: { provider: "openai", model: "offline" }, ...prompt, expectJson: false, useArmor });
        const wire = JSON.stringify(body);
        assert.equal(!!body.tools, useArmor);
        for (const part of ["听到回应后", "设想引子一次也没演", "谁凭什么能怎样做", "未演构思不入账", "依赖新回应", "旧许可不替今天作主", "【实演止于 F2】"])
          assert.ok(wire.includes(part), part);
        assert.equal(wire.includes("如今最上心的是哪一处"), !init);
        assert.ok(!wire.includes("当下临时策略与局势条件") && !wire.includes(idea));
      }
    }
  }
});

test("同一份手写回包在两稿走同一条路。卡退场留下态度，独特办法只有曾留进底牌才随下一份请求走", () => {
  for (const v of pairs.flat()) for (const note of ["", idea]) {
    const s = start(v, note);
    const [a, b] = s.macro.sparks;
    const t = scene("我先去看看新图。", "掌柜来开门了。");
    for (const status of ["available", "consumed", "expired"]) {
      const change = status === "available" ? {} : { [status + "_spark_ids"]: [a.id] };
      const after = settle(v, s, t, { ...change, next_stage_mode: "live_scene", d0_pick_ids: [] });
      assert.equal(after.macro.sparks.find(sp => sp.id === a.id)?.status, status);
      assert.equal(after.macro.sparks.find(sp => sp.id === b.id)?.status, "available");
      const u = tick(v, after, t);
      assert.ok(u.includes(side) && u.includes(stance) && u.includes(secret));
      for (const bit of [offer, when, "对齐两座灯楼"]) assert.equal(u.includes(bit), status === "available");
      assert.equal(u.includes(idea), !!note);
      const stage = send(v, after);
      assert.ok(!stage.d0Text.includes(offer) && !stage.d0Text.includes(secret) && !stage.d0Text.includes(idea));
    }
  }
});

test("玩家拒绝与后台未演设想同时交给编剧。沿用、主动改稿、兑现与回退相互隔离", () => {
  for (const [, v] of pairs) {
    const s = start(v);
    const [a, b] = s.macro.sparks;
    const after = settle(v, s, scene(), { expired_spark_ids: [a.id], consumed_spark_ids: [b.id], d0_pick_ids: [] });
    const request = tick(v, after);
    assert.ok(request.includes(decided) && request.includes(idea) && !request.includes(offer));
    const next = scene("我去取货。", "码头卸完货了。", 4);
    const different = "两家捞货人各自公开了航迹，各说沉船在自己这一头。";
    const carried = merge(v.rt, after, draft("", "船工送来收据。", true), 2);
    const changed = merge(v.rt, after, draft("各家同意公开自己的图，未借用药船的路。", different), 2);
    assert.ok(tick(v, carried, next).includes(idea));
    assert.ok(!tick(v, changed, next).includes(idea));
    for (const x of [carried, changed]) {
      const front = send(v, x).d0Text;
      for (const bit of [offer, side, idea, secret, decided]) assert.ok(!front.includes(bit), bit);
    }
    assert.ok(send(v, changed).d0Text.includes(different));
    const saved = settle(v, changed, next, { d0_pick_ids: [] });
    const restored = v.api.rollbackToFloor(saved, 2).state;
    const earlier = tick(v, restored);
    assert.ok(earlier.includes(idea) && !earlier.includes(different) && !earlier.includes("未借用药船的路"));
  }
});

function inject(v: Version, state: State, scan: boolean, observedAssistantFloor: number) {
  const rows: { content: string; should_scan: boolean }[] = [];
  const host = { chatId: "twenty-one", chat: [{ mes: "码头" }], name1: "苏乐", name2: "旁白",
    chatMetadata: {}, extensionSettings: {}, chatCompletionSettings: {} };
  const engine = new v.api.Engine({ topWindow: {}, getSTContext: () => host,
    injectPrompts: (items: typeof rows) => rows.push(...items), fetchImpl: assert.fail });
  engine.loadStateFromChat();
  engine.apiSettings.d0WorldbookScan = scan;
  engine.state = { ...state, enabled: true, chatBindingKey: engine.state.chatBindingKey };
  rows.length = 0;
  engine.syncBridgeToTavern(false, { latestUserInput: "问问怎么走。", observedAssistantFloor });
  return rows;
}

test("完整与分段挂载都能玩交换。世界书只扫描公开切口，底牌不跟着走", () => {
  for (const [base, v] of pairs) for (const scan of [false, true]) {
    const s = start(v);
    const rows = inject(v, s, scan, 0);
    const old = inject(base, s, scan, 0);
    assert.equal(JSON.stringify(rows), JSON.stringify(old));
    assert.equal(rows.length, scan ? 2 : 1);
    assert.equal(rows[0].should_scan, false);
    if (scan) {
      assert.equal(rows[1].should_scan, true);
      assert.equal(rows[1].content, send(v, s).d0CuesText);
    }
    const wire = rows.map(r => r.content).join("");
    for (const text of [offer, when, stance]) assert.ok(wire.includes(text));
    for (const text of [side, secret, idea, "透明帆料", "两条沉船"]) assert.ok(!wire.includes(text));
  }
});

const former = "莫师傅拿着粉笔等人来对航线。";
const current = "唐师傅摊开航图，只肯当面核对。";
function withLedger(v: Version) {
  const record = "- [硬底账] HL_MAP｜航线｜关联方：船行、药铺｜诉求：核验｜底线：保护私港｜筹码：航线｜交换口：验图｜失效条件：航道封闭｜台前边界：" + former;
  const s = merge(v.rt, v.rt.createDefaultState("fixture::test"), draft(idea).replace("⑤【", record + "\n⑤【"), 0);
  assert.equal(s.macro.hardLedgers?.[0].onstageBoundary, former);
  return s;
}

test("常规快发时旧边界仍留在账上，先不递出。场记核验后新边界立即可用", () => {
  for (const [base, v] of pairs) {
    const s = withLedger(v);
    const before = JSON.stringify(s);
    const old = send(base, s, 2), now = send(v, s, 2);
    assert.ok(old.d0Text.includes(former));
    assert.ok(now.suppressionReasons.includes("awaiting_settlement"));
    assert.ok(!now.d0Text.includes(former) && !now.d0Text.includes(offer));
    assert.equal(now.d0CuesText, old.d0CuesText);
    assert.equal(JSON.stringify(s), before);
    for (const scan of [true, false]) {
      const wire = inject(v, s, scan, 2).map(r => r.content).join("");
      assert.ok(!wire.includes(former) && !wire.includes(idea));
    }
    const t = scene("请管事过来。", "来的是唐师傅，莫师傅已经离任。");
    const checked = settle(v, s, t, { d0_pick_ids: [], next_stage_mode: "live_scene",
      a02_updates: [{ id: "HL_MAP", outcome: "npc_pivot", backstage_verdict: secret, onstage_boundary: current }] });
    assert.equal(checked.macro.hardLedgers?.[0].lastUpdatedFloor, 2);
    const settled = send(v, checked, 2);
    assert.ok(settled.d0Text.includes(current) && !settled.d0Text.includes(former) && !settled.d0Text.includes(secret));
    assert.equal(settled.d0Text, send(base, checked, 2).d0Text);
    assert.ok(!settled.suppressionReasons.includes("awaiting_settlement"));
    assert.ok(send(v, s, 0).d0Text.includes(former));
  }
});

test("快发按条核对，既不捎带旧条也不推定未来。手选、主动留白和已结算路径维持原行为", () => {
  for (const [base, v] of pairs) {
    const s = withLedger(v);
    const row = s.macro.hardLedgers![0];
    s.macro.hardLedgers!.push({ ...row, id: "HL_NEW", lastUpdatedFloor: 2, onstageBoundary: current });
    const pending = send(v, s, 2);
    assert.ok(pending.d0Text.includes(current) && !pending.d0Text.includes(former));
    assert.ok(!send(v, s, 1).d0Text.includes(current));
    s.macro.hardLedgers![1].onstageMuted = true;
    assert.ok(!send(v, s, 2).d0Text.includes(current));
    assert.equal(send(v, s).d0Text, send(base, s).d0Text);
    for (const reason of ["manual_pick", "manual_keep_blank"] as const) {
      s.micro.nextD0ReasonCode = reason;
      const manual = send(v, s, 2);
      assert.equal(manual.d0Text, send(base, s, 2).d0Text);
      assert.ok(!manual.suppressionReasons.includes("awaiting_settlement"));
    }
  }
});
