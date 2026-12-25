import assert from "node:assert/strict";
import { after, test } from "node:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import vm from "node:vm";
import type { NdeV5State } from "../../nde-v5/types";
import { context, merge } from "../agency-playtest/test-support";
import { probeBrowserScript } from "../agency-playtest/build-agency-playtest.mjs";
import { replaceExactOnce } from "../composition-playtest/transforms.mjs";
import { buildFourteen, deriveFourteen } from "./build.mjs";

const out = mkdtempSync(join(tmpdir(), "nde-premises-"));
after(() => rmSync(out, { recursive: true, force: true }));
const files = await buildFourteen(out);
function load(file: string) {
  const pack = JSON.parse(readFileSync(file, "utf8"));
  const src = replaceExactOnce(pack.content, "\n})();\n",
    "\nreturn {Engine:_NdeV5Orchestrator,saveFloorCheckpoint,rollbackToFloor,reconcileLoadedChatState};\n})();\n", "premises");
  const api = vm.runInNewContext(src, { console, setTimeout, clearTimeout, AbortController, URL, Response, Headers },
    { timeout: 5000 });
  return { pack, rt: probeBrowserScript(pack.content), api };
}
const pairs = [
  [load(files.thirteen), load(files.fourteen)],
  [load(files.thirteenAtlas), load(files.fourteenAtlas)],
];
type Runtime = ReturnType<typeof probeBrowserScript>;
type Bundle = ReturnType<typeof load>;
type Row = { content: string; should_scan: boolean };
const wire = (rows: Row[]) => rows.map(r => r.content).join("\n");

// Handwritten Brain submissions, prose and Sync responses. No fixture text
// or deduction from it is used to decide which scope should win at runtime.
const print = {
  method: "何师傅按独家印契在钟楼把两块梨木版交给书商。",
  when: "独家印契仍有效，书商持有正本",
  stance: "何师傅约苏乐黄昏在钟楼看木版。两块版的影子拼起来会多出第三幅画。",
  follow: "书商捧着刚买到的两块版开印头一册。",
  trace: "书商往印契的骑缝处补了半颗朱砂印。",
  frame: "双方按印契交货。",
  act: "两块木版我不转手了，黄昏我还去。", change: "书商交还契纸，何师傅改约苏乐从钟楼西门进。",
  intact: "书商拿着有效的契纸从南巷绕到钟楼。", expected: "我去看看那第三幅画。",
};
const orbit = {
  method: "朔秋凭外勤许可领着苏乐穿过气闸，去冰原试飞薄翼。",
  when: "外勤许可未撤，气闸可开",
  stance: "朔秋约苏乐晚饭后到穹厅，各带一片自己做的薄翼，找天顶漏风的地方。",
  follow: "两人从冰原带回的冰芯送到了地质舱。",
  trace: "绿灯照亮了头盔上的出舱编号。",
  frame: "值班员已批准本次出舱。",
  act: "取消外勤。她做的新翅膀我还是想看。", change: "值班员收回许可，朔秋请苏乐晚饭后照常来穹厅。",
  intact: "朔秋把仍在有效期的外勤许可交给了下一班值守员。", expected: "我带了两片，一片没粘牢。",
};
type Scene = typeof print;
const side = "小徒弟用一段棉线做了一只跳舞的纸人，请大家猜她的手到底动没动。";
const secret = "有人私下藏了一封署名柏冬的告密信。";
const privateFact = "苏乐独自猜想师父或许认得告密者。";
function box(rt: Runtime, scene: Scene, state = rt.createDefaultState("fixture::test")): NdeV5State {
  return merge(rt, state, [
    "===【导演便签】===", "卷名：晚课", "潮汐：涨潮发酵", "当前主调：各人的手艺",
    "===【后台底牌与后手】===", "①【题材底色与红线】：生活。",
    "②【远景主轴与长期关系】：师徒往来。", "③【当前中观一幕与选定局面】：晚课。",
    "④【各方力场、热账与演化条件】：" + secret, "⑤【休眠闲笔仓】：无。",
    "===【当期台前风向与引子】===", "场域气压：" + scene.frame, "关系与分寸：" + scene.frame,
    "1. " + side + "｜适用时机：闲时｜角色当下态度：小徒弟爱变戏法。",
    "2. [L1] " + scene.method + "｜适用时机：" + scene.when + "｜角色当下态度：" + scene.stance,
    "3. [L2][前置：L1] " + scene.follow + "｜适用时机：办成以后",
    "- [微痕] 焦点：黄昏｜意象：" + scene.trace + "｜载体：" + scene.when,
  ].join("\n"), 0);
}
function cards(s: NdeV5State, scene: Scene) {
  const find = (value: string) => {
    const card = s.macro.sparks.find(sp => sp.onstage_spark === value);
    assert.ok(card, value);
    return card.id;
  };
  return { id: find(scene.method), other: find(side), child: find(scene.follow), trace: find(scene.trace) };
}
const reply = (picks: string[], changes = {}) => ({
  fact_line: privateFact, fact_epistemic: "hypothesis", fact_certainty: "uncertain", fact_holders: ["苏乐"],
  scene_shifted: true, next_stage_mode: "play_picks", consumed_spark_ids: [], expired_spark_ids: [],
  d0_pick_ids: picks, intensity: "calm", ...changes,
});
const sceneContext = (scene: Scene, floor: number, prose = scene.change) =>
  ({ ...context(scene.act, prose, "同门学艺。", floor), replyInputFloors: [floor - 1] });
