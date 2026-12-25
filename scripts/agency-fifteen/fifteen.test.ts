import assert from "node:assert/strict";
import { after, test } from "node:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import vm from "node:vm";
import type { HarvestedContext, NdeV5State } from "../../nde-v5/types";
import { context, merge } from "../agency-playtest/test-support";
import { probeBrowserScript } from "../agency-playtest/build-agency-playtest.mjs";
import { replaceExactOnce } from "../composition-playtest/transforms.mjs";
import { buildFifteen, deriveFifteen } from "./build.mjs";

const out = mkdtempSync(join(tmpdir(), "nde-fifteen-"));
after(() => rmSync(out, { recursive: true, force: true }));
const files = await buildFifteen(out);
function load(file: string) {
  const pack = JSON.parse(readFileSync(file, "utf8"));
  const source = replaceExactOnce(pack.content, "\n})();\n",
    "\nreturn {saveFloorCheckpoint,rollbackToFloor,reconcileLoadedChatState,adoptDirectedDraftState,reviewLateIdeas,collectLateIdeas,computeDirectivesSig};\n})();\n", "fifteen");
  const api = vm.runInNewContext(source, { console }, { timeout: 5000 });
  return { pack, rt: probeBrowserScript(pack.content), api };
}
const pairs = [[load(files.fourteen), load(files.fifteen)], [load(files.fourteenAtlas), load(files.fifteenAtlas)]];
type Runtime = ReturnType<typeof probeBrowserScript>;
type Ctx = HarvestedContext & { replyInputFloors: number[] };
type State = NdeV5State;

// Independent handwritten fixtures. No fixture or narrative classifier
// is bundled into the plugin. Exercise parse, merge, settle and D0 together.
const bio = "山里有间废弃的天文台。";
const secret = "研究员私下拿走了观测记录";
const offer = "桑姨请画师一起画流星，画完交给获奖者本人。";
const when = "展馆仍可入内";
const stance = "桑姨认为苏乐已经承诺让她独署画名。";
const other = "老校工把自己画的三幅星图摆出来请人找错。";
const trace = "天花板的星星多了一个针孔。";
const beat = "桑姨在长廊摆了两把椅子，谁先看见第一颗星，就能给今晚的画起名。";
const script = (action = "", method = offer, condition = when, attitude = stance) => [
  "===【导演便签】===", "卷名：天文台", "潮汐：涨潮发酵", "当前主调：观星",
  "===【后台底牌与后手】===", "①【题材底色与红线】：写生。", "②【远景主轴与长期关系】：师友。",
  "③【当前中观一幕与选定局面】：画星星。", "④【各方力场、热账与演化条件】：" + secret,
  "⑤【休眠闲笔仓】：无。", action && "- [聚焦状态] " + action + "｜观星｜活动结束",
  "===【当期台前风向与引子】===", "场域气压：展馆里起了风。", "关系与分寸：彼此认识。",
  "1. " + other + "｜适用时机：傍晚｜角色当下态度：校工对手艺有信心。",
  "2. [L1] " + method + "｜适用时机：" + condition + "｜角色当下态度：" + attitude,
  "3. [L2][前置：L1] 获奖者带画回家。｜适用时机：颁奖完毕",
  "- [微痕] 焦点：天穹｜意象：" + trace + "｜载体：人在展馆",
].filter(Boolean).join("\n");
const init = (rt: Runtime, draft = script()): State => merge(rt, rt.createDefaultState("fixture::test"), draft, 0);
const stage = (rt: Runtime, s: State) => rt.compileAdvisoryCompass(s, { d0MaxPlotSparks: 2 });
const turn = (floor: number, input: string, reply: string, prev?: Ctx): Ctx => {
  const c = context(input, reply, bio, floor);
  return { ...c, replyInputFloors: [floor - 1], recentTurns: [...prev?.recentTurns ?? [], ...c.recentTurns] };
};
const a = turn(2, "画我就不拿了。我想学认星图。", "校工翻开了图册。");
const b = turn(4, "今晚谁来看流星？我给她留个位子。", "校工指指桑姨。", a);
const c = turn(6, "上不了山的话，我陪她在长廊等吧。", "桑姨扛起画板。", b);
const d = turn(8, "能教我认出昨天图上那两颗星吗？", "校工拿走了图册。", c);
function submit(rt: Runtime, s: State, t: Ctx, data: object = {}, options: object = {}) {
  const offeredPremises = new Map();
  const req = rt.buildSyncPrompt(t, s, { offeredPremises });
  const parsed = rt.validateAndSanitizeSyncResult({
    fact_line: t.latestAssistantTurn!.proseExcerpt, player_stance: "observing",
    intensity: "calm", scene_shifted: false, next_stage_mode: "live_scene",
    d0_pick_ids: [], consumed_spark_ids: [], ...data,
  }, { knownSparkIds: s.macro.sparks.map(sp => sp.id) });
  assert.ok(parsed.ok, parsed.reason);
  return rt.applySyncResult(s, parsed.value, t.lastFloor, 0, 5, {
    replyInputFloors: t.replyInputFloors, hasReplyInputText: !!t.latestUserText,
    reviewedChoice: req.reviewedChoice, offeredPremises, ...options,
  }).state as State;
}
const vote = (rt: Runtime, s: State, t: Ctx, player_stance: string) => submit(rt, s, t, { player_stance });
const menu = (rt: Runtime, s: State, t: Ctx) => Array.from(
  rt.buildSyncPrompt(t, s).reviewedChoice?.anchors ?? [], (r: { refs: number[] }) => "F" + r.refs[0]);
