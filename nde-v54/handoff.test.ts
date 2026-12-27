import test from "node:test";
import assert from "node:assert/strict";
import { harvestContext } from "../nde-v5/harvester";
import { compileAdvisoryCompass } from "./firewall";
import { buildBrainTickPrompt, buildSyncPrompt } from "./prompts";
import { createDefaultState } from "./state";
import type { SparkItem } from "./types";

// Protect the writer's existing access to unrealised scenes. These are
// assertions about evidence on the wire, not predictions of model quality.
function scene(options: Partial<SparkItem> = {}) {
  const state = createDefaultState("chat");
  state.enabled = state.macro.initialized = true;
  state.macro.lastBrainFloor = 2;
  state.macro.backstageVault = "④【各方力场、热账与演化条件】未演构思：老股东能借出旧厂房，须有人负责维修。";
  const card: SparkItem = {
    id: "SP_2_1", sourceType: "thread", sourceId: "A", urgency: "ready",
    status: "available", createdFloor: 2, shownCount: 0,
    onstage_spark: "老股东把厂房钥匙交给她的亲弟弟，称董事会已经同意了。",
    characterStance: "他想先谈好维修的分工。", trigger_hint: "另找场地时",
    ...options,
  };
  state.macro.sparks = [card];
  state.micro.nextD0Action = "pick";
  state.micro.nextD0PickId = card.id;
  state.micro.nextD0PickIds = [card.id];
  const ctx = harvestContext({
    chatId: "chat", charName: "方颖", userName: "舒明", contextTokenBudget: 64000,
    chat: [
      { mes: "方颖是独女，常和表弟一起工作。" },
      { is_user: true, mes: "你替我问个价吧。" },
      { mes: "<game>表弟说他听人讲，董事会八成不会反对。</game>" },
      { is_user: true, mes: "先不用问了，我自己去。" },
      { mes: "<game>方颖挂断了尚未接通的电话。</game>" },
    ],
  });
  return { state, card, ctx, prompt: () => buildBrainTickPrompt(ctx, state).userPrompt };
}

test("候场卡的具体办法仍在上盒原案中，身份、转述、受托与改口按来路留给编剧", () => {
  const { state, prompt, ctx, card } = scene();
  const s = prompt();
  const prior = s.indexOf("⑥ 上盒构思，非实绩。");
  assert.ok(prior > s.indexOf("【📡 搭档场记交接包】") && s.includes("[原案·未递出] " + card.onstage_spark));
  assert.match(s.slice(0, prior), /未演构思：老股东能借出旧厂房/);
  assert.match(s.slice(prior), /前提：另找场地时｜公开立场：他想先谈好维修/);
  const actual = s.slice(s.indexOf("【近轮实演"));
  assert.doesNotMatch(actual, /亲弟弟|董事会已经同意/);
  for (const line of ["表弟", "听人讲", "你替我问个价", "先不用问了", "尚未接通"]) assert.ok(actual.includes(line), line);
  assert.ok(buildSyncPrompt(ctx, state).userPrompt.includes(card.onstage_spark));
  const d0 = compileAdvisoryCompass(state).d0Text;
  assert.ok(d0.includes(card.onstage_spark));
  assert.doesNotMatch(d0, /未演构思/);
  assert.equal(prompt(), s);
});

test("换载体也有意思的办法，仅写在可用原案时依旧能带到下一次重编", () => {
  const idea = "铸字机还在，先借机补印一张招贴。";
  const { prompt, state } = scene({ onstage_spark: idea });
  for (const [shownCount, inProgress] of [[0, false], [1, false], [1, true]] as const) {
    Object.assign(state.macro.sparks[0], { shownCount, inProgress });
    assert.equal(prompt().split(idea).length, 2);
  }
  Object.assign(state.macro.sparks[0], { status: "expired", reviewFromFloor: 4 });
  assert.doesNotMatch(prompt(), /铸字机|另找场地时/);
  assert.match(prompt(), /F4 原办法失效·仅原案，非事实.*维修/);
  state.macro.backstageVault += "另有未演构思：厂内铸字机通电后能印招贴。";
  assert.match(prompt(), /铸字机通电后能印招贴/);
});

test("禁用、退稿与被淘汰的旧卡均不因保留创意而复活", () => {
  for (const options of [{ blockedLeak: true }, { stanceOnly: true },
    { status: "consumed" }, { status: "expired" }] as const) {
    const { prompt } = scene(options);
    assert.doesNotMatch(prompt(), /亲弟弟/);
  }
  const { state, prompt } = scene();
  state.macro.pendingRejectedReplan = true;
  state.macro.backstageVault = "前期存档：街边另有空店。";
  assert.doesNotMatch(prompt(), /未演构思：老股东|亲弟弟/);
  assert.match(prompt(), /街边另有空店/);
});
