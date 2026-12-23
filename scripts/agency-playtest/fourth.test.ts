import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { buildAgencyPair, deriveAgencyScript, probeBrowserScript } from "./build-agency-playtest.mjs";
import { fourthLines, fourthSpec } from "./fourth.mjs";
import { context, merge } from "./test-support";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nde-agency4-"));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const pair = await buildAgencyPair(dir, 4);
const read = (file: string) => JSON.parse(fs.readFileSync(file, "utf8"));
const base = read(pair.control.path);
const previous = deriveAgencyScript(base, 3);
const script = read(pair.candidate.path);
const v3 = probeBrowserScript(previous.content);
const v4 = probeBrowserScript(script.content);

function request(prompt: { systemPrompt: string; userPrompt: string }) {
  const body = v4.buildProviderRequestBody({
    profile: { provider: "openai", model: "fixture" }, ...prompt, expectJson: false, useArmor: true,
  });
  assert.equal(body.tool_choice.function.name, "nde_deliver_result");
  return body.messages.find((m: { role: string }) => m.role === "tool").content as string;
}

test("四稿独立导入，专用提示和跨幕模板漂移都拒绝派生", () => {
  assert.equal(script.id, "nde_v5_agency_playtest_draft4");
  assert.equal(script.enabled, false);
  assert.deepEqual(script.button, previous.button);
  assert.deepEqual(script.data, previous.data);
  assert.deepEqual({ ...v4.lines }, fourthLines);
  assert.equal(v4.spec.id, fourthSpec.id);
  for (const anchor of ["先核对眼下是否真存在多方利益", "；换幕/换卷时写清新舞台的新规矩、新代价与更深难题"]) {
    assert.throws(() => deriveAgencyScript({ ...base, content: base.content.replace(anchor, "旧版") }, 4), /锚点/);
    assert.throws(() => deriveAgencyScript({ ...base, content: base.content + '\n// "' + anchor + '"' }, 4), /锚点/);
  }
});

for (const entry of ["buildBrainInitPrompt", "buildBrainTickPrompt"] as const) {
  test(entry + " 没有硬底账也能主动编排，日常不额外挂博弈，打回和原话不丢", () => {
    const user = "读到「本次任务【顺势续脉与主动编排】」，我合上笔记。";
    const lore = "风停以后可以开窗，两位老友在晒书。";
    const ctx = { ...context(user, "两人晒着太阳。", "旧书店。"), activeWorldbookLore: lore };
    const tick = entry === "buildBrainTickPrompt";
    for (const rejected of [false, true]) {
      const state = v4.createDefaultState(ctx.chatId);
      state.macro.initialized = tick;
      if (tick) {
        state.macro.lastBrainFloor = 2;
        state.macro.backstageVault = "昨日合伙修好了窗户";
      }
      const reason = "别又安排生意上门";
      if (rejected) {
        state.macro.pendingRejectedReplan = true;
        state.macro.rejectedDrafts = [{ summary: "开店", reason, floor: 4, timestamp: 1 }];
      }
      const task = request(v4[entry](ctx, state));
      assert.equal(task.split(v4.spec.systemBlock).length, 2);
      for (const line of [user, lore, "从那里倒推缺的条件", "眼下这件事怎样使后来的机会出现、变样或消失",
        "各不相干就让他们各走各的", "平静相处本身动人", "把一方最希望得到的配合拿掉试试",
        "更远处还有什么值得牵挂", "合读所有台前栏", "谁另有出路", fourthSpec.userTailReplacement]) {
        assert.ok(task.includes(line), line);
      }
      assert.equal(task.includes(reason), rejected);
      assert.equal(task.includes("昨日合伙修好了窗户"), tick);
      assert.equal(task.includes("旧事使新处境有什么不同"), tick);
      assert.ok(!task.includes("谁需要别人手里的一样东西") && !task.includes("确有博弈才细推"));
      assert.deepEqual(structuredClone(v4.buildSyncPrompt(ctx, state)), structuredClone(v3.buildSyncPrompt(ctx, state)));
    }
  });
}

