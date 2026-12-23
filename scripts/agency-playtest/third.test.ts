import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { buildAgencyPair, deriveAgencyScript, probeBrowserScript } from "./build-agency-playtest.mjs";
import { context, merge } from "./test-support";
import { thirdLines, thirdSpec } from "./third.mjs";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nde-agency3-"));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const pair = await buildAgencyPair(dir, 3);
const read = (file: string) => JSON.parse(fs.readFileSync(file, "utf8"));
const base = read(pair.control.path);
const previous = deriveAgencyScript(base, 2);
const script = read(pair.candidate.path);
const v2 = probeBrowserScript(previous.content);
const v3 = probeBrowserScript(script.content);

test("三稿独立导入，编剧模板锚点缺失或重复时拒绝出包", () => {
  assert.equal(script.id, "nde_v5_agency_playtest_draft3");
  assert.equal(script.enabled, false);
  assert.deepEqual(script.data, previous.data);
  assert.deepEqual(script.button, previous.button);
  assert.deepEqual({ ...v3.lines }, thirdLines);
  assert.equal(v3.spec.id, thirdSpec.id);
  const anchor = "③【当前中观一幕与选定局面】：本幕核心课题";
  assert.throws(() => deriveAgencyScript({ ...base, content: base.content.replace(anchor, "旧稿") }, 3), /锚点/);
  assert.throws(() => deriveAgencyScript({ ...base, content: base.content + '\n// "' + anchor + '"' }, 3), /锚点/);
});

function toolTask(pair: { systemPrompt: string; userPrompt: string }) {
  const body = v3.buildProviderRequestBody({
    profile: { provider: "openai", model: "fixture" }, ...pair, expectJson: false, useArmor: true,
  });
  assert.equal(body.tool_choice.function.name, "nde_deliver_result");
  return body.messages.find((m: { role: string }) => m.role === "tool").content as string;
}

for (const entry of ["buildBrainInitPrompt", "buildBrainTickPrompt"] as const) {
  test(entry + " 常规与打回都能收到创作与交付，原话中同名文字不改写", () => {
    const user = "我写下「③【当前中观一幕与选定局面】：本幕核心课题」。";
    const ctx = context(user, "纸上墨迹未干。", "两位旅人到茶市。");
    for (const rejected of [false, true]) {
      const tick = entry === "buildBrainTickPrompt";
      const state = v3.createDefaultState(ctx.chatId);
      state.macro.initialized = tick;
      if (tick) {
        state.macro.lastBrainFloor = 2;
        state.macro.backstageVault = "上次写下的旧约";
        state.macro.consecutiveVaultKeeps = 3;
      }
      const reason = "我不想再写了";
      if (rejected) {
        state.macro.pendingRejectedReplan = true;
        state.macro.rejectedDrafts = [{ summary: "题字", reason, floor: 4, timestamp: 1 }];
      }
      const before = v2[entry](ctx, state);
      const after = v3[entry](ctx, state);
      assert.equal(after.userPrompt, before.userPrompt.replace(v2.spec.userTailReplacement, thirdSpec.userTailReplacement));
      const task = toolTask(after);
      assert.ok(task.includes(v3.spec.systemBlock));
      for (const line of [user, "即使结果相同", "正文代演", "仍牵动故事的人和事", "已走到的地方",
        "写清谁从哪得知什么", "续演也用得上的公开立场", "撤下原开头与时机", thirdSpec.userTailReplacement]) {
        assert.ok(task.includes(line), line);
      }
      assert.equal(task.includes(reason), rejected);
      assert.equal(task.includes("沿用会原样保留整份旧底牌"), tick);
      assert.equal(task.includes("上次写下的旧约"), tick);
      assert.deepEqual(structuredClone(v3.buildSyncPrompt(ctx, state)), structuredClone(v2.buildSyncPrompt(ctx, state)));
    }
  });
}

// A hand-written, unseen fixture. The browser does not generate these outcomes.
// Test that a useful public idea, a private contingency and an actual change
// have *different* routes across the tool envelope, D0 and the next Brain.
const idea = "茶商想让客人凭味道挑茶，提出把价签倒扣，选完再翻。";
const condition = "客人还没见过这批茶的价钱";
const reason = "茶商说挑自己爱喝的就行，想听客人怎么选，尝过不必买。";
const hidden = "茶商私下打算把落选的茶转给舅父";
const draftOnly = "若让招牌先说话，谁还信自己的舌头";
const frame = (vault: string, card: string) => `===【导演便签】===
卷名：一盏茶
潮汐：蓄水铺垫
当前主调：集市渐静。
===【后台底牌与后手】===
${vault}
===【当期台前风向与引子】===
场域气压：茶席清静。
关系与分寸：茶商是头回见客。
世界重力：
${card}`;
const vault = (now: string, later: string) => `①【题材底色与红线】：茶市。
②【远景主轴与长期关系】：这家茶铺在找自己的常客。
③【当前中观一幕与选定局面】：${now}
④【各方力场、热账与演化条件】：${later}
⑤【休眠闲笔仓】：无。`;
const pending = "茶商想知道抛开价钱哪种茶讨人喜欢，若已曝光就撤下原试喝法。";
const initial = draftOnly + "\n" + frame(vault(pending, hidden),
  `1. ${idea}｜适用时机：${condition}｜角色当下态度：${reason}`);
const start = merge(v3, v3.createDefaultState("test"), initial, 6);
const [spark] = start.macro.sparks;