function settle(rt: Runtime, s: NdeV5State, scene: Scene, data: object, floor = 2, opts = {}, prose = scene.change) {
  const offeredPremises = new Map<string, string>();
  rt.buildSyncPrompt(sceneContext(scene, floor, prose), s, { offeredPremises });
  const checked = rt.validateAndSanitizeSyncResult(data, { knownSparkIds: s.macro.sparks.map(sp => sp.id) });
  assert.ok(checked.ok, checked.reason);
  return rt.applySyncResult(s, checked.value, floor, 0, 5, {
    offeredPremises, replyInputFloors: [floor - 1], hasReplyInputText: true, ...opts,
  }).state as NdeV5State;
}
function onlyStance(text: string, scene: Scene) {
  assert.ok(text.includes(scene.stance), text);
  for (const t of [scene.method, scene.when, scene.follow, scene.frame, scene.trace, secret, privateFact, side])
    assert.ok(!text.includes(t), t);
}

test("十三稿的撤风向和原编号仍会照递。十四稿旧档、未复核与已复核分开，未换场仍能照选", () => {
  for (const [base, now] of pairs) for (const scene of [print, orbit]) {
    const { rt } = now;
    assert.ok(!now.pack.content.includes(scene.method));
    const start = box(base.rt, scene);
    const { id, trace, other } = cards(start, scene);
    const prior = settle(base.rt, start, scene, reply([id, trace]));
    const before = base.rt.compileAdvisoryCompass(prior);
    assert.ok(before.d0Text.includes(scene.method) && before.d0Text.includes(scene.trace));
    // A pending selection saved by an older script isn't proof of review.
    assert.equal(rt.compileAdvisoryCompass(prior).selectedSparkIds.length, 0);
    const legacy = structuredClone(prior);
    legacy.micro.nextD0ReasonCode = undefined;
    legacy.micro.nextD0Reason = "尚未手动选卡";
    assert.equal(rt.compileAdvisoryCompass(legacy).selectedSparkIds.length, 0);
    const held = settle(rt, start, scene, reply([id, trace]));
    assert.equal(rt.compileAdvisoryCompass(held).selectedSparkIds.length, 0);
    assert.equal(held.macro.sparks.find(sp => sp.id === id)?.shownCount, 0);
    assert.equal(held.macro.sparks.find(sp => sp.id === id)?.status, "available");
    assert.equal(held.micro.staleOnstageDirection, false);
    assert.equal(held.micro.lastPartnerWakeDecision, "no");
    const ordinary = reply([id, trace], { scene_shifted: false });
    const stillHeld = settle(rt, held, scene, ordinary, 4);
    assert.equal(rt.compileAdvisoryCompass(stillHeld).selectedSparkIds.length, 0);
    const sync = rt.buildSyncPrompt(sceneContext(scene, 4), held);
    for (const t of ["+" + id, "~" + id, "+" + trace]) assert.ok(sync.userPrompt.includes(t), t);
    assert.ok(!sync.userPrompt.includes("~" + trace) && !sync.userPrompt.includes(secret));
    const intact = settle(rt, start, scene, reply(["+" + id, "+" + trace]), 2, {}, scene.intact);
    const renewed = rt.compileAdvisoryCompass(intact);
    for (const text of [scene.method, scene.when, scene.stance, scene.trace]) assert.ok(renewed.d0Text.includes(text));
    assert.ok(!renewed.d0Text.includes(scene.frame) && !renewed.d0Text.includes(secret));
    const later = settle(rt, intact, scene, reply([id], { scene_shifted: false }), 4, {}, scene.intact);
    assert.ok(rt.compileAdvisoryCompass(later).d0Text.includes(scene.method));
    const changedAgain = settle(rt, intact, scene, reply([id]), 2);
    const afterContinue = settle(rt, changedAgain, scene, reply([id], { scene_shifted: false }), 4);
    assert.equal(rt.compileAdvisoryCompass(afterContinue).selectedSparkIds.length, 0);
    const moved = settle(rt, later, scene, reply([id, "+" + other]), 6);
    assert.deepEqual(Array.from(rt.compileAdvisoryCompass(moved).selectedSparkIds), [other]);
    const unshifted = settle(rt, start, scene, ordinary, 2, {}, scene.intact);
    const control = settle(base.rt, start, scene, ordinary, 2, {}, scene.intact);
    assert.equal(rt.compileAdvisoryCompass(unshifted).d0Text, base.rt.compileAdvisoryCompass(control).d0Text);
  }
  const [before] = pairs[0];
  assert.throws(() => deriveFourteen({ ...before.pack, content: before.pack.content.replace(
    "const activeSparks = eligibleSparksForSync.map(", "const typo = eligibleSparksForSync.map(") }), /漂移/);
});