const play = (...ids: string[]) => ({ next_stage_mode: "play_picks", d0_pick_ids: ids });
const lookup = (s: State, body: string) => {
  const sp = s.macro.sparks.find(x => x.onstage_spark === body);
  assert.ok(sp, body);
  return sp.id;
};

test("两种独立脚本默认关闭，素材不入包，版本或锚点漂移拒绝构建", () => {
  for (const [base, trial] of pairs) {
    assert.notEqual(base.pack.id, trial.pack.id);
    assert.equal(trial.pack.enabled, false);
    assert.deepEqual(base.pack.button, trial.pack.button);
    assert.equal(trial.pack.content.includes("curatorLiveSix.recordAtlas(this);"), trial === pairs[1][1]);
    for (const x of [offer, stance, secret, trace, beat]) assert.ok(!trial.pack.content.includes(x));
    assert.throws(() => deriveFifteen(trial.pack), /十四稿/);
    assert.throws(() => deriveFifteen({ ...base.pack, content: base.pack.content.replace("const closedFocus =", "const gone =") }), /漂移/);
  }
});

test("本轮转向与编剧铺开恰在同一楼，两个选择都保留，回指其中之一不冒认另一个", () => {
  for (const [{ rt: old }, { rt, api }] of pairs) {
    const first = vote(rt, init(rt), a, "starting");
    const second = vote(rt, first, b, "starting");
    assert.deepEqual(menu(old, merge(old, second, script("铺开"), 4), c), ["F1"]);
    const open = merge(rt, second, script("铺开"), 4);
    assert.equal(open.macro.funnel?.mode, "spread");
    assert.deepEqual(menu(rt, open, c), ["F1", "F3"]);
    const saved = api.saveFloorCheckpoint(open, 4);
    const next = vote(rt, saved, c, "F3");
    assert.equal(next.macro.funnel?.converged?.focus, "F3");
    assert.deepEqual(Array.from(next.macro.funnel?.converged!.landedL0Floors), [4, 6]);
    assert.deepEqual(next.macro.funnel?.recentClosedFocuses?.map(x => x.focus).join(), "F1");
    assert.equal(vote(rt, next, d, "F1").macro.funnel?.converged?.focus, "F1");
    const tick = rt.buildBrainTickPrompt(c, next).userPrompt;
    assert.ok(tick.includes("F3 → F5") && tick.includes("【这次选择以后】"));
    const stored = api.saveFloorCheckpoint(next, 6);
    for (const back of [api.rollbackToFloor(stored, 4).state, api.reconcileLoadedChatState(stored, "fork::new", 4).state]) {
      assert.deepEqual(menu(rt, back, c), ["F1", "F3"]);
    }
    const resume = merge(rt, next, script("铺开"), 6);
    assert.deepEqual(menu(rt, resume, d), ["F1", "F5"]);
    assert.equal(vote(rt, resume, d, "F3").macro.funnel?.mode, "spread");
  }
});