test("同一份落盘按二稿原路投递，能拿到办法和分寸，未采用的设想不随卡公开", () => {
  assert.ok(start.macro.latestBrainNotes.includes(draftOnly));
  assert.ok(start.macro.backstageVault.includes(pending));
  assert.ok(!script.content.includes(idea));
  for (const d0PressureMode of ["auto", "subtle", "guided", "assertive"]) {
    const options = { d0PressureMode };
    const before = v2.compileAdvisoryCompass(start, options);
    const after = v3.compileAdvisoryCompass(start, options);
    assert.deepEqual(structuredClone(after), structuredClone(before));
    for (const text of [after.d0Text, after.d0CuesText]) {
      for (const line of [idea, condition, reason]) assert.ok(text.includes(line));
      for (const line of [pending, hidden, draftOnly]) assert.ok(!text.includes(line));
    }
  }
});

test("同一件事改了玩法，普通续演保留当面说过的用意，现场续演不硬塞", () => {
  const newMethod = "客人提议蒙眼闻香，茶商已让人把茶装进相同的小罐。";
  const firstMethod = "茶商把价签倒扣，客人凭味道挑茶。";
  const shown = v3.incrementShownSparks(start, [spark.id], 7);
  for (const [mode, progress] of [
    ["play_picks", firstMethod], ["play_picks", newMethod], ["live_scene", newMethod],
  ]) {
    const playing = mode === "play_picks";
    const sync = v3.validateAndSanitizeSyncResult({
      fact_line: progress, fact_involved: ["茶商"], in_progress_spark_ids: [spark.id],
      next_stage_mode: mode, d0_pick_ids: playing ? [spark.id] : [],
    }, { knownSparkIds: [spark.id] });
    assert.ok(sync.ok);
    const { state } = v3.applySyncResult(shown, sync.value, 8, 0, 4);
    const next = v3.compileAdvisoryCompass(state);
    assert.equal(next.stageMode, mode);
    assert.equal(next.d0Text.includes(reason), playing);
    // The current relevance gate can omit the reworded fact even for the
    // same participants. Preserve the public purpose without forcing a match.
    assert.ok(JSON.stringify(state.micro.recentFacts).includes(progress));
    if (progress === firstMethod) assert.ok(next.d0Text.includes(firstMethod));
    assert.deepEqual(structuredClone(next), structuredClone(v2.compileAdvisoryCompass(state)));
    for (const old of [idea, condition, hidden, draftOnly]) assert.ok(!next.d0Text.includes(old));
  }
});

const change = "茶商把客人买下的那包另分成两小包，提议同一款茶试试不同水温。";
const empty = "- 暂无新切口";
for (const [name, user, fact, newCard] of [
  ["现场换法", "先看价钱。我买这包，家里老冲不出这股香。", "茶商亮出价钱，客人买下一包。一旁的伙计给炭炉撤了火，刚好有壶温水。", change],
  ["明确拒绝", "不尝了，我这就走。", "客人离开，茶商收起试饮杯。", ""],
  ["提前办完", "我已经自己挑好泡好了。", "客人已付钱喝完，茶商结清茶钱。", ""],
] as const) {
  test(name + "，人工结算使原条件失效，重编看得见旧来由与新事实，换盒后不倒带", () => {
    const ctx = context(user, fact, "集市茶商摆了试饮杯。", 8);
    const shown = v3.incrementShownSparks(start, [spark.id], 7);
    const sync = v3.validateAndSanitizeSyncResult({
      fact_line: fact, expired_spark_ids: [spark.id], next_stage_mode: "replan_urgent",
      d0_pick_ids: [], brief_for_brain: "原来的试喝条件已过。",
    }, { knownSparkIds: [spark.id] });
    assert.ok(sync.ok);
    const { state, retiredColdIds } = v3.applySyncResult(shown, sync.value, 8, 0, 4);
    assert.deepEqual([...retiredColdIds], [spark.id]);
    assert.equal(v3.evaluateBrainWakeup(state, v3.createDefaultApiSettings(), 8, false).kind, "brain_tick");
    const task = toolTask(v3.buildBrainTickPrompt(ctx, state));
    for (const line of [pending, hidden, user, fact]) assert.ok(task.includes(line), line);
    assert.ok(!task.includes(draftOnly));

    const card = newCard ? `1. ${newCard}｜适用时机：客人仍想试泡法｜角色当下态度：用已买的茶。` : empty;
    const next = merge(v3, state, frame(vault(fact, "原试饮作罢。"), card), 8);
    const d0 = v3.compileAdvisoryCompass(next);
    assert.ok(next.macro.backstageVault.includes(fact));
    assert.ok(!next.macro.backstageVault.includes(pending));
    assert.ok(!d0.d0Text.includes(idea) && !d0.d0Text.includes(hidden));
    assert.equal(d0.d0Text.includes(change), Boolean(newCard));
    assert.equal(d0.selectedSparkIds.length, newCard ? 1 : 0);
  });
}

test("只换台前可沿用整份旧底牌，复核标志重置计数，两次均不把旧卡补回", () => {
  const kept = merge(v3, start, frame("[沿用]", empty), 8);
  const reviewed = merge(v3, kept, frame("[沿用并已复核]", empty), 10);
  assert.equal(kept.macro.consecutiveVaultKeeps, 1);
  assert.equal(reviewed.macro.consecutiveVaultKeeps, 0);
  for (const state of [kept, reviewed]) {
    assert.equal(state.macro.backstageVault, start.macro.backstageVault);
    assert.ok(!v3.compileAdvisoryCompass(state).d0Text.includes(idea));
  }
});