test("旧办法退场后，公开约见无需重编可独立递出。没开演、进行中、回档和新分支各守自己的状态", () => {
  for (const [, { rt, api }] of pairs) for (const scene of [print, orbit]) {
    const initial = box(rt, scene);
    const { id } = cards(initial, scene);
    initial.micro.lastSyncedFloor = 0;
    const first = api.saveFloorCheckpoint(initial, 0);
    const samePlace = settle(rt, first, scene, reply(["~" + id], { scene_shifted: false }));
    assert.ok(!rt.buildSyncPrompt(sceneContext(scene, 4), samePlace).userPrompt.includes(scene.frame));
    const ongoing = settle(rt, first, scene, reply([id], { scene_shifted: false, in_progress_spark_ids: [id] }));
    const summary = rt.compileAdvisoryCompass(ongoing).injectedD0Summary;
    assert.ok(summary.includes(scene.stance.slice(0, 10)) && !summary.includes(scene.method.slice(0, 10)));
    const picked = settle(rt, first, scene, reply(["~" + id]));
    const delivered = rt.compileAdvisoryCompass(picked);
    assert.deepEqual(Array.from(delivered.selectedSparkIds), [id]);
    assert.ok(delivered.d0Text.includes("仅余公开处境") && !delivered.d0Text.includes("进行中承接"));
    onlyStance(delivered.d0Text, scene);
    assert.equal(picked.macro.lastBrainFloor, 0);
    const card = picked.macro.sparks.find(sp => sp.id === id)!;
    assert.ok(!card.inProgress && !card.shownCount && card.status === "available");
    const saved = api.saveFloorCheckpoint(picked, 2);
    const loaded = api.reconcileLoadedChatState(JSON.parse(JSON.stringify(saved)), saved.chatBindingKey, 2).state;
    onlyStance(rt.compileAdvisoryCompass(loaded).d0Text, scene);
    const prompt = rt.buildSyncPrompt(sceneContext(scene, 4), loaded).userPrompt;
    assert.ok(prompt.includes(scene.stance) && !prompt.includes(scene.method) && !prompt.includes(secret));
    const tick = rt.buildBrainTickPrompt(sceneContext(scene, 4), loaded).userPrompt;
    assert.ok(tick.includes("原做法已撤") && tick.includes(scene.stance) && !tick.includes(scene.method));
    const inProgress = settle(rt, loaded, scene, reply(["+" + id], { in_progress_spark_ids: [id] }), 4);
    const continued = rt.compileAdvisoryCompass(inProgress);
    onlyStance(continued.d0Text, scene);
    assert.ok(continued.d0Text.includes("进行中承接"));
    for (const back of [api.rollbackToFloor(saved, 0).state, api.reconcileLoadedChatState(saved, "branch::local", 0).state]) {
      const reopened = settle(rt, back, scene, reply([id], { scene_shifted: false }), 2, {}, scene.intact);
      assert.ok(rt.compileAdvisoryCompass(reopened).d0Text.includes(scene.method));
    }
  }
});

