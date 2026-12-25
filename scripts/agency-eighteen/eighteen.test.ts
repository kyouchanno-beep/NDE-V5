import assert from "node:assert/strict";
import { after, test } from "node:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import vm from "node:vm";
import { context, merge } from "../agency-playtest/test-support";
import { probeBrowserScript } from "../agency-playtest/build-agency-playtest.mjs";
import { replaceExactOnce } from "../composition-playtest/transforms.mjs";
import { buildEighteen, deriveEighteen } from "./build.mjs";

const dir = mkdtempSync(join(tmpdir(), "nde-eighteen-"));
after(() => rmSync(dir, { force: true, recursive: true }));
const files = await buildEighteen(dir);
function load(file: string) {
  const pkg = JSON.parse(readFileSync(file, "utf8"));
  const js = replaceExactOnce(pkg.content, "\n})();\n",
    "\nreturn {Engine:_NdeV5Orchestrator,rollbackToFloor,saveFloorCheckpoint,beginHistoryReview,computeBranchSig,normalizeProseForTimelineGuard};\n})();\n", "probe");
  const api = vm.runInNewContext(js, { console, setTimeout, clearTimeout, AbortController, URL, Response, Headers },
    { timeout: 5000 });
  return { pkg, rt: probeBrowserScript(pkg.content), api };
}
const baseline = load(files.seventeen);
const versions = [load(files.eighteen), load(files.eighteenAtlas)];
type Version = typeof baseline;
const earlier = "放映员请人给默片配话。";
const elsewhere = "木匠周末来量新椅子的尺寸。";
const idea = "阿瑜头一回买了张前排票，想听临别那段。电机修好了，试映时画里的火车刚停稳就开走了。";
const privateNote = "阿瑜还想留下一张票寄给姐姐。";
const story = (...cards: string[]) => [
  "===【导演便签】===", "卷名：幕布", "潮汐：涨潮发酵", "当前主调：放映",
  "===【后台底牌与后手】===", "①【题材底色与红线】：小城。", "②【远景主轴与长期关系】：同行。",
  "③【当前中观一幕与选定局面】：重映。", "④【各方力场、热账与演化条件】：" + privateNote,
  "⑤【休眠闲笔仓】：无。", "===【当期台前风向与引子】===",
  "场域气压：观众陆续进场。", "关系与分寸：互相搭过班。", "世界重力：雨天改在室内放映。",
  ...cards.map((text, i) => (i + 1) + ". " + text + "｜适用时机：" + (text === elsewhere ? "周末" : "放映前")),
].join("\n");
const start = (v: Version) => merge(v.rt, v.rt.createDefaultState("fixture::test"), story(earlier, elsewhere), 0);
const response = (fields: object = {}) => ({
  fact_line: "阿瑜在试机。", fact_epistemic: "fact", fact_certainty: "confirmed",
  fact_involved: ["阿瑜"], fact_holders: ["阿瑜"], player_stance: "observing", intensity: "calm",
  scene_shifted: false, next_stage_mode: "live_scene", consumed_spark_ids: [], d0_pick_ids: [], ...fields,
});

test("新旧脚本可分开回退。Init、Tick、工具壳和场记用同一套现有字段", () => {
  const t = context("这回我来。", "幕布拉开了。");
  const keys = (v: Version) => Object.keys(JSON.parse(v.rt.buildSyncPrompt(t, start(v),
    { missedAssistantFloors: [] }).systemPrompt.split("仅输出严格合法 JSON（不要多余解释）：").at(-1)));
  for (const v of versions) {
    assert.equal(v.pkg.enabled, false);
    assert.equal(v.rt.spec.scriptId, v.pkg.id);
    assert.ok(v.rt.spec.id.startsWith("v5-agency-18"));
    assert.throws(() => deriveEighteen(v.pkg), /十七稿/);
    assert.throws(() => deriveEighteen({ ...baseline.pkg, content: baseline.pkg.content.replace("现场仍在进行】核对", "旧模板") }));
    assert.deepEqual(keys(v), keys(baseline));
    for (const p of [v.rt.buildBrainInitPrompt(t, v.rt.createDefaultState("fixture::test")), v.rt.buildBrainTickPrompt(t, start(v))]) {
      for (const useArmor of [false, true]) {
        const body = v.rt.buildProviderRequestBody({ profile: { provider: "openai", model: "offline" }, ...p, expectJson: false, useArmor });
        const text = JSON.stringify(body);
        assert.equal(!!body.tools, useArmor);
        for (const term of ["让他先做到自己能做的一步", "各人确实收到", "公开条件放在一起", "别替玩家用掉它"])
          assert.ok(text.includes(term), term);
        assert.ok(!text.includes(idea));
      }
    }
  }
});

