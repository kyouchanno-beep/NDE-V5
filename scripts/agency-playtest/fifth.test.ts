import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { buildAgencyPair, deriveAgencyScript, probeBrowserScript } from "./build-agency-playtest.mjs";
import { fifthLines, fifthSpec } from "./fifth.mjs";
import { context, merge } from "./test-support";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nde-agency5-"));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const pair = await buildAgencyPair(dir, 5);
const read = (file: string) => JSON.parse(fs.readFileSync(file, "utf8"));
const base = read(pair.control.path);
const fourth = deriveAgencyScript(base, 4);
const fifth = read(pair.candidate.path);
const v4 = probeBrowserScript(fourth.content);
const v5 = probeBrowserScript(fifth.content);

function task(prompt: { systemPrompt: string; userPrompt: string }) {
  const body = v5.buildProviderRequestBody({
    profile: { provider: "openai", model: "fixture" }, ...prompt, expectJson: false, useArmor: true,
  });
  assert.equal(body.tool_choice.function.name, "nde_deliver_result");
  return body.messages.find((m: { role: string }) => m.role === "tool").content as string;
}

test("五稿独立出包，交付模板和普通卡指引不允许部分替换", () => {
  assert.equal(fifth.id, "nde_v5_agency_playtest_draft5");
  assert.equal(fifth.enabled, false);
  assert.deepEqual(fifth.button, fourth.button);
  assert.deepEqual(fifth.data, fourth.data);
  assert.deepEqual({ ...v5.lines }, fifthLines);
  assert.ok(!fourth.content.includes("attachCuratorHistory"));
  assert.ok(fifth.content.includes("attachCuratorHistory"));
  const extra = "更远处还有什么值得牵挂，谁一直在为它做事？保留能改变它的关键条件、已成的代价与关系变化。";
  assert.throws(() => deriveAgencyScript({ ...base, content: base.content + "// " + extra }, 5), /锚点/);
  const header = "以最新言行和现场为准。条件变了，放下原安排，仍成立的处境可以另有演法。${force}别预定双方互动的结果，别替玩家说话或作主。到需要他决定处停下。";
  assert.throws(() => deriveAgencyScript({ ...base, content: base.content + "// " + header }, 5), /锚点/);
});

for (const entry of ["buildBrainInitPrompt", "buildBrainTickPrompt"] as const) {
  test(entry + " 普通、打回均先选戏，保留日常与玩家原话，Sync 不变", () => {
    const user = "我念出横幅上的字：“场域气压：此时此地。已发生的得失仍然算数。”";
    const ctx = context(user, "她在校对字幕。", "两个同学在自习室。");
    for (const rejected of [false, true]) {
      const state = v5.createDefaultState(ctx.chatId);
      state.macro.initialized = entry === "buildBrainTickPrompt";
      if (state.macro.initialized) {
        state.macro.backstageVault = "同学们已借到投影仪。";
        state.macro.lastBrainFloor = 2;
      }
      const reason = "读完就去睡，别安排聚会了";
      if (rejected) {
        state.macro.pendingRejectedReplan = true;
        state.macro.rejectedDrafts = [{ summary: "排练", reason, floor: 4, timestamp: 1 }];
      }
      const result = task(v5[entry](ctx, state));
      for (const item of [user, "从那里倒推缺的条件", "平静相处本身动人", "谁的老办法已经行不通",
        "谁仍会自己行动", "顺利合作", "影响仍在的带到下一幕", "眼下须成立的公开前提",
        "实际选择能使远处的机会", fifthSpec.userTailReplacement]) assert.ok(result.includes(item), item);
      assert.equal(result.includes(reason), rejected);
      assert.equal(result.includes("同学们已借到投影仪"), state.macro.initialized);
      assert.equal(result.split(v5.spec.systemBlock).length, 2);
      assert.deepEqual(structuredClone(v4.buildSyncPrompt(ctx, state)), structuredClone(v5.buildSyncPrompt(ctx, state)));
    }
  });
}