test("实际办成的前卡可正常解锁。仅余处境即使后来演完，也不能据此解锁依赖旧办法的卡", () => {
  for (const [, { rt }] of pairs) for (const scene of [print, orbit]) {
    const start = box(rt, scene);
    const { id, child } = cards(start, scene);
    for (const retired of [false, true]) {
      const offered = settle(rt, start, scene, reply([(retired ? "~" : "+") + id, "+" + child]));
      assert.ok(!rt.compileAdvisoryCompass(offered).d0Text.includes(scene.follow));
      const settled = settle(rt, offered, scene, reply(["+" + child], {
        scene_shifted: false, consumed_spark_ids: [id],
      }), 4);
      assert.ok(!rt.compileAdvisoryCompass(settled).d0Text.includes(scene.follow));
      const sync = rt.buildSyncPrompt(sceneContext(scene, 6), settled);
      assert.equal(sync.userPrompt.includes(scene.follow), !retired);
      const next = settle(rt, settled, scene, reply(["+" + child], { scene_shifted: false }), 6);
      assert.equal(rt.compileAdvisoryCompass(next).d0Text.includes(scene.follow), !retired);
    }
  }
});

test("过期、泄密、标错核销与空选都不能靠补卡复活。连姿态都依赖旧许可时按整卡过期", () => {
  for (const [, { rt }] of pairs) {
    const scene = { ...orbit, stance: "朔秋只能依外勤许可借用那件飞行服。" };
    const start = box(rt, scene);
    const { id, trace } = cards(start, scene);
    for (const scope of ["", "+", "~"]) {
      const invalid = settle(rt, start, scene, reply(["+" + id, "~" + id, "+" + trace], {
        expired_spark_ids: [scope + id, scope + trace], scene_shifted: false,
        consumed_spark_ids: [id, trace], in_progress_spark_ids: [id],
      }));
      assert.equal(invalid.macro.sparks.find(sp => sp.id === id)?.status, "expired");
      assert.equal(invalid.macro.plantedTraces?.length ?? 0, 0);
      const guide = rt.compileAdvisoryCompass(invalid);
      assert.equal(guide.selectedSparkIds.length, 0);
      for (const text of [scene.stance, scene.method, scene.frame, side]) assert.ok(!guide.d0Text.includes(text));
      const blocked = settle(rt, start, scene, reply(["~" + id], { leaked_spark_ids: [scope + id] }));
      assert.equal(rt.compileAdvisoryCompass(blocked).selectedSparkIds.length, 0);
      assert.ok(!rt.buildSyncPrompt(sceneContext(scene, 4), blocked).userPrompt.includes(scene.stance));
    }
    for (const data of [
      reply(["+" + id], { consumed_spark_ids: ["+" + id] }),
      reply(["+" + id], { in_progress_spark_ids: ["~" + id] }),
      reply([], { scene_shifted: false }),
      reply(["SP_UNKNOWN"], { scene_shifted: false }),
      reply([], { next_stage_mode: "replan_now", scene_shifted: false }),
      reply([], { next_stage_mode: "climax_blank", scene_shifted: false }),
    ]) {
      const s = settle(rt, start, scene, data, 2, { d0RespectClimaxBlank: false });
      assert.equal(rt.compileAdvisoryCompass(s, { d0RespectClimaxBlank: false }).selectedSparkIds.length, 0);
      assert.equal(s.macro.sparks.find(sp => sp.id === id)?.status, "available");
    }
    const missing = box(rt, scene);
    delete missing.macro.sparks.find(sp => sp.id === id)!.characterStance;
    const failed = settle(rt, missing, scene, reply(["~" + id, "~" + trace]));
    assert.equal(rt.compileAdvisoryCompass(failed).selectedSparkIds.length, 0);
  }
});

