import { after, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import vm from "node:vm";
import type { D0PressureMode, NdeV5State } from "../../nde-v5/types";
import { probeBrowserScript } from "../agency-playtest/build-agency-playtest.mjs";
import { context, merge } from "../agency-playtest/test-support";
import { replaceExactOnce } from "../composition-playtest/transforms.mjs";
import { buildIntegration, integrateTwelve } from "./integration.mjs";

const dir = mkdtempSync(join(tmpdir(), "nde-handoff-"));
after(() => rmSync(dir, { recursive: true, force: true }));
const files = await buildIntegration(dir);

function load(path: string) {
  const pack = JSON.parse(readFileSync(path, "utf8"));
  const source = replaceExactOnce(pack.content, "\n})();\n",
    "\n return {Engine:_NdeV5Orchestrator, adoptDirectedDraftState, pauseDirectedState};\n})();\n", "handoff-host");
  const host = vm.runInNewContext(source, {
    console, setTimeout, clearTimeout, AbortController, URL, Headers, Response,
  }, { timeout: 5000 });
  return { pack, rt: probeBrowserScript(pack.content), ...host as {
    Engine: typeof import("../../nde-v5/orchestrator").NdeV5Orchestrator;
    adoptDirectedDraftState: typeof import("../../nde-v5/state").adoptDirectedDraftState;
    pauseDirectedState: typeof import("../../nde-v5/state").pauseDirectedState;
  } };
}
const pairs = [
  { base: load(files.twelve), now: load(files.integrated) },
  { base: load(files.twelveAtlas), now: load(files.integratedAtlas) },
];
type Runtime = ReturnType<typeof probeBrowserScript>;
type Bundle = ReturnType<typeof load>;
const presets = ["允许日常合演。", "主角的一切言行由我来写。", ""];
type Row = { content: string, should_scan: boolean };

function inject(bundle: Bundle, s: NdeV5State, input: string, preset = "", scan?: boolean,
                pressure: D0PressureMode = "auto", note = false) {
  const rows: Row[] = [];
  const host = { chat: [], name1: "苏乐", chatMetadata: {}, extensionSettings: {}, preset };
  const engine = new bundle.Engine({
    topWindow: {} as Window, getSTContext: () => host,
    injectPrompts: items => rows.push(...items as Row[]),
  });
  engine.state = structuredClone(s);
  if (scan !== undefined) engine.apiSettings.d0WorldbookScan = scan;
  engine.apiSettings.d0PressureMode = pressure;
  engine.syncBridgeToTavern(note, { latestUserInput: input });
  // Each build runs in its own realm. Compare the complete host records as data.
  return structuredClone(rows);
}
const text = (rows: Row[]) => rows.map(row => row.content).join("\n");

// Handwritten alternatives. No in-game classification and no simulated literary scores.
const bio = "老厂要关门了。苏乐上回修好了能从队伍背后穿过的送件车。";
const opening = "白班和夜班在长队两头都给老秦留了座。老秦拄着拐，把送件车拉到了白班背后。摇头机试转时，指针从白班扫向夜班，扫过的地方就拍完了。";
const closed = "老秦等镜头扫过白班，叫苏乐推他穿过队伍背后，在夜班又照了一次。两人都上了相，老秦把旧照送给苏乐。";
const condition = "两班人都在，正式合影还没开拍";
const concern = "老秦说过上次推车的人没照上。这回谁能让推车人也入镜，老合影原件就归谁。";
const plan = "来不及赶过去，老秦可以自己把椅子搬到两班中间。";
const secret = "旧相纸的夹层里签着黎小梅。";
const other = "旧相纸的夹层里签着乔素云。";
const follow = "暗房开放，师傅请两班人自己来印相。";
const followCard = follow + "｜适用时机：新底片洗好｜角色当下态度：师傅愿意教人。";
const card = (body = opening) => body + "｜适用时机：" + condition + "｜角色当下态度：" + concern;

function commit(rt: Runtime, cards: string, privateNote = secret, prev?: NdeV5State): NdeV5State {
  return merge(rt, prev ?? rt.createDefaultState("fixture::test"), [
    "===【导演便签】===", "卷名：最后的合照", "潮汐：涨潮发酵", "当前主调：老友重逢",
    "===【后台底牌与后手】===", "①【题材底色与红线】：小镇生活。",
    "②【远景主轴与长期关系】：两班人都舍不得老厂。",
    "③【当前中观一幕与选定局面】：" + (prev ? "拍摄结束。" : plan),
    "④【各方力场、热账与演化条件】：" + privateNote, "⑤【休眠闲笔仓】：无。",
    "===【当期台前风向与引子】===", "场域气压：热闹。", "关系与分寸：彼此相熟。",
    cards || "- 暂无新切口",
  ].join("\n"), prev ? 8 : 6);
}

function settle(rt: Runtime, s: NdeV5State, fields: object, floor = 8): NdeV5State {
  const checked = rt.validateAndSanitizeSyncResult(fields, { knownSparkIds: s.macro.sparks.map(x => x.id) });
  assert.ok(checked.ok, checked.reason);
  const shown = rt.compileAdvisoryCompass(s).selectedSparkIds;
  return rt.applySyncResult(rt.incrementShownSparks(s, shown, floor), checked.value, floor, 0, 4,
    { replyInputFloors: [floor - 1], hasReplyInputText: true }).state;
}

test("同一构思的两份交稿都能过。只有交出去的公开条件才进首轮，续演不重发起手", () => {
  for (const { base, now } of pairs) {
    const { rt } = now;
    const open = commit(rt, "1. " + card());
    const full = commit(rt, "1. " + card(closed));
    const input = "我来推。";
    const first = text(inject(now, open, input));
    assert.ok(first.includes(opening) && first.includes(condition) && first.includes(concern));
    assert.ok(!first.includes(closed) && !first.includes(plan) && !first.includes(secret));
    assert.ok(text(inject(now, full, input)).includes(closed));
    const id = open.macro.sparks[0].id;
    const s = settle(rt, open, {
      fact_line: "苏乐接过车把，老秦还没坐上去。", in_progress_spark_ids: [id],
      next_stage_mode: "play_picks", d0_pick_ids: [id],
    });
    for (const act of ["我先站在白班这头。", "我请徒弟接手。", "算了，大家挤个位置吧。"]) {
      const rows = inject(now, s, act);
      assert.deepEqual(rows, inject(base, s, act));
      const body = text(rows);
      assert.ok(body.includes(concern) && !body.includes(opening) && !body.includes(condition));
      assert.ok(!body.includes(closed) && !body.includes(plan) && !body.includes(secret));
    }
  }
});

test("夹层署名不同，正文和场记拿到的材料相同。答案只在编剧底牌里时，翻开原件也不能靠编译取到", () => {
  const direct = "当面讲好，我替他推车，他把旧照交给我。我拆开夹层。";
  const earned = "推车人也上了相，老秦交出了旧照。";
  for (const { now } of pairs) {
    const { rt } = now;
    const [a, b] = [secret, other].map(note => commit(rt, "1. " + card(), note));
    for (const input of [direct, "我从相纸翘边看到里面有字，借亮光仔细读。", "我不拍了。"]) {
      for (const scan of [true, false]) {
        const left = inject(now, a, input, "", scan);
        assert.deepEqual(left, inject(now, b, input, "", scan));
        assert.ok(!text(left).includes("黎小梅") && !text(left).includes("乔素云"));
      }
    }
    const ctx = context(direct, earned, bio, 8);
    const sync = rt.buildSyncPrompt(ctx, a);
    assert.equal(sync.userPrompt, rt.buildSyncPrompt(ctx, b).userPrompt);
    assert.ok(sync.userPrompt.includes(earned) && !sync.userPrompt.includes("黎小梅"));
    for (const s of [a, b]) {
      const paid = settle(rt, s, { fact_line: earned, consumed_spark_ids: [s.macro.sparks[0].id],
        next_stage_mode: "live_scene", d0_pick_ids: [] });
      const tick = rt.buildBrainTickPrompt(ctx, paid).userPrompt;
      assert.ok(tick.includes(earned) && tick.includes(s === a ? secret : other));
      const next = text(inject(now, paid, direct));
      assert.ok(!next.includes("黎小梅") && !next.includes("乔素云"));
    }
    // Previously established in the story, hence legal to supply as public material again.
    const known = "旧照署名黎小梅，已由本人当众认领。";
    const paid = settle(rt, a, { fact_line: known, next_stage_mode: "live_scene", d0_pick_ids: [] });
    const renewed = commit(rt, "1. " + known + "她带来了自己的那张。｜适用时机：相认后", "无。", paid);
    assert.ok(text(inject(now, renewed, "去看看她那张。")).includes(known));
  }
});

test("先后依赖只能控制候场。顺利拍完与自行放弃都能撤下前卡，场记复核后才有下一次机会", () => {
  for (const { now: { rt } } of pairs) {
    const locked = commit(rt, "1. [L1] " + card() + "\n2. [L2][前置：L1] " + followCard);
    const [a, b] = locked.macro.sparks;
    assert.deepEqual(Array.from(b.requiresSparkIds ?? []), [a.id]);
    for (const success of [true, false]) {
      const fact = success ? "两班人都上了相，师傅收好新底片。" : "两班人都不愿再照，师傅把相机收了。";
      const ctx = context("我在外面等。", fact, bio, 8);
      assert.ok(!rt.buildSyncPrompt(ctx, locked).userPrompt.includes(follow));
      const after = settle(rt, locked, { fact_line: fact, consumed_spark_ids: [a.id],
        next_stage_mode: "play_picks", d0_pick_ids: [b.id] });
      const guide = rt.compileAdvisoryCompass(after);
      assert.equal(guide.stageMode, "unreviewed_hold_blank");
      assert.ok(!guide.d0Text.includes(follow));
      const nextCtx = context("散场了？", success ? "新底片洗好了。" : "师傅回家了。", bio, 10);
      assert.ok(rt.buildSyncPrompt(nextCtx, after).userPrompt.includes(follow));
      const second = settle(rt, after, success
        ? { fact_line: "新底片洗好了。", next_stage_mode: "play_picks", d0_pick_ids: [b.id] }
        : { fact_line: "师傅回家了。", next_stage_mode: "live_scene", expired_spark_ids: [b.id], d0_pick_ids: [] }, 10);
      assert.equal(rt.compileAdvisoryCompass(second).d0Text.includes(follow), success);
    }
    // A parallel public offer was available to Sync all along. No need for a Tick.
    const ready = commit(rt, "1. " + card() + "\n2. " + followCard);
    const fact = "合照已经拍好，下午新底片洗出来了。";
    assert.ok(!rt.compileAdvisoryCompass(ready).d0Text.includes(follow));
    assert.ok(rt.buildSyncPrompt(context("下午再来。", fact, bio, 8), ready).userPrompt.includes(follow));
    const picked = settle(rt, ready, { fact_line: fact, consumed_spark_ids: [ready.macro.sparks[0].id],
      next_stage_mode: "play_picks", d0_pick_ids: [ready.macro.sparks[1].id] });
    assert.ok(rt.compileAdvisoryCompass(picked).d0Text.includes(follow));
    assert.equal(picked.macro.lastBrainFloor, 6);
  }
});

test("开局、转场与重编。正文替人答应与本人委托可以留下相同场记，核对授权仍要有本人原话", () => {
  const intro = "厂门外，照相师傅来借旧照片办展。";
  const prose = "第二天，师傅把苏乐答应出借原件的事告诉了馆长。";
  const hearsay = "师傅告诉馆长苏乐答应出借原件。";
  const acts = ["我先看看展厅。", "我把原件借给你展出，去跟馆长说吧。"];
  for (const { now: { rt } } of pairs) {
    for (const input of acts) {
      const first = rt.buildBrainInitPrompt(context("回厂看看。", intro, bio, 6),
        rt.createDefaultState("fixture::test")).userPrompt;
      assert.ok(first.includes(bio) && first.includes(intro));
      const s = commit(rt, "1. " + card());
      const ctx = context(input, prose, bio, 8);
      const sync = rt.buildSyncPrompt(ctx, s).userPrompt;
      assert.ok(sync.includes(input) && sync.includes(prose));
      const moved = settle(rt, s, { fact_line: hearsay, scene_shifted: true,
        expired_spark_ids: [s.macro.sparks[0].id], next_stage_mode: "live_scene", d0_pick_ids: [] });
      const tick = rt.buildBrainTickPrompt(ctx, moved).userPrompt;
      assert.ok(tick.includes("[F7 user] 【玩家输入】\n" + input));
      assert.ok(tick.includes("[F8 assistant] 【正文实演·前接F7】\n" + prose));
      assert.ok(tick.includes(hearsay) && tick.includes("玩家输入另见F7·不作授权"));
      assert.ok(!tick.includes(acts.find(x => x !== input)!));
      const onstage = rt.compileAdvisoryCompass(moved).d0Text;
      for (const value of [hearsay, input, opening, secret]) assert.ok(!onstage.includes(value));
    }
  }
});

const directedCue = "师傅招呼白班的人先就位。";
const nextCue = "师傅开门收胶卷。";
function authorize(bundle: ReturnType<typeof load>, s: NdeV5State) {
  return bundle.adoptDirectedDraftState(s, {
    id: "PHOTO", title: "两班合照", beats: [
      { goal: "集合拍照", onstageCue: directedCue },
      { goal: "安排冲洗", onstageCue: nextCue },
    ],
  }, 6, "WR_1");
}

test("普通、续演、微痕、现场自发互动及留白都不改变宿主权限，整合前后注入一致", () => {
  for (const { base, now } of pairs) {
    const { rt } = now;
    const s = commit(rt, "1. " + card());
    const id = s.macro.sparks[0].id;
    const ongoing = settle(rt, s, { fact_line: "老秦挪到车边。", in_progress_spark_ids: [id],
      next_stage_mode: "play_picks", d0_pick_ids: [id] });
    const mark = "车把上还缠着去年那块旧胶布。";
    const extra = structuredClone(s);
    extra.macro.sparks.push({ ...extra.macro.sparks[0], id: "TR_6_1", sourceType: "trace", onstage_spark: mark,
      characterStance: "", shownCount: 0, lastShownFloor: 0 });
    const trace = settle(rt, extra, { next_stage_mode: "play_picks", d0_pick_ids: [id, "TR_6_1"] });
    assert.ok(rt.compileAdvisoryCompass(trace).d0Text.includes(mark));
    const unrelated = commit(rt, "1. " + followCard);
    const live = settle(rt, unrelated, { fact_line: opening, next_stage_mode: "live_scene", d0_pick_ids: [] });
    assert.equal(rt.compileAdvisoryCompass(live).stageMode, "live_scene");
    const blank = settle(rt, s, { next_stage_mode: "climax_blank", d0_pick_ids: [] });
    assert.equal(rt.compileAdvisoryCompass(blank).stageMode, "climax_blank");
    for (const state of [s, ongoing, trace, live, blank]) {
      for (const scan of [true, false]) {
        const expected = inject(base, state, "我坐下。", "", scan);
        assert.ok(expected.length);
        if (state === live || state === blank) {
          for (const fragment of [opening, concern, follow, mark]) assert.ok(!text(expected).includes(fragment));
        }
        for (const pre of presets) {
          for (const input of ["我坐下。", "我想自己挑个时机推。", "小赵你全权安排吧。"]) {
            assert.deepEqual(inject(now, state, input, pre, scan), expected);
          }
        }
      }
    }
  }
});

test("按宿主实际注入复现分区下圆桌授权边界丢失。整合后只进非扫描区一次，保留撤回、跳拍与下一拍", () => {
  const guard = "若玩家本轮明确改道或跳过本拍";
  const input = "先不拍了。";
  for (const { base, now } of pairs) {
    assert.equal(now.pack.enabled, false);
    assert.notEqual(now.pack.id, base.pack.id);
    assert.throws(() => integrateTwelve(now.pack));
    assert.throws(() => integrateTwelve({ ...base.pack,
      content: base.pack.content.replace("scanCueLines.push(beatTitle, beatRow);", "") }), /directed:scoped-header/);
    const s = authorize(base, commit(base.rt, "1. " + card()));
    const old = inject(base, s, input);
    assert.deepEqual(old.map(r => r.should_scan), [false, true]);
    assert.ok(old[1].content.includes(directedCue) && !text(old).includes(guard));
    assert.ok(base.rt.compileAdvisoryCompass(s).d0Text.includes(guard));
    for (const preset of presets) for (const pressure of ["auto", "subtle", "guided", "assertive"] as const) {
      const whole = inject(now, s, input, preset, false, pressure);
      assert.deepEqual(whole, inject(base, s, input, preset, false, pressure));
      assert.equal(text(whole).split(guard).length, 2);
      const rows = inject(now, s, input, preset, true, pressure);
      assert.deepEqual(rows.map(r => r.should_scan), [false, true]);
      assert.deepEqual(rows[1], inject(base, s, input, preset, true, pressure)[1]);
      assert.equal(text(rows).split(guard).length, 2);
      assert.ok(rows[0].content.includes(guard) && rows[0].content.includes("严禁替玩家代做决定"));
      assert.ok(rows[1].content.includes(directedCue) && !text(rows).includes(nextCue));
      for (const fragment of [secret, opening, concern, preset].filter(Boolean)) assert.ok(!text(rows).includes(fragment));
    }
    for (const step of [{ action: "completed" }, { action: "jumped_to", next_beat: 2 }]) {
      const next = settle(now.rt, s, { fact_line: "两班合影完毕。", directed_step: step,
        next_stage_mode: "play_picks" });
      const forwarded = text(inject(now, next, "我去暗房。"));
      assert.ok(forwarded.includes(nextCue) && forwarded.includes(guard) && !forwarded.includes(directedCue));
    }
    const left = settle(now.rt, s, { fact_line: "苏乐离厂，放弃合影。",
      directed_step: { action: "off_track" }, next_stage_mode: "live_scene", d0_pick_ids: [] });
    assert.equal(left.macro.funnel?.directed?.status, "paused");
    const paused = now.pauseDirectedState(s, 8);
    for (const rows of [inject(now, paused, input), inject(now, left, input),
      inject(now, s, input, "", true, "auto", true)]) {
      assert.ok(rows.length && !text(rows).includes(guard) && !text(rows).includes(directedCue));
    }
  }
});

// Run the bundled host, including post-receive scheduling and the actual
// parser. HTTP completion order is controlled by the test, not wall time.
async function delayedHost({ Engine }: Bundle, branch: "delete" | "review" | "init" | "generating") {
  const chat = [{ is_user: false, mes: bio }];
  const host = { chatId: "local", name1: "苏乐", name2: "旁白", chatMetadata: {},
    extensionSettings: {}, chat, characters: [{ name: "旁白", description: bio }], characterId: 0 };
  const handlers: Record<string, (...args: unknown[]) => void> = {};
  const prompts: string[] = [];
  let release!: () => void;
  let waiting = false, brainCount = 0, injection = "";
  const delayed = new Promise<void>(r => { release = r; });
  const e = new Engine({
    topWindow: {} as Window, getSTContext: () => host,
    injectPrompts: rows => { injection = text(rows as Row[]); },
    eventOn: (key, fn) => { handlers[key] = fn; },
    fetchImpl: async (_, init) => {
      const body = JSON.parse(String(init!.body));
      if (body.model === "brain") {
        if (++brainCount === (branch === "init" ? 1 : 2)) {
          waiting = true;
          await delayed;
        }
        const result = ["===【导演便签】===", "卷名：合照", "潮汐：涨潮发酵", "当前主调：老友重逢",
          "===【后台底牌与后手】===", "①【题材底色与红线】：小镇生活。", "②【远景主轴与长期关系】：两班人都舍不得老厂。",
          "③【当前中观一幕与选定局面】：拍照。", "④【各方力场、热账与演化条件】：" + plan, "⑤【休眠闲笔仓】：无。",
          "===【当期台前风向与引子】===", "场域气压：热闹。", "关系与分寸：彼此相熟。",
          "1. " + (brainCount === 1 ? card() : followCard)].join("\n");
        const fn = { name: "nde_deliver_result", arguments: JSON.stringify({ result }) };
        return Response.json({ choices: [{ finish_reason: "tool_calls", message: { tool_calls: [{ function: fn }] } }] });
      }
      prompts.push(JSON.stringify(body.messages));
      const first = prompts.length === 1 && branch !== "init";
      const choice = branch === "review" && prompts.length === 3;
      const content = JSON.stringify({ fact_line: prompts.length === 2 ? closed : "苏乐来到厂门口。",
        fact_epistemic: "fact", fact_certainty: "confirmed", intensity: "calm", consumed_spark_ids: [],
        next_stage_mode: first ? "replan_urgent" : choice ? "play_picks" : "live_scene",
        d0_pick_ids: choice ? ["SP_6_1"] : [], scene_shifted: first });
      return Response.json({ choices: [{ finish_reason: "stop", message: { content } }] });
    },
  });
  e.loadStateFromChat();
  for (const model of ["brain", "sync"] as const) Object.assign(e.apiSettings[model], { model,
    provider: "openai", baseUrl: "https://example.invalid", apiKey: "offline",
    antiRefusalMode: model === "brain" ? "tool_armor" : "off", proxyMode: "direct" });
  e.bindTavernEvents();
  const until = async (done: () => boolean) => {
    for (let i = 0; i < 500; i++) {
      if (done()) return;
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    assert.fail(e.statusBanner);
  };
  const step = async (mes: string) => {
    chat.push({ is_user: true, mes: "我过去看看。" });
    await handlers.generation_started("normal", {}, false);
    chat.push({ is_user: false, mes });
    await handlers.message_received(chat.length - 1);
  };
  await step("广播叫两班人在厂门口集合。");
  await until(() => branch === "init" ? waiting : e.state.macro.initialized);
  await step(opening);
  if (branch === "init") {
    release();
    await until(() => e.state.micro.lastSyncedFloor === 4);
    assert.equal(brainCount, 1);
    assert.equal(prompts.length, 1);
    return;
  }
  await until(() => waiting);
  if (branch === "generating") {
    const delivered = e.state.d0AuditTrail?.find(entry => entry.floor === 4);
    assert.ok(delivered?.injectedIds.length);
    for (const id of delivered.injectedIds) {
      assert.equal(e.state.macro.sparks.find(s => s.id === id)?.lastShownFloor, 4);
    }
    // The player sent F5 before the F4 plan was ready. The F6 model is
    // still writing when the plan arrives and changes the live preview.
    await handlers.generation_started("normal", {}, false);
    chat.push({ is_user: true, mes: "我来推车。" });
    await handlers.message_sent(5);
    assert.ok(!injection.includes(follow));
    release();
    await until(() => !e.busyKind);
    const id = e.state.macro.sparks.find(s => s.onstage_spark.includes(follow))?.id;
    assert.ok(id);
    assert.ok(e.lastShownSparkIds.includes(id));
    chat.push({ is_user: false, mes: closed });
    await handlers.message_received(6);
    await until(() => e.state.micro.lastSyncedFloor === 6);
    const audit = e.state.d0AuditTrail?.find(entry => entry.floor === 6);
    assert.ok(audit?.syncOutcome?.ok);
    assert.ok(!audit.injectedIds.includes(id));
    assert.equal(e.state.macro.sparks.find(s => s.id === id)?.shownCount, 0);
    return;
  }
  await step(closed);
  await until(() => e.state.micro.lastSyncedFloor === 6);
  const before = JSON.stringify([e.state.macro, e.state.micro, e.state.checkpoints, injection]);
  release();
  await until(() => !e.busyKind);
  assert.equal(JSON.stringify([e.state.macro, e.state.micro, e.state.checkpoints, injection]), before);
  assert.ok(!injection.includes(follow));
  if (branch === "delete") {
    for (const i of [6, 5]) { chat.pop(); await handlers.message_deleted(i); }
    const reload = new Engine({ topWindow: {} as Window, getSTContext: () => host });
    reload.loadStateFromChat();
    for (const state of [e.state, reload.state]) {
      assert.equal(state.micro.lastSyncedFloor, 4);
      assert.ok(!state.micro.recentFacts.some(f => f.floor === 6));
    }
  }
  await step("苏乐和大伙打了个招呼。");
  await until(() => prompts.length === 3 && !e.busyKind);
  assert.equal(prompts[2].includes(follow), branch === "review");
  if (branch === "delete") assert.ok(!prompts[2].includes(closed));
  else {
    assert.ok(injection.includes(follow), e.statusBanner);
    assert.equal(e.state.micro.lastSyncedFloor, 8);
    assert.equal(e.state.macro.lastBrainFloor, 2);
  }
}

test("实际宿主事件交错。旧任务不抢台、不倒签，下一位场记可以明选，迟到的开卷补结最新楼", async () => {
  await Promise.all(pairs.flatMap(({ now }) => (["delete", "review", "init"] as const)
    .map(branch => delayedHost(now, branch))));
});

test("正文已发送还没回来时换盒。新卡可以候场，不能冒领这一轮展示", async () => {
  await Promise.all(pairs.map(({ now }) => delayedHost(now, "generating")));
});