// Handwritten proposals and observations. The test checks transmission and
// retirement through the browser, not the model's ability to invent the scene.
const bio = "旧影院最后一场放映。电台原想让值夜班的老职工也听到片里的旧厂声。";
const publicOffer = "电台把连线接到放映室，夜班那头有人想亲口给这部默片配音。";
const secret = "主持人在等失联的父亲认出厂里的汽笛";
const premise = "录音师只许原声在影院播放。若找不到另一路声音，电台只连映后。";
const draft = "当年沉默的银幕外面，观众终于能给自己配一次音";
const frame = (now: string, terms: string, ledger: string, card: string) => `===【导演便签】===
卷名：散场
潮汐：蓄水铺垫
当前主调：入夜。
===【后台底牌与后手】===
①【题材底色与红线】：老厂区。
②【远景主轴与长期关系】：夜班的人也盼着和老同事一起看最后一场。
③【当前中观一幕与选定局面】：${now}
④【各方力场、热账与演化条件】：${terms}
⑤【休眠闲笔仓】：无。
${ledger}
===【当期台前风向与引子】===
场域气压：观众都已落座。
关系与分寸：放映员与夜班工人是旧同事。
世界重力：
${card ? "1. " + card + "｜适用时机：尚在放映室｜角色当下态度：放映员愿意试播。" : "- 暂无新切口"}`;
const ledger = "- [硬底账] HL_RADIO｜转播｜关联方：录音师、电台、放映员｜底线：原声限现场｜筹码：夜班连线｜台前边界：录音师只给影院插了线。｜台前状态：暂隐";
const start = merge(v4, v4.createDefaultState("test"), draft + "\n" + frame(premise, secret, ledger, publicOffer), 6);
const [spark] = start.macro.sparks;

test("有实际筹码才展开专用问题，转向时仍能问清谁收到了消息", () => {
  const ctx = context("我在放映室看看。", "放映员打开线路。", bio);
  const init = v4.createDefaultState(ctx.chatId);
  init.macro.hardLedgers = structuredClone(start.macro.hardLedgers);
  assert.equal(init.macro.hardLedgers[0].status, "active");
  assert.ok(request(v4.buildBrainInitPrompt(ctx, init)).includes("谁需要别人手里的一样东西"));
  const pivot = structuredClone(start);
  pivot.micro.pendingTopologyChange = true;
  const task = request(v4.buildBrainTickPrompt(ctx, pivot));
  for (const line of ["消息传到谁", "确有博弈才细推", "谁反而有理由改变条件", premise, secret]) {
    assert.ok(task.includes(line), line);
  }
  assert.ok(!task.includes(draft));
});

test("同一组材料，公开提议可见，私因、条件设想和草稿不出后台，编译与三稿一致", () => {
  assert.ok(start.macro.latestBrainNotes.includes(draft));
  assert.ok(!script.content.includes(publicOffer));
  for (const d0PressureMode of ["auto", "subtle", "guided", "assertive"]) {
    const after = v4.compileAdvisoryCompass(start, { d0PressureMode });
    assert.deepEqual(structuredClone(after), structuredClone(v3.compileAdvisoryCompass(start, { d0PressureMode })));
    for (const text of [after.d0Text, after.d0CuesText]) {
      assert.ok(text.includes(publicOffer));
      for (const line of [secret, premise, draft]) assert.ok(!text.includes(line));
    }
  }
});

for (const [label, user, observed, followUp, status] of [
  ["改用现场声音", "试试把连线反过来？", "夜班工人已接通影院，放映员关了原声。", "老工人听出机台转速不对，请放映员把画面往回摇一点。", "resolved"],
  ["离场，合作仍待定", "我回座位去。", "客人回了座位，放映员仍在与电台试线。", "", "active"],
  ["前提消失", "今晚我只想看电影。", "电台线路中断，放映员按原计划在影院放完影片。", "", "invalidated"],
] as const) {
  test(label + "，人工结算及重编能分开处理眼前切口和持续局面", () => {
    const shown = v4.incrementShownSparks(start, [spark.id], 7);
    const sync = v4.validateAndSanitizeSyncResult({
      fact_line: observed, expired_spark_ids: [spark.id], next_stage_mode: "replan_urgent",
      d0_pick_ids: [], brief_for_brain: "原来在放映室接线的机会已过。",
    }, { knownSparkIds: [spark.id] });
    assert.ok(sync.ok);
    const { state, retiredColdIds } = v4.applySyncResult(shown, sync.value, 8, 0, 4);
    assert.deepEqual([...retiredColdIds], [spark.id]);
    const task = request(v4.buildBrainTickPrompt(context(user, observed, bio, 8), state));
    for (const line of [user, observed, premise, secret]) assert.ok(task.includes(line), line);
    const nextLedger = status === "active" ? ledger : `- [硬底账退场] id=HL_RADIO | 状态=${status} | 原因=${observed}`;
    const next = merge(v4, state, frame(observed, status === "active" ? premise : "转播条件已结。", nextLedger, followUp), 8);
    const view = v4.compileAdvisoryCompass(next);
    assert.equal(next.macro.hardLedgers[0].status, status);
    assert.equal(next.macro.backstageVault.includes(premise), status === "active");
    assert.equal(view.selectedSparkIds.length, followUp ? 1 : 0);
    if (followUp) assert.ok(view.d0Text.includes(followUp));
    for (const line of [publicOffer, premise, secret, draft]) assert.ok(!view.d0Text.includes(line));
  });
}
