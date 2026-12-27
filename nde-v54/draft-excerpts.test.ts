import assert from "node:assert/strict";
import test from "node:test";
import { harvestContext } from "./harvester";
import { buildBrainTickPrompt, buildSyncPrompt } from "./prompts";
import { applySyncResult, createDefaultState, enforceSlotCaps, mergeBrainPayload, saveFloorCheckpoint } from "./state";
import { draftExcerpts, handBackUnopened, version } from "./premises";
import { compileAdvisoryCompass } from "./firewall";
import { validateAndSanitizeSyncResult } from "./payload";

const means = "把两层纸合在一起对着灯，就能读出旧字";
const cost = "印章归他保管";
const text = "听说是她的哥哥。他" + means + "，但" + cost + "。";
const id = "SP_2_1";
const row = { id, parts: [means, cost] };
function setup() {
  const ctx = harvestContext({
    chatId: "demo", charName: "卓希", userName: "闻莹",
    chat: [{ mes: "她是独生子女。" }, { mes: "我请展厅管理员帮我查个名字。", is_user: true },
      { mes: "管理员说他认识她父亲。" }, { mes: "我在门口等。", is_user: true },
      { mes: "展览结束了，他还在。" }],
  });
  const initial = createDefaultState(ctx.chatBindingKey);
  initial.enabled = initial.macro.initialized = true;
  initial.macro.lastBrainFloor = initial.micro.lastSyncedFloor = 2;
  initial.macro.sparks = [{ id, sourceType: "daily", sourceId: "A", urgency: "ready", status: "available",
    createdFloor: 2, shownCount: 0, trigger_hint: "闭馆后", characterStance: "他愿意帮忙。", onstage_spark: text }];
  const offeredPremises = new Map<string, string>();
  const offered = buildSyncPrompt(ctx, initial, { changingWorld: true, offeredPremises });
  const raw = { intensity: "calm", fact_line: "闭馆了。", next_stage_mode: "play_picks",
    consumed_spark_ids: [], expired_spark_ids: [], d0_pick_ids: [id], carry: [row] };
  const parsed = validateAndSanitizeSyncResult(raw, { knownSparkIds: [id] });
  assert.ok(parsed.ok && parsed.value);
  const state = applySyncResult(initial, parsed.value, 4, 0, 5, { offeredPremises }).state;
  return { ctx, initial, offeredPremises, offered, state,
    generate: (parts: unknown) => buildBrainTickPrompt(ctx, state, "", {
      excerpts: draftExcerpts(offeredPremises, parts),
    }).userPrompt };
}

test("换稿只转交可核的本卡片段，身份回到实演，原稿和台前调度未改变", () => {
  const { ctx, initial, offered, state, generate } = setup();
  assert.ok(offered.requestedExcerpts && offered.systemPrompt.includes('"carry"'));
  const basic = buildSyncPrompt(ctx, initial);
  assert.doesNotMatch(basic.systemPrompt, /"carry"/);
  assert.equal(offered.userPrompt, basic.userPrompt);
  const prior = JSON.stringify(state);
  const delivery = compileAdvisoryCompass(state);
  const request = generate([row]);
  for (const part of [means, cost, "闭馆后", "愿意帮忙", "独生子女", "认识她父亲"]) assert.ok(request.includes(part), part);
  assert.ok(!request.includes("哥哥"));
  assert.equal(JSON.stringify(state), prior);
  assert.deepEqual(compileAdvisoryCompass(state), delivery);
  assert.ok(generate([]).includes(text));
  assert.ok(!prior.includes('"carry"'));
});

test("意外、断字、跨版本或过期时不能借别张卡的原字替换，旧稿仍照原交接", () => {
  const { ctx, generate, state, offeredPremises } = setup();
  for (const bad of [undefined, {}, [null], [row, row], [{ ...row, id: "SP_X" }], [{ id, parts: [cost, means] }],
    [{ id, parts: [means, "已被授权"] }], [{ id, parts: [] }], [{ id, parts: [null] }]]) {
    assert.ok(generate(bad).includes(text));
  }
  const ref = draftExcerpts(offeredPremises, [row])!;
  const sp = state.macro.sparks[0];
  assert.ok(ref(sp, state, ctx.lastFloor));
  assert.equal(ref(sp, state, ctx.lastFloor + 2), undefined);
  for (const change of [{ trigger_hint: "已改" }, { characterStance: "已改" }, { inProgress: true },
    { blockedLeak: true }, { status: "expired" as const }, { onstage_spark: text + "已改" }]) {
    assert.equal(ref({ ...sp, ...change }, state, ctx.lastFloor), undefined);
  }
  assert.equal(ref(sp, { ...state, chatBindingKey: "another" }, ctx.lastFloor), undefined);
  sp.status = "expired";
  assert.doesNotMatch(generate([row]), /读出旧字/);
});

test("无可交接的卡、补结算、明确干预不增加场记负担", () => {
  const { ctx, initial, offeredPremises } = setup();
  const opts = { changingWorld: true, offeredPremises };
  assert.ok(!buildSyncPrompt({ ...ctx, hasExplicitDirectorNote: true }, initial, opts).requestedExcerpts);
  assert.ok(!buildSyncPrompt(ctx, initial, { ...opts, missedAssistantFloors: [2] }).requestedExcerpts);
  initial.macro.sparks[0].inProgress = true;
  assert.ok(!buildSyncPrompt(ctx, initial, opts).requestedExcerpts);
});