// An unrelated secret and a later question. Both labels really are
// "fact/confirmed" in the dangerous reply. Omission is a separate case.
test("听过匿名约定、问有没有认出、事后收到更正，分别核到下一份编剧输入", () => {
  const past = "校对员亲手在匿名稿上封了真名。";
  const question = "校对员问评委后来有没有认出作者。";
  const guess = "校对员来收稿，她从未听说这次评选要匿名。";
  const bad = response({ fact_line: guess, fact_involved: ["校对员", "评委"],
    fact_holders: ["评委", "校对员（不了解匿名约定）"], scene_shifted: true });
  for (const v of versions) {
    const { rt, api } = v;
    const prior = start(v);
    prior.macro.dormantFacts = [{ floor: 2, fact: past, holders: ["校对员"], certainty: "confirmed",
      epistemicType: "fact", source: "brain", archivedAtFloor: 4, id: "DM_2" }];
    const t = context("我去取稿。", question, "出版社", 36);
    const branchSig = api.computeBranchSig({ chatBindingKey: t.chatBindingKey, floor: 36,
      swipeId: 0, proseAnchor: api.normalizeProseForTimelineGuard(question) });
    const apply = (version: Version, data: object) =>
      version.rt.applySyncResult(prior, data, 36, 0, 5, { branchSig, replyInputFloors: [35] }).state;
    const original = apply(baseline, bad);
    const old = baseline.rt.buildBrainTickPrompt(t, original).userPrompt;
    assert.ok(old.includes(guess) && old.includes(past));
    const frozen = JSON.stringify(original);
    const protectedRead = rt.buildBrainTickPrompt(t, original).userPrompt;
    assert.ok(!protectedRead.includes(guess) && protectedRead.includes(past));
    assert.equal(JSON.stringify(original), frozen);
    const checked = rt.validateAndSanitizeSyncResult(bad);
    assert.ok(checked.ok);
    for (const result of [bad, checked.value, { ...bad, brief_for_brain: guess }]) {
      const state = apply(v, result);
      const f = state.micro.recentFacts.at(-1);
      assert.equal(f.certainty, "uncertain");
      assert.equal(f.fact, guess);
      assert.ok(!f.holders?.length);
      assert.equal(state.micro.topologyDriftFloor, 36);
      assert.ok(!state.micro.topologyDriftReason.includes(guess));
      const p = rt.buildBrainTickPrompt(t, state).userPrompt;
      for (const bit of [past, question, "知情/持有者：校对员", "[待复核]", f.id]) assert.ok(p.includes(bit), bit);
      assert.ok(!p.includes(guess) && !p.includes("不了解匿名约定"));
      assert.ok(!rt.compileAdvisoryCompass(state).d0Text.includes(past));
      const later = context("我在听。", "秘书转告校对员，评委认错了人。", "出版社", 38);
      const input = { ...later, recentTurns: [...t.recentTurns, ...later.recentTurns] };
      const sync = rt.buildSyncPrompt(input, state);
      assert.ok(sync.userPrompt.includes(question) && !sync.userPrompt.includes(guess));
      assert.ok(sync.userPrompt.includes("可核对消息来路") && sync.userPrompt.includes("严禁把上一轮旧事重复核销"));
      const now = rt.applySyncResult(state, response({ fact_line: later.latestAssistantTurn!.proseExcerpt,
        fact_involved: ["秘书", "校对员", "评委"], fact_holders: ["秘书", "校对员"] }), 38).state;
      const rec = now.micro.recentFacts.at(-1);
      assert.equal(rec.certainty, "confirmed");
      assert.deepEqual(Array.from(rec.holders), ["秘书", "校对员"]);
      const next = rt.buildBrainTickPrompt(input, now).userPrompt;
      assert.ok(next.includes("认错了人") && next.includes(past) && !next.includes(guess));
      const partial = rt.buildBrainTickPrompt({ ...t, recentTurns: t.recentTurns.map(r => ({ ...r, wasTruncated: true })) }, state).userPrompt;
      assert.ok(partial.includes("[待复核] " + guess));
      const outOfView = rt.buildBrainTickPrompt(context("我去交稿。", "办公室开门了。", "出版社", 60), state).userPrompt;
      assert.ok(outOfView.includes("[待复核] " + guess) && !outOfView.includes("不了解匿名约定"));
      const session = {
        resolveLiveChatIdentity: () => ({ isReliable: true, bindingKey: t.chatBindingKey, chatId: t.chatId }),
        apiSettings: rt.createDefaultApiSettings(), host: { getSTContext: () => ({ chat: { 36: { mes: question } } }) },
      };
      const historyReview = api.beginHistoryReview(t, state, session);
      const prompt = rt.buildBrainTickPrompt(t, state, "", { historyReview }).userPrompt;
      assert.equal(historyReview.seal(prompt)?.(state, 36, { id: f.id }), f);
      assert.equal(historyReview.seal(prompt.replaceAll(question, ""))?.(state, 36, { id: f.id }), undefined);
    }
  }
});

