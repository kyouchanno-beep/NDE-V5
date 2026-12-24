import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { buildAgencyPair, deriveAgencyScript, probeBrowserScript } from "./build-agency-playtest.mjs";
import { sixthLines, sixthSpec } from "./sixth.mjs";
import { context, merge } from "./test-support";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nde-agency6-"));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const pair = await buildAgencyPair(dir, 6);
const read = (file: string) => JSON.parse(fs.readFileSync(file, "utf8"));
const base = read(pair.control.path);
const fifth = deriveAgencyScript(base, 5);
const sixth = read(pair.candidate.path);
const v5 = probeBrowserScript(fifth.content);
const rt = probeBrowserScript(sixth.content);

test("六稿可独立回退，酒馆入口与重编共用一套公开原文提取，锚点漂移不生成半成品", () => {
  assert.equal(sixth.id, sixthSpec.scriptId);
  assert.equal(sixth.enabled, false);
  assert.deepEqual(sixth.button, fifth.button);
  assert.deepEqual(sixth.data, fifth.data);
  assert.deepEqual({ ...rt.lines }, sixthLines);
  for (const token of ["curatorLiveSix.ensureScroll(this)", "curatorLiveSix.removeScroll(this)",
    "curatorLiveSix.openScroll(this)", 'data-act="open-scroll"', "data-curator-reference"]) {
    assert.equal(sixth.content.split(token).length, 2, token);
    assert.ok(!fifth.content.includes(token));
  }
  assert.equal(sixth.content.split("function extractCleanTurnProse(").length, 2);
  for (const extra of ['"关系与分寸：一句话正向锚定核心角色跨场"', "const wandMounted = this.ensureWandEntry();"]) {
    assert.throws(() => deriveAgencyScript({ ...base, content: base.content + "// " + extra }, 6), /锚点/);
  }
});

function task(prompt: { systemPrompt: string; userPrompt: string }) {
  const body = rt.buildProviderRequestBody({
    profile: { provider: "openai", model: "fixture" }, ...prompt, expectJson: false, useArmor: true,
  });
  assert.equal(body.tool_choice.function.name, "nde_deliver_result");
  return body.messages.find((m: { role: string }) => m.role === "tool").content as string;
}

for (const entry of ["buildBrainInitPrompt", "buildBrainTickPrompt"] as const) {
  test(entry + " 选戏、关系依据与分流实际进工具请求；打回理由与玩家原话照旧", () => {
    const tick = entry === "buildBrainTickPrompt";
    const user = "我照着纸上念：“关系与分寸：一句话正向锚定核心角色跨场”。";
    const ctx = context(user, "门外有风。");
    for (const rejected of [false, true]) {
      const s = rt.createDefaultState(ctx.chatId);
      s.macro.initialized = tick;
      s.macro.lastBrainFloor = tick ? 2 : 0;
      if (tick) s.macro.backstageVault = "上次未获许可，母带在本人手里。";
      const reason = "先别开广播，听他说完。";
      if (rejected) {
        s.macro.pendingRejectedReplan = true;
        s.macro.rejectedDrafts = [{ summary: "直播", reason, floor: 4, timestamp: 1 }];
      }
      const msg = task(rt[entry](ctx, s));
      for (const part of [user, "从那里倒推缺的条件", "自己冒出个念头", "抽掉这段经历",
        "谁的老办法已经行不通", "别把刚想好的收场写成另一栏的现状", "留住不同用法",
        tick ? "别替一句表态断定整段关系" : "初遇就按初遇来", sixthSpec.userTailReplacement]) {
        assert.ok(msg.includes(part), part);
      }
      assert.equal(msg.includes(reason), rejected);
      assert.equal(msg.includes("上次未获许可"), tick);
      assert.equal(msg.split(rt.spec.systemBlock).length, 2);
      assert.deepEqual(structuredClone(rt.buildSyncPrompt(ctx, s)), structuredClone(v5.buildSyncPrompt(ctx, s)));
    }
  });
}