// Run the exported orchestrator. The host records the last injectPrompts
// rows after generation_started and the actual subsequent message_sent.
// The only network boundary here is the local fixture response below.
function simulated(bundle: Bundle, scene: Scene, scan: boolean, responses: (round: number) => object | Promise<object>) {
  const chat = [{ is_user: false, mes: "一早，小徒弟在门口等大家来。" }];
  const host = { chatId: "local", name1: "苏乐", name2: "旁白", chatMetadata: {}, extensionSettings: {}, chat };
  const handlers: Record<string, (...args: unknown[]) => void> = {};
  const sent: string[] = [];
  let rows: Row[] = [];
  const engine = new bundle.api.Engine({
    topWindow: {}, getSTContext: () => host, eventOn: (key: string, fn: (...args: unknown[]) => void) => { handlers[key] = fn; },
    uninjectPrompts: () => { rows = []; },
    injectPrompts: (items: Row[]) => { rows = structuredClone(items); },
    fetchImpl: async (_url: string, init: RequestInit) => {
      const request = JSON.parse(String(init.body));
      assert.equal(request.model, "local-sync");
      const index = sent.push(String(init.body));
      const content = JSON.stringify(await responses(index));
      return Response.json({ choices: [{ finish_reason: "stop", message: { content } }] });
    },
  });
  engine.loadStateFromChat();
  engine.state = box(bundle.rt, scene, engine.state);
  engine.apiSettings.d0WorldbookScan = scan;
  Object.assign(engine.apiSettings.sync, { model: "local-sync", provider: "openai", antiRefusalMode: "off",
    baseUrl: "https://example.invalid", proxyMode: "direct", apiKey: "offline" });
  engine.bindTavernEvents();
  function send(input: string) {
    handlers.generation_started("normal", {}, false);
    chat.push({ is_user: true, mes: input });
    handlers.message_sent(chat.length - 1);
    return rows;
  }
  function receive(mes: string) {
    chat.push({ is_user: false, mes });
    return engine.runMicroSync(false) as Promise<boolean>;
  }
  function regenerate(kind: string) {
    handlers.generation_started(kind, {}, false);
    return rows;
  }
  return { engine, sent, send, receive, regenerate, peek: () => rows };
}

test("普通发送和分区扫书，真正注入的是剩下的约见。原编号仅在对应的正文返回后计展示，矛盾核销不冒领成功", async () => {
  for (const [, now] of pairs) for (const scene of [print, orbit]) for (const scan of [true, false]) {
    const { id, other, trace } = cards(box(now.rt, scene), scene);
    const h = simulated(now, scene, scan, round => round === 1 ? reply(["~" + id, trace]) :
      reply(["+" + id], { expired_spark_ids: ["+" + id], consumed_spark_ids: [id], in_progress_spark_ids: [id] }));
    const initial = h.send(scene.act);
    assert.ok(wire(initial).includes(side) && !wire(initial).includes(scene.method));
    assert.ok(await h.receive(scene.change), h.engine.statusBanner);
    assert.equal(h.sent.length, 1);
    for (const t of [scene.method, scene.when, scene.stance, scene.act, scene.change, "+ID", "~ID"])
      assert.ok(h.sent[0].includes(t), t);
    for (const t of [secret, "offeredPremises", "reviewedPremiseAt", "stanceOnly"]) assert.ok(!h.sent[0].includes(t));
    const find = (key: string) => (h.engine.state as NdeV5State).macro.sparks.find(sp => sp.id === key)!;
    assert.equal(find(other).shownCount, 1);
    assert.equal(find(id).shownCount, 0);
    const actual = h.send(scene.expected);
    assert.deepEqual(actual.map(row => row.should_scan), scan ? [false, true] : [false]);
    onlyStance(wire(actual), scene);
    if (scan) {
      assert.ok(!actual[0].content.includes(scene.stance));
      assert.ok(actual[1].content.includes(scene.stance));
    }
    assert.equal(find(id).shownCount, 0);
    assert.ok(await h.receive("天色暗了，小徒弟收起了最后一只纸人。"), h.engine.statusBanner);
    const audit = (h.engine.state as NdeV5State).d0AuditTrail?.find(entry => entry.floor === 4);
    assert.ok(audit?.syncOutcome?.ok);
    assert.deepEqual(Array.from(audit.injectedIds), [id]);
    assert.deepEqual(Array.from(audit.syncOutcome.consumedIds), []);
    assert.deepEqual(Array.from(audit.syncOutcome.expiredIds), [id]);
    assert.equal(find(id).shownCount, 1);
    assert.equal(find(trace).shownCount, 0);
    assert.ok(!wire(h.peek()).includes(scene.stance));
    assert.equal(h.sent.length, 2);
  }
});