test("原样名字可记共同知情，局部转告、确有依据的未知与误信仍可区分。缺标签与漏跑补记不默认证实", () => {
  for (const v of versions) {
    const { rt } = v;
    const a = response({ fact_line: "原文明确叙述领航员没听到改道通知。", fact_involved: ["领航员"], fact_holders: [] });
    const b = response({ fact_line: "水手相信前路封航。", fact_epistemic: "belief", fact_involved: ["水手"], fact_holders: ["水手"] });
    for (const [data, status] of [
      [a, "confirmed"], [b, "confirmed"], [{ ...a, fact_certainty: undefined }, "uncertain"],
      [{ ...a, fact_epistemic: undefined }, "uncertain"], [{ ...a, fact_epistemic: "??" }, "uncertain"],
      [{ ...a, fact_holders: ["船长"] }, "uncertain"], [{ ...b, fact_certainty: "uncertain" }, "uncertain"],
      [{ ...b, fact_line: "船长认为水手早就知道封航。", fact_holders: ["船长"] }, "confirmed"],
    ] as const) {
      const checked = rt.validateAndSanitizeSyncResult(data);
      assert.ok(checked.ok);
      const s = rt.applySyncResult(start(v), checked.value, 6).state;
      const row = s.micro.recentFacts.at(-1);
      assert.equal(row.certainty, status);
      if (data.fact_epistemic === "belief") {
        assert.equal(row.epistemicType, "belief");
        const text = rt.buildBrainTickPrompt(context("嗯", "风大了。"), s).userPrompt;
        assert.ok(text.includes("[主观]") && text.includes("知情/持有者：" + data.fact_holders[0]));
      }
    }
    const checks = rt.validateAndSanitizeSyncResult(response({ recovered_facts: [
      { floor: 2, fact: "未核明来源。" }, { floor: 4, fact: "收到通报。", epistemic_type: "fact", certainty: "confirmed",
        involved: ["船长", "领航员"], holders: ["船长"] },
    ] }));
    const state = rt.applySyncResult(start(v), checks.value, 6, 0, 5, {
      allowedCatchupFloors: [{ floor: 2, swipeId: 0 }, { floor: 4, swipeId: 0 }],
    }).state;
    assert.deepEqual(Array.from(state.micro.recentFacts, (f: { certainty: string }) => f.certainty),
      ["uncertain", "confirmed", "confirmed"]);
  }
});