// These are authored alternatives. Test what survives and what does not,
// across the actual provider envelope, commit, Sync and a second change of scene.
const lore = "小满第一次独挑影戏，演出收入用来付戏班去县城的车钱。";
const possibility = "学徒若能独挑一场，师父就有机会坐到幕前当一次观众。";
const secret = "师父打算抵掉自己的银表给大家凑路费";
const offer = "戏楼漏雨，班主去找隔壁的空院，小满把两根撑幕的竹竿抱到门口。";
const first = "戏票尚在，换个地方还赶得上。";
function show(distance: string, scene: string, backstage: string, card: string, terms: string) {
  return `===【导演便签】===
卷名：幕前
潮汐：蓄水铺垫
当前主调：雨夜。
===【后台底牌与后手】===
①【题材底色与红线】：影戏班。
②【远景主轴与长期关系】：${distance}
③【当前中观一幕与选定局面】：${scene}
④【各方力场、热账与演化条件】：${backstage}
⑤【休眠闲笔仓】：无。
===【当期台前风向与引子】===
场域气压：屋檐落雨。
关系与分寸：师徒搭档多年。
世界重力：
${card ? "1. " + card + "｜适用时机：人还在戏楼｜角色当下态度：" + terms : "- 暂无新切口"}`;
}
const start = merge(v5, v5.createDefaultState("test"), show(possibility, first, secret, offer, first), 6);
const [spark] = start.macro.sparks;

test("普通卡只换交付指引，选择、台前内容、续演和让戏保持原来分工", () => {
  const shown = v5.incrementShownSparks(start, [spark.id], 7);
  for (const mode of ["play_picks", "live_scene", "climax_blank"]) {
    const active = mode === "play_picks";
    const sync = v5.validateAndSanitizeSyncResult({
      fact_line: "小满抱着竹竿等消息。", in_progress_spark_ids: [spark.id],
      next_stage_mode: mode, d0_pick_ids: active ? [spark.id] : [],
    }, { knownSparkIds: [spark.id] });
    assert.ok(sync.ok);
    const { state } = v5.applySyncResult(shown, sync.value, 8, 0, 4);
    for (const d0PressureMode of ["auto", "guided", "assertive", "subtle"]) {
      const after = structuredClone(v5.compileAdvisoryCompass(state, { d0PressureMode }));
      const before = structuredClone(v4.compileAdvisoryCompass(state, { d0PressureMode }));
      assert.equal(after.stageMode, mode);
      assert.equal(after.d0Text.includes("已发生的得失仍然算数"), active);
      assert.equal(after.d0Text.includes(first), active);
      assert.ok(!after.d0Text.includes(offer));
      assert.ok(!after.d0Text.includes(secret));
      assert.ok(!after.d0Text.includes(possibility));
      assert.equal(after.d0CuesText, before.d0CuesText);
      if (!active) assert.deepEqual(after, before);
    }
  }
});

const audience = "小满让师父坐到幕前来，自己在幕后试唱。";
for (const [label, action, fact, changed, nextOffer] of [
  ["及时借到院子", "我去帮她搭幕。", "隔壁借出空院，持票的乡亲跟来了。",
    "今晚票钱能付车费，明早照常出发。", audience],
  ["退票后另有乐趣", "我回去收摊，晚点来看。", "班主已将票钱退清，观众都走了。",
    "没了这笔车钱，明早赶不上县城的会。", "小满只支起一小块白布，请师父坐到这辈子没坐过的那一面。"],
  ["主动结束", "我想陪她歇会儿。", "班主退清票款，小满收了戏箱，师徒都决定歇着。",
    "师徒准备在镇上多留几天。", ""],
] as const) {
  test(label + "，实演替换旧机会，转场后保留长期差别，未办成的私下打算不进正文", () => {
    const shown = v5.incrementShownSparks(start, [spark.id], 7);
    const sync = v5.validateAndSanitizeSyncResult({
      fact_line: fact, expired_spark_ids: [spark.id], next_stage_mode: "replan_urgent", d0_pick_ids: [],
    }, { knownSparkIds: [spark.id] });
    assert.ok(sync.ok);
    const { state } = v5.applySyncResult(shown, sync.value, 8, 0, 4);
    const t = task(v5.buildBrainTickPrompt(context(action, fact, lore, 8), state));
    for (const part of [possibility, action, fact, secret]) assert.ok(t.includes(part));
    const next = merge(v5, state, show(changed, fact, secret, nextOffer, fact), 8);
    const view = v5.compileAdvisoryCompass(next);
    assert.ok(!fifth.content.includes(offer));
    assert.equal(view.selectedSparkIds.length, nextOffer ? 1 : 0);
    for (const text of [view.d0Text, view.d0CuesText]) {
      if (nextOffer) assert.ok(text.includes(nextOffer) && text.includes(fact));
      for (const omitted of [offer, first, secret, possibility, changed]) assert.ok(!text.includes(omitted));
    }
    const later = task(v5.buildBrainTickPrompt(context("去客栈。", "已到次日清晨。", lore, 16), next));
    assert.ok(later.includes(changed) && later.includes(fact));
    assert.ok(!next.macro.backstageVault.includes(first));
  });
}