test("合法跨场、重 Roll、Continue 与再生成都用已确认的公开材料。裸旧编号暂缓，仍能在随后一轮复核", async () => {
  for (const [, now] of pairs) {
    const { id, trace } = cards(box(now.rt, orbit), orbit);
    const h = simulated(now, orbit, true, round => round === 1 ? reply([id, trace]) :
      reply(["+" + id, "+" + trace], { scene_shifted: false }));
    h.send("我在门口等。");
    assert.ok(await h.receive(orbit.intact), h.engine.statusBanner);
    const held = wire(h.send("我去另一条走廊。"));
    for (const t of [orbit.stance, orbit.method, orbit.trace, orbit.frame, side, secret]) assert.ok(!held.includes(t));
    assert.ok(await h.receive("值班员回复说已经核验完了，许可仍然有效。"), h.engine.statusBanner);
    assert.ok(h.sent[1].includes("+" + id) && h.sent[1].includes("~" + id));
    assert.equal((h.engine.state as NdeV5State).macro.sparks.find(s => s.id === id)?.shownCount, 0);
    for (const kind of ["continue", "swipe", "regenerate"]) {
      const sent = wire(h.regenerate(kind));
      for (const t of [orbit.method, orbit.when, orbit.stance, orbit.trace]) assert.ok(sent.includes(t), kind);
      for (const t of [secret, privateFact, orbit.follow, side]) assert.ok(!sent.includes(t), t);
    }
    assert.equal(h.sent.length, 2);
  }
});

test("场记尚未返回，普通发文不等它，也不复发旧切口。原有硬底账照常生效，中途编辑不能借用原卡判断", async () => {
  for (const [, now] of pairs) for (const editCard of [false, true]) {
    const { id } = cards(box(now.rt, print), print);
    let enter!: () => void, release!: () => void;
    const entered = new Promise<void>(resolve => { enter = resolve; });
    const waiting = new Promise<void>(resolve => { release = resolve; });
    const h = simulated(now, print, true, async () => {
      enter();
      await waiting;
      return reply(["~" + id]);
    });
    const boundary = "值班人当面摊开访客登记册。";
    h.engine.state.macro.hardLedgers = [{ id: "L", title: "来访登记", parties: [], chipsAndLeverage: [],
      redLines: [], coreInterests: [], exchangeTerms: [], invalidationTriggers: [], onstageBoundary: boundary,
      status: "active", lastUpdatedFloor: 0, createdFloor: 0, staleBoxes: 0 }];
    assert.ok(wire(h.send(print.act)).includes(side));
    const pending = h.receive(print.change);
    await Promise.race([entered, pending.then(() => assert.fail(h.engine.statusBanner))]);
    try {
      if (editCard) h.engine.updateSparkItem(id, { characterStance: "手工改稿。" });
      const before = JSON.stringify([h.engine.state.macro, h.engine.state.micro]);
      const actual = wire(h.send("那我就先出门了。"));
      assert.ok(actual.includes(boundary), actual);
      for (const text of [side, print.method, print.frame, print.stance, "手工改稿。"]) assert.ok(!actual.includes(text));
      const audit = h.engine.state.d0AuditTrail[0];
      assert.ok(audit.suppressionReasons.includes("awaiting_settlement"));
      assert.equal(audit.injectedIds.length, 0);
      assert.equal(JSON.stringify([h.engine.state.macro, h.engine.state.micro]), before);
    } finally {
      release();
    }
    assert.ok(await pending, h.engine.statusBanner);
    assert.equal(h.sent.length, 1);
    assert.equal(wire(h.peek()).includes(print.stance), !editCard);
    assert.ok(!wire(h.peek()).includes("手工改稿。"));
  }
});