test("不自动续线，失去本人原话、明确退出、流产、错档和圆桌授权各照原边界", () => {
  for (const [, { rt, api }] of pairs) {
    const first = vote(rt, init(rt), a, "starting");
    const s = merge(rt, first, script("铺开"), 2);
    assert.equal(vote(rt, s, b, "starting").macro.funnel?.mode, "candidate");
    assert.equal(vote(rt, s, b, "observing").macro.funnel?.mode, "spread");
    for (const t of [{ ...b, recentTurns: b.recentTurns.slice(1) },
      { ...b, recentTurns: [b.recentTurns[0], ...b.recentTurns] }]) {
      assert.deepEqual(menu(rt, s, t), []);
      assert.equal(vote(rt, s, t, "F1").macro.funnel?.mode, "spread");
    }
    const ticket = rt.buildSyncPrompt(b, s).reviewedChoice;
    assert.equal(submit(rt, s, b, { player_stance: "F1" }, {
      reviewedChoice: { ...ticket, binding: "elsewhere" },
    }).macro.funnel?.mode, "spread");
    assert.deepEqual(menu(rt, merge(rt, first, script("流产"), 2), b), []);
    assert.deepEqual(menu(rt, merge(rt, vote(rt, first, b, "withdrawing"), script("铺开"), 4), c), []);
    const directed = api.adoptDirectedDraftState(s, { id: "OBS", title: "开馆", beats: [
      { goal: "校工开门", onstageCue: "门开了" }, { goal: "进场", onstageCue: "观众进场" },
    ] }, 2, "WR");
    assert.equal(rt.buildSyncPrompt(b, directed).reviewedChoice, undefined);
    assert.equal(stage(rt, merge(rt, directed, script("铺开"), 2)).stageMode, "directed_beat");
  }
});

test("转场先搁置，场记在变化后的实况中照原编号选回整卡和微痕，不能自动补首卡", () => {
  for (const [{ rt: old }, { rt }] of pairs) {
    const s = init(rt), id = lookup(s, offer), tr = lookup(s, trace);
    const changed = submit(rt, s, a, { ...play(id, tr), scene_shifted: true });
    assert.equal(stage(rt, changed).selectedSparkIds.length, 0);
    assert.ok(changed.micro.lastEmptyPickDiagnostics?.includes("premise_unconfirmed:" + id));
    const held = submit(rt, changed, b, play());
    assert.equal(stage(rt, held).selectedSparkIds.length, 0);
    assert.equal(held.macro.sparks.find(x => x.id === id)?.status, "available");
    const q = rt.buildSyncPrompt(c, held);
    assert.match(q.userPrompt, /核清整张仍适用/);
    assert.doesNotMatch(q.systemPrompt + q.userPrompt, /[+~]ID|照递选|撤原办法仅递/);
    const was = submit(old, held, c, play(id, tr));
    assert.equal(stage(old, was).selectedSparkIds.length, 0);
    const restored = submit(rt, held, c, play(id, tr));
    const out = stage(rt, restored);
    assert.equal(out.selectedSparkIds.join(), [id, tr].join());
    for (const bit of [offer, when, trace]) assert.ok(out.d0Text.includes(bit), bit);
    for (const bit of [secret, other, "展馆里起了风", "核清整张"]) assert.ok(!out.d0Text.includes(bit), bit);
    const again = submit(rt, restored, c, { ...play("+" + id), scene_shifted: true });
    assert.equal(stage(rt, again).selectedSparkIds.length, 0);
  }
});