// Control order rather than sleeping. Use the bundled host and real
// parse/settle/commit path. Only the two HTTP endpoints are stand-ins.
function gate() {
  let open!: () => void;
  const wait = new Promise<void>(resolve => { open = resolve; });
  return { wait, open };
}
type Pending = { ready: ReturnType<typeof gate>; hold: ReturnType<typeof gate>; done: Promise<boolean>; sent: boolean };
function cinema(v: Version, prior = 4) {
  let s = start(v);
  const [current, future] = s.macro.sparks;
  const id = current.id;
  const host = { chatId: "limited", name1: "苏乐", name2: "旁白", chatMetadata: {}, extensionSettings: {},
    chat: [{ mes: "影厅", is_user: false }] };
  function append() {
    const f = host.chat.length + 1;
    host.chat.push({ mes: "再来一次，我想改一改第" + f + "场的词。", is_user: true },
      { mes: "阿瑜替我摇慢了第" + f + "场。", is_user: false });
    return f;
  }
  for (let n = 1; n <= prior; n++) {
    const floor = append();
    const t = { ...context(host.chat[floor - 1].mes, host.chat[floor].mes, "影厅", floor),
      replyInputFloors: [floor - 1], recentTurns: host.chat.slice(1).map((row, i) => ({
        floor: i + 1, role: row.is_user ? "user" : "assistant", swipeId: 0, summary: "",
        proseExcerpt: row.mes, rawLength: row.mes.length,
      })) };
    const offeredPremises = new Map();
    const { reviewedChoice } = v.rt.buildSyncPrompt(t, s, { offeredPremises });
    const data = response({ player_stance: n === 1 ? "starting" : "F" + (floor - 3),
      next_stage_mode: "play_picks", in_progress_spark_ids: [id], d0_pick_ids: [id] });
    const applied = v.rt.applySyncResult(s, v.rt.validateAndSanitizeSyncResult(data,
      { knownSparkIds: [id, future.id] }).value, floor, 0, 5, { reviewedChoice, offeredPremises,
        replyInputFloors: t.replyInputFloors, hasReplyInputText: true });
    s = v.api.saveFloorCheckpoint(applied.state, floor);
  }
  assert.equal(s.macro.funnel.mode, "converged");
  const pending: Pending[] = [], sync: string[] = [], brain: string[] = [];
  let respond: () => Promise<Response>;
  const e = new v.api.Engine({ topWindow: {}, getSTContext: () => host, injectPrompts: () => {},
    fetchImpl: async (_: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body));
      if (body.model === "sync") {
        sync.push(JSON.stringify(body.messages));
        return respond();
      }
      assert.equal(body.model, "brain");
      const call = pending.at(-1)!;
      brain.push(JSON.stringify(body.messages));
      call.sent = true;
      call.ready.open();
      await call.hold.wait;
      const fn = { name: "nde_deliver_result", arguments: JSON.stringify({ result: story(idea) }) };
      return Response.json({ choices: [{ finish_reason: "tool_calls", message: { tool_calls: [{ function: fn }] } }] });
    } });
  e.loadStateFromChat();
  const profile = { provider: "openai", baseUrl: "https://example.invalid", proxyMode: "direct", apiKey: "offline" };
  Object.assign(e.apiSettings, { brainTriggerMode: "auto", maxCallsPerMinute: 100,
    sync: { ...profile, model: "sync", antiRefusalMode: "off" },
    brain: { ...profile, model: "brain", antiRefusalMode: "tool_armor" } });
  assert.equal(e.apiSettings.brainCooldownTurns, 5);
  e.state = { ...s, enabled: true, chatBindingKey: e.state.chatBindingKey };
  const run = e.runBrain.bind(e);
  e.runBrain = (...args: unknown[]) => {
    const job: Pending = { ready: gate(), hold: gate(), done: Promise.resolve(false), sent: false };
    pending.push(job);
    job.done = run(...args);
    return job.done;
  };
  const prepare = { next_stage_mode: "replan_now", player_stance: "F" + (prior * 2 - 1),
    in_progress_spark_ids: [id], brief_for_brain: "她想在台下看一回。" };
  async function syncFloor(data: object = {}, during?: Pending) {
    respond = async () => {
      if (during) await finish(during, false);
      return Response.json({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify(response(data)) } }] });
    };
    const index = pending.length;
    assert.equal(await e.runMicroSync(false), true, e.statusBanner);
    const task = pending[index];
    if (task) {
      await Promise.race([task.ready.wait, task.done]);
      assert.ok(task.sent, e.statusBanner);
    }
    return task;
  }
  const stage = () => v.rt.compileAdvisoryCompass(e.state, { d0MaxPlotSparks: 1 });
  return { e, id, future, prepare, append, syncFloor, stage, sync, brain };
}
async function finish(task: Pending, accepted: boolean) {
  task.hold.open();
  assert.equal(await task.done, accepted);
}