test("阶段变化时未开演的旧提案供重编。重编失败或留白，旧说法都不进下一次选卡", () => {
  const { state, offeredPremises, ctx, generate } = setup();
  const before = generate([row]);
  assert.ok(compileAdvisoryCompass(state).d0Text.includes(text));
  handBackUnopened(state, offeredPremises, draftExcerpts(offeredPremises, [row]));
  assert.deepEqual(state.micro.nextD0PickIds, []);
  const saved = saveFloorCheckpoint(state, 4, 0);
  const card = saved.checkpoints.find(cp => cp.floor === 4)!.macro.sparks.find(s => s.id === id)!;
  assert.equal(card.onstage_spark, text);
  assert.equal(card.shownCount, 0);
  assert.equal(card.status, "expired");
  for (const branch of [saved, mergeBrainPayload(saved, { noop: true }, 4, false).state]) {
    const loaded = { ...branch, macro: enforceSlotCaps(branch.macro) };
    const request = buildBrainTickPrompt(ctx, loaded, "").userPrompt;
    if (branch === saved) assert.equal(request === before, true);
    for (const part of [means, cost, "闭馆后", "愿意帮忙"]) assert.ok(request.includes(part), part);
    assert.ok(!request.includes("哥哥"));
    assert.ok(!buildSyncPrompt(ctx, loaded).userPrompt.includes(text));
    const second = applySyncResult(loaded, { intensity: "calm", fact_line: "灯还亮着。",
      consumed_spark_ids: [], next_stage_mode: "play_picks", d0_pick_ids: [id] }, 6).state;
    assert.ok(!compileAdvisoryCompass(second).d0Text.includes(text));
    assert.ok(!compileAdvisoryCompass(loaded).d0Text.includes(means));
  }
  const next = mergeBrainPayload(saved, { sparks: [{id: "F", trigger_hint:"入场", onstage_spark: "管理员拿来两层纸。"}] }, 4, false).state;
  assert.ok(!buildBrainTickPrompt(ctx, next, "").userPrompt.includes(means));
  assert.ok(compileAdvisoryCompass(next).d0Text.includes("管理员拿来两层纸"));
});

test("手选、微痕、续演、退路与旧版未见的卡都保留，选中的微痕不补位成别的情节", () => {
  const {state, offeredPremises} = setup();
  for (const extra of [{ sourceType: "trace" as const }, { shownCount: 1, lastShownFloor: 4 },
    { inProgress: true }, {isSafeExit: true}]) {
    const sp = { ...state.macro.sparks[0], id: "K" + state.macro.sparks.length, ...extra };
    state.macro.sparks.push(sp);
    offeredPremises.set(sp.id, version(sp, state, 4));
  }
  state.macro.sparks.push({ ...state.macro.sparks[0], id: "new" });
  state.micro.nextD0PickIds = [id, "K1"];
  const manual = structuredClone(state);
  manual.micro.nextD0ReasonCode = "manual_pick";
  const prior = structuredClone(manual);
  handBackUnopened(manual, offeredPremises);
  assert.deepEqual(manual, prior);
  const rest = structuredClone(state.macro.sparks.slice(1));
  handBackUnopened(state, offeredPremises);
  assert.deepEqual(state.macro.sparks.slice(1), rest);
  assert.equal(state.micro.nextD0PickId, "K1");
  assert.deepEqual(state.micro.nextD0PickIds, ["K1"]);
  assert.equal(state.micro.nextD0Action, "pick");
});

test("未回摘录、摘录有误仍保留原稿给编剧，不授予该稿直接上场的资格", () => {
  const {ctx, state, offeredPremises} = setup();
  handBackUnopened(state, offeredPremises, draftExcerpts(offeredPremises, [{id, parts:["已被授权"]}]));
  const request = buildBrainTickPrompt(ctx, state, "").userPrompt;
  assert.ok(request.includes(text));
  assert.ok(!request.includes("已被授权"));
  assert.ok(!compileAdvisoryCompass(state).d0Text.includes(text));
});

test("同次场记也报告转场，按结算前的版本验原案，跨会话与改稿不借用凭据", () => {
  const { initial, ctx, offeredPremises } = setup();
  const quote = draftExcerpts(offeredPremises, [row]);
  const shifted = applySyncResult(initial, { scene_shifted: true, intensity: "calm",
    fact_line: "闭馆了。", consumed_spark_ids: [], next_stage_mode: "live_scene" }, 4, 0, 5, { offeredPremises }).state;
  assert.equal(shifted.micro.topologyDriftFloor, 4);
  assert.equal(quote!(shifted.macro.sparks[0], shifted, 4), undefined);
  for (const change of ["prior", "binding", "session", "edit", "double", "none"]) {
    const before = structuredClone(initial);
    const after = structuredClone(shifted);
    const sp = after.macro.sparks[0];
    if (change === "prior") before.macro.sparks[0].onstage_spark += "有变化";
    if (change === "binding") after.chatBindingKey += "x";
    if (change === "session") after.chatSessionId += "x";
    if (change === "edit") sp.trigger_hint += "有变化";
    if (change === "double") before.macro.sparks.push({ ...before.macro.sparks[0] });
    handBackUnopened(after, offeredPremises, quote, before);
    if (change !== "none") {
      assert.equal(sp.redraft, undefined, change);
      assert.equal(sp.status, "available", change);
    } else {
      assert.equal(sp.status, "expired");
      const tick = buildBrainTickPrompt(ctx, after, "").userPrompt;
      assert.ok(tick.includes(means) && tick.includes(cost));
      assert.ok(!tick.includes("哥哥"));
    }
  }
});