test("转场后的复核绑定聊天、楼层、场面和卡面，缺少明确的当前答复不能放行", () => {
  for (const [, { rt }] of pairs) {
    const s = submit(rt, init(rt), a, { scene_shifted: true });
    const id = lookup(s, offer);
    const offeredPremises = new Map();
    rt.buildSyncPrompt(b, s, { offeredPremises });
    for (const scene_shifted of [true, null, undefined, "false", 0])
      assert.equal(stage(rt, submit(rt, s, b, { ...play(id), scene_shifted })).selectedSparkIds.length, 0);
    assert.equal(stage(rt, submit(rt, s, b, play(id), { offeredPremises: undefined })).selectedSparkIds.length, 0);
    assert.equal(stage(rt, submit(rt, s, c, play(id), { offeredPremises })).selectedSparkIds.length, 0);
    for (const edit of [
      (v: State) => { v.chatBindingKey = "elsewhere"; },
      (v: State) => { v.micro.topologyDriftFloor = 3; },
      (v: State) => { v.macro.sparks.find(x => x.id === id)!.trigger_hint = "改了条件"; },
      (v: State) => { v.macro.sparks.find(x => x.id === id)!.blockedLeak = true; },
    ]) {
      const v = structuredClone(s);
      edit(v);
      const attempt = submit(rt, v, b, play(id), { offeredPremises });
      assert.equal(stage(rt, attempt).selectedSparkIds.length, 0);
    }
  }
});

test("进行中不复述假约定，老版半张卡不复活。原办法退场不解锁后继，不牵连独立微痕", () => {
  for (const [{ rt: old }, { rt }] of pairs) {
    const s = init(rt), id = lookup(s, offer), tr = lookup(s, trace);
    const partial = submit(old, s, a, play("~" + id));
    assert.ok(stage(old, partial).d0Text.includes(stance));
    assert.ok(!stage(rt, partial).d0Text.includes(stance));
    assert.ok(!rt.buildSyncPrompt(b, partial).userPrompt.includes(stance));
    const progress = submit(rt, s, a, { ...play(id), in_progress_spark_ids: [id] });
    const z = stage(rt, progress);
    assert.match(z.d0Text, /进行中承接/);
    for (const bit of [offer, when, stance, secret]) assert.ok(!JSON.stringify(z).includes(bit), bit);
    for (const data of [
      play("~" + id, tr), { ...play(id, tr), consumed_spark_ids: [id], expired_spark_ids: [id] },
    ]) {
      const expired = submit(rt, s, a, data);
      const out = stage(rt, expired);
      assert.equal(out.selectedSparkIds.join(), tr);
      assert.ok(out.d0Text.includes(trace));
      assert.equal(expired.macro.sparks.find(x => x.id === id)?.status, "expired");
      for (const text of [out.d0Text, rt.buildSyncPrompt(b, expired).userPrompt])
        for (const bit of [offer, stance, "获奖者带画回家"]) assert.ok(!text.includes(bit), bit);
      const tick = rt.buildBrainTickPrompt(a, expired).userPrompt;
      assert.ok(tick.includes("原办法失效·仅原案，非事实") && tick.includes(stance));
      const replanned = merge(rt, expired, script("", beat, "长廊开放", "桑姨爱给画取名。"), 2);
      assert.ok(!rt.buildBrainTickPrompt(b, replanned).userPrompt.includes(stance));
    }
  }
});