test("常规重编及时合入。仅同场续演先候场，真正过时照旧撤下，紧急改道优先", async () => {
  for (const v of versions) for (const kind of ["prepare", "normal", "urgent"]) {
    const h = cinema(v);
    h.append();
    const job = await h.syncFloor(kind === "prepare" ? h.prepare : kind === "normal"
      ? { ...h.prepare, in_progress_spark_ids: [] } : { ...h.prepare, scene_shifted: true, next_stage_mode: "replan_urgent" });
    assert.equal(h.e.state.micro.staleOnstageDirection, kind !== "prepare");
    assert.ok(h.sync[0].includes("上回仍在续演"));
    if (kind === "prepare") {
      assert.ok(h.brain[0].includes("【现场仍在进行】") && h.brain[0].includes(elsewhere));
      assert.ok(h.stage().d0Text.includes("给他亲自试的机会"));
    }
    await finish(job, true);
    assert.equal(h.e.state.macro.lastBrainFloor, 10);
    assert.equal(h.stage().d0CuesText.includes(idea), kind !== "prepare");
    assert.equal(h.e.state.micro.lateReview, undefined);
  }
});

test("手动和暂停不邀请提前备戏，即使场记仍提议，后续核销仍能看见独立机会", async () => {
  for (const mode of ["manual", "paused"]) for (const v of versions) {
    const h = cinema(v);
    h.e.apiSettings.brainTriggerMode = mode;
    h.append();
    assert.equal(await h.syncFloor(h.prepare), undefined);
    assert.ok(!h.sync[0].includes("上回仍在续演"));
    assert.equal(h.e.state.micro.staleOnstageDirection, false);
    h.append();
    assert.equal(await h.syncFloor({ next_stage_mode: "play_picks", d0_pick_ids: [h.future.id] }), undefined);
    assert.ok(h.sync[1].includes(elsewhere) && h.stage().d0CuesText.includes(elsewhere));
    assert.equal(h.brain.length, 0);
  }
});

test("同一场续演的迟稿，无论选不选都不重叫编剧，旧的平行线不随之撤掉", async () => {
  for (const v of versions) for (const take of [true, false]) {
    const h = cinema(v);
    h.append();
    const job = await h.syncFloor(h.prepare);
    h.append();
    await finish(job, false);
    assert.ok(!h.stage().d0Text.includes(idea));
    const id = h.e.lateIdeas.sparks[0].id;
    assert.equal(await h.syncFloor(take ? { next_stage_mode: "play_picks", d0_pick_ids: [id] } : {}), undefined);
    assert.equal(h.stage().d0CuesText.includes(idea), take);
    assert.ok(!h.stage().d0Text.includes(privateNote));
    assert.ok(h.sync[1].includes(idea) && h.sync[1].includes(elsewhere));
    assert.equal(h.e.lateIdeas, undefined);
    assert.equal(h.e.state.macro.lastBrainFloor, 0);
    assert.equal(h.e.state.micro.turnsSinceBrain, 6);
    h.append();
    assert.equal(await h.syncFloor(), undefined);
    assert.equal(h.sync[2].includes(idea), take);
    assert.ok(h.sync[2].includes(elsewhere));
    assert.equal(h.brain.length, 1);
  }
});

test("旧稿到期，新稿在场记处理中才来。再一轮结算同时换场并续演，核过就不重复刷新，真正缺卡仍补", async () => {
  for (const v of [baseline, ...versions]) {
    const h = cinema(v, 11);
    h.append();
    const job = await h.syncFloor();
    h.append();
    assert.equal(await h.syncFloor({}, job), undefined);
    assert.ok(!h.sync[1].includes(idea) && !h.e.state.micro.lateReview);
    h.append();
    const again = await h.syncFloor({ scene_shifted: true });
    assert.ok(h.sync[2].includes(idea) && !h.stage().d0Text.includes(idea));
    assert.equal(h.e.state.micro.topologyDriftFloor, 28);
    assert.equal(h.e.state.micro.turnsSinceBrain, 14);
    if (v === baseline) {
      assert.equal(h.brain.length, 2);
      await finish(again, true);
      continue;
    }
    assert.equal(again, undefined);
    assert.equal(h.e.state.micro.lateReview.turn, 14);
    assert.equal(h.brain.length, 1);
    h.append();
    assert.equal(await h.syncFloor(), undefined);
    h.append();
    const refill = await h.syncFloor({ consumed_spark_ids: [h.id] });
    assert.equal(h.brain.length, 2);
    await finish(refill, true);
    assert.equal(h.e.state.micro.lateReview, undefined);
  }
});