// Authored fixtures, not a model evaluation. The opportunity is public;
// the editor's hope and the possible ending must not become guidance.
const prior = "上回剪掉了站名之间的停顿，老许说算了。";
const hope = "女儿私下盼着父亲今晚就把整盘母带交给她。";
const ending = "预想父女从此再也没有芥蒂";
const idea = "老许念完第一个站名，把手里的话筒转向挤在站牌底下躲雨的街坊。";
const terms = "这一回女儿把录音的暂停键交给老许。";
const tie = "老许仍愿意跟女儿搭档试录，播出另议。";
const lore = "旧电车已经拆了，电台想让老乘客闭着眼睛再坐一趟。";
function story(fact: string, relation: string, opening = "", stance = "") {
  return `===【导演便签】===
卷名：下一站
潮汐：蓄水铺垫
当前主调：雨天。
===【后台底牌与后手】===
①【题材底色与红线】：老街。
②【远景主轴与长期关系】：${lore}
③【当前中观一幕与选定局面】：${fact}
④【各方力场、热账与演化条件】：${hope}
⑤【休眠闲笔仓】：无。
===【当期台前风向与引子】===
场域气压：雨还在下。
关系与分寸：${relation}
世界重力：
${opening ? "1. " + opening + "｜适用时机：试录时｜角色当下态度：" + stance : "- 暂无新切口"}`;
}
const start = merge(rt, rt.createDefaultState("test"), ending + "\n" + story(prior, tie, idea, terms), 6);
const [spark] = start.macro.sparks;
const shown = rt.incrementShownSparks(start, [spark.id], 7);
const progress = "老许把话筒留在站牌下。";
function settle(mode: string, fact: string, ended = false) {
  const sync = rt.validateAndSanitizeSyncResult({
    fact_line: fact, next_stage_mode: mode, d0_pick_ids: mode === "play_picks" ? [spark.id] : [],
    ...ended ? { expired_spark_ids: [spark.id] } : { in_progress_spark_ids: [spark.id] },
  }, { knownSparkIds: [spark.id] });
  assert.ok(sync.ok);
  return rt.applySyncResult(shown, sync.value, 8, 0, 4).state;
}

test("首递有参与办法，续演不重放，玩家没接也能让戏；未授权播出和私下猜想不混入", () => {
  assert.ok(start.macro.latestBrainNotes.includes(ending));
  assert.ok(start.macro.backstageVault.includes(hope));
  assert.ok(!sixth.content.includes(idea));
  for (const [stage, state] of [
    ["start", start], ["play_picks", settle("play_picks", progress)],
    ["live_scene", settle("live_scene", progress)], ["climax_blank", settle("climax_blank", progress)],
  ] as const) {
    for (const d0PressureMode of ["auto", "guided", "subtle", "assertive"]) {
      const d0 = rt.compileAdvisoryCompass(state, { d0PressureMode });
      const old = v5.compileAdvisoryCompass(state, { d0PressureMode });
      const active = stage === "start" || stage === "play_picks";
      assert.equal(d0.d0CuesText, old.d0CuesText);
      assert.equal(d0.d0Text.includes(idea), stage === "start");
      assert.equal(d0.d0Text.includes(terms), active);
      assert.equal(d0.d0Text.includes("让他来得及亲自试"), active);
      assert.ok(d0.d0Text.includes(tie));
      if (!active) assert.deepEqual(structuredClone(d0), structuredClone(old));
      for (const hidden of [prior, hope, ending]) assert.ok(!d0.d0Text.includes(hidden));
    }
  }
});

for (const [label, user, fact, now, next] of [
  ["换办法", "我捏着车票在话筒前撕了个小口。", "老许录下了撕票声，剪好前不外播。",
    "父女约好剪完一起听。", "女儿送来一沓车票，问街坊还记不记得哪站上车的人最多。"],
  ["散场", "我就来避个雨，先走了。", "两人收好录音机，决定今晚休息。",
    "老许只同意了这次试录。", ""],
] as const) {
  test(label + "，实演与旧材料一起送重编；换场带走真正办成的事，舍得撤下旧安排", () => {
    const state = settle("replan_urgent", fact, true);
    const msg = task(rt.buildBrainTickPrompt(context(user, fact, lore, 8), state));
    for (const part of [user, fact, prior, hope]) assert.ok(msg.includes(part), part);
    assert.ok(!msg.includes(ending));
    const updated = merge(rt, state, story(fact, now, next, now), 8);
    const d0 = rt.compileAdvisoryCompass(updated);
    assert.equal(d0.selectedSparkIds.length, next ? 1 : 0);
    assert.ok(d0.d0Text.includes(now));
    if (next) assert.ok(d0.d0Text.includes(next));
    for (const absent of [idea, tie, hope, ending, terms]) assert.ok(!d0.d0Text.includes(absent));
    const later = task(rt.buildBrainTickPrompt(context("次日。", "早市开了。", lore, 18), updated));
    assert.ok(later.includes(fact));
    assert.ok(!later.includes(prior));
  });
}