test("公开条件按正面原文递出。含禁令的公开材料也不借引号绕过防火墙，不把后文缝到另一条件上", () => {
  for (const [, { rt }] of pairs) {
    const publicTerm = "成画只送给委托人本人";
    const text = "桑姨递来一封委托书，" + publicTerm + "。";
    const unsafe = "绝不主动透露" + secret;
    const tainted = "桑姨递来一封委托书，附注“" + unsafe + "，否则不给尾款”。";
    const trial = (method: string, trigger = when, attitude = "桑姨爱画星星。") => {
      const state = init(rt, script("", method, trigger, attitude));
      return stage(rt, submit(rt, state, a, play(lookup(state, method))));
    };
    const clear = trial(text);
    assert.ok(clear.d0Text.includes(publicTerm));
    const guarded = trial(tainted);
    assert.ok(guarded.d0Text.includes("桑姨递来一封委托书") && guarded.d0Text.includes("条件以实演为准"));
    for (const bit of [secret, "尾款", "附注"]) assert.ok(!JSON.stringify(guarded).includes(bit));
    const quoted = trial("桑姨收到一份委托，“限期交货，" + unsafe + "，过期作废”。");
    assert.ok(quoted.d0Text.includes("桑姨收到一份委托"));
    assert.ok(!quoted.d0Text.includes("限期交货") && !quoted.d0Text.includes("过期作废"));
    assert.equal(trial(unsafe).selectedSparkIds.length, 0);
    assert.equal(trial(text, unsafe).selectedSparkIds.length, 0);
    assert.ok(!trial(text, when, unsafe).d0Text.includes(secret));
  }
});

test("迟到构思只能在当前存档复核。场面再变、退出和旧半卡标记都不能把旧做法带回", () => {
  for (const [, { api, rt }] of pairs) {
    const live = init(rt);
    const draft = merge(rt, live, script("", beat, "长廊开放", "桑姨爱给画取名。"), 2);
    const id = lookup(draft, beat);
    const ideas = api.collectLateIdeas(live, draft, 2, api.computeDirectivesSig(live.directives));
    assert.ok(ideas);
    const projected = api.reviewLateIdeas(live, ideas);
    const offeredPremises = new Map();
    rt.buildSyncPrompt(b, projected, { offeredPremises });
    const accept = api.reviewLateIdeas(live, ideas, play(id));
    assert.ok(stage(rt, submit(rt, accept, b, play(id), { offeredPremises })).d0Text.includes(beat));
    for (const data of [play("~" + id), { ...play(id), scene_shifted: true },
      { ...play(id), expired_spark_ids: [id] }, { ...play(id), next_stage_mode: "live_scene" }])
      assert.equal(api.reviewLateIdeas(live, ideas, data), live);
    const shifted = submit(rt, live, b, { scene_shifted: true });
    assert.equal(api.reviewLateIdeas(shifted, ideas, play(id)), shifted);
    assert.equal(rt.mergeBrainPayload(shifted, rt.parseBrainProseOutput(script()), 2, false).accepted, false);
  }
});

test("建档和重编都让编剧考虑人物稍后的办法。正文、场记不收到后台草稿题", () => {
  for (const [, { rt }] of pairs) {
    const s = init(rt);
    for (const p of [rt.buildBrainInitPrompt(a, rt.createDefaultState("fixture::test")), rt.buildBrainTickPrompt(a, s)]) {
      for (const useArmor of [false, true]) {
        const body = rt.buildProviderRequestBody({ profile: { provider: "openai", model: "offline" }, ...p, expectJson: false, useArmor });
        const text = JSON.stringify(body);
        for (const m of ["拿掉原定开场", "正面约法", "哪怕引子从未发生", "各自喜欢其中哪一段", "首选交出当下值得亲历的部分"])
          assert.ok(text.includes(m), m);
        assert.equal(!!body.tools, useArmor);
      }
    }
    const sync = rt.buildSyncPrompt(a, s);
    assert.match(sync.systemPrompt, /只填卡上原 ID/);
    assert.match(sync.systemPrompt, /在场未必听到/);
    for (const text of [sync.systemPrompt, stage(rt, s).d0Text]) assert.ok(!text.includes("拿掉原定开场"));
  }
});