test("核对随检查点回退。保底刷新会恢复，变局、指令与明确请求不等冷静期", async () => {
  for (const v of versions) {
    const h = cinema(v, 11);
    h.append();
    const job = await h.syncFloor();
    h.append();
    await finish(job, false);
    assert.equal(await h.syncFloor(), undefined);
    const { state: s, apiSettings: settings } = h.e;
    const wake = (state = s, wb = false, opts = {}) => v.rt.evaluateBrainWakeup(state, settings, 26, wb, opts).shouldWake;
    assert.equal(wake(), false);
    const rolled = v.api.rollbackToFloor(s, 24).state;
    assert.equal(rolled.micro.lateReview, undefined);
    assert.equal(wake(rolled), true);
    assert.equal(wake(s, true), true);
    assert.equal(wake(s, false, { controllerChanged: true }), true);
    assert.ok(wake({ ...s, directives: [{ id: "note", enabled: true, text: "另作安排" }] }));
    for (const update of [{ lastPartnerWakeDecision: "urgent" }, { pendingTopologyChange: true },
      { lastPartnerWakeDecision: "soft" }, { pendingConvergePierce: true }, { staleOnstageDirection: true }])
      assert.ok(wake({ ...s, micro: { ...s.micro, ...update } }));
    for (let turn = 1; turn <= settings.brainCooldownTurns; turn++) {
      h.append();
      const work = await h.syncFloor();
      if (turn < settings.brainCooldownTurns) assert.equal(work, undefined);
      else await finish(work, true);
    }
    assert.equal(h.brain.length, 2);
  }
});

test("缺卡引起的迟稿，核过后不因同一短缺再叫，最后一张退场仍会补给", async () => {
  for (const v of versions) {
    const h = cinema(v);
    h.append();
    const job = await h.syncFloor({ expired_spark_ids: [h.future.id] });
    h.append();
    await finish(job, false);
    assert.equal(await h.syncFloor(), undefined);
    assert.equal(h.e.state.micro.lateReview.ordinary, 1);
    h.append();
    assert.equal(await h.syncFloor(), undefined);
    h.append();
    await finish(await h.syncFloor({ consumed_spark_ids: [h.id] }), true);
    assert.equal(h.brain.length, 2);
  }
});

test("一次即兴之后，人物的新做法和能让玩家试出区别的条件一起交到酒馆。散场则撤回", () => {
  for (const v of versions) for (const cancel of [false, true]) {
    const s = merge(v.rt, start(v), story(idea, elsewhere), 10);
    const card = s.macro.sparks.find((sp: { onstage_spark: string }) => sp.onstage_spark === idea)!;
    const live = v.rt.applySyncResult(s, response({ fact_line: "两人还在门口聊海报。" }), 12).state;
    assert.ok(!v.rt.compileAdvisoryCompass(live).d0Text.includes(idea));
    const t = context("我去看看。", cancel ? "散场了。" : "观众开始检票。", "影厅", 14);
    const offeredPremises = new Map();
    const { reviewedChoice, userPrompt } = v.rt.buildSyncPrompt(t, live, { offeredPremises });
    assert.ok(userPrompt.includes(idea));
    const data = response({ fact_line: t.latestAssistantTurn!.proseExcerpt, next_stage_mode: "play_picks",
      expired_spark_ids: cancel ? [card.id] : [], d0_pick_ids: [card.id] });
    const checked = v.rt.validateAndSanitizeSyncResult(data, { knownSparkIds: [card.id] });
    assert.ok(checked.ok);
    const rows: { content: string; should_scan: boolean }[] = [];
    const engine = new v.api.Engine({ topWindow: {}, getSTContext: () => ({ chat: [], chatMetadata: {}, extensionSettings: {} }),
      injectPrompts: (items: typeof rows) => rows.push(...items) });
    engine.state = v.rt.applySyncResult(live, checked.value, 14, 0, 5, { offeredPremises, reviewedChoice }).state;
    engine.apiSettings.d0WorldbookScan = true;
    engine.syncBridgeToTavern(false, { latestUserInput: "我掀开门帘。" });
    const sent = rows.map(r => r.content).join("");
    assert.equal(sent.includes(idea), !cancel);
    if (!cancel) assert.ok(rows.some(r => r.should_scan && r.content.includes(idea) && r.content.includes("放映前")));
    for (const bit of [elsewhere, privateNote, earlier]) assert.ok(!sent.includes(bit));
  }
});
