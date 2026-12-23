import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import type { HarvestedContext } from "../../nde-v5/types";
import { boatCase, compositionTick } from "../curator-handoff/scenario";
import { withReunion } from "../curator-handoff/handoff";
import { REPO_ROOT } from "../composition-playtest/transforms.mjs";
import { agencyLines, agencySpec } from "./candidate.mjs";
import { buildAgencyPair, deriveAgencyScript, probeBrowserScript } from "./build-agency-playtest.mjs";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nde-agency-"));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const pair = await buildAgencyPair(dir);
const read = (file: string) => JSON.parse(fs.readFileSync(file, "utf8"));
const a = read(pair.control.path);
const b = read(pair.candidate.path);
const control = probeBrowserScript(a.content);
const agency = probeBrowserScript(b.content);

test("复用 A 的完整酒馆脚本，只改具名常量、尾句和包标识，锚点漂移或仓内路径拒绝构建", async () => {
  await assert.rejects(buildAgencyPair(REPO_ROOT), /仓库外/);
  assert.equal(a.id, "nde_v5_composition_playtest_a_v5");
  assert.equal(b.id, agencySpec.scriptId);
  assert.equal(b.type, "script");
  assert.equal(b.enabled, false);
  assert.deepEqual(b.button, a.button);
  assert.deepEqual(b.export_with, a.export_with);
  assert.deepEqual(b.data, a.data);
  assert.deepEqual({ ...agency.lines }, agencyLines);
  // Undo only the explicitly allowed edits and compare the entire browser code.
  const body = (js: string) => js.slice(js.indexOf("\n"));
  let restored = body(b.content);
  for (const [key, line] of Object.entries(agencyLines)) {
    restored = restored.replace(JSON.stringify(line), JSON.stringify(control.lines[key]));
  }
  for (const [key, value] of Object.entries(agencySpec)) {
    restored = restored.replaceAll(JSON.stringify(value), JSON.stringify(control.spec[key]));
  }
  assert.ok(restored === body(a.content));
  const extra = JSON.stringify(control.lines.COMPOSITION_STAGE1_EXPERIENCE_LINE);
  const dupe = a.content.replace("\n})();\n", "\n// " + extra + "\n})();\n");
  assert.throws(() => deriveAgencyScript({ ...a, content: dupe }), /必须恰好命中/);
});

function context(user: string, prose: string, bio = "周叔答应给跑团拍冲线。", floor = 6): HarvestedContext {
  const latest = { floor, role: "assistant" as const, proseExcerpt: prose, summary: "", rawLength: prose.length, swipeId: 0 };
  return {
    chatId: "test", chatBindingKey: "fixture::test", charHash: "fixture", charName: "旁白", userName: "苏乐",
    totalFloors: floor + 1, lastFloor: floor, lastIsUser: false, latestUserText: user,
    hasExplicitDirectorNote: false, isBypassMode: false, historicalSummaries: [], mvuSnapshot: "",
    charCardBio: bio, activeWorldbookLore: "", activeWorldbookKeys: [], isBlankOrMinimalCard: !bio,
    assistantTurnCount: floor / 2, latestAssistantTurn: latest,
    recentTurns: [
      { ...latest, floor: floor - 1, role: "user", proseExcerpt: user, rawLength: user.length },
      latest,
    ],
  };
}

const relay = context("多那张票你看着给吧。", "周叔应了一声，手机还在兜里。");
for (const [entry, rejected, ctx] of [
  ["buildBrainInitPrompt", false, context("进去看看。", "门虚掩着。", "")],
  ["buildBrainInitPrompt", true, context("我想再坐会儿。", "两人一起听完这张唱片。", "老友重逢。")],
  ["buildBrainTickPrompt", false, relay],
  ["buildBrainTickPrompt", true, context("票先别发。", "周叔把手机收回了。")],
] as const) {
  test(`${entry} ${rejected ? "打回" : "常规"} 组装新指引，故事材料和协议与 A 相同`, () => {
    const state = control.createDefaultState(ctx.chatId);
    state.macro.initialized = entry === "buildBrainTickPrompt";
    if (state.macro.initialized) state.macro.lastBrainFloor = 2;
    const reason = "别替我约好明天";
    if (rejected) {
      state.macro.pendingRejectedReplan = true;
      state.macro.rejectedDrafts = [{ summary: "旧约", reason, floor: 4, timestamp: 1 }];
    }
    const old = control[entry](ctx, state);
    const next = agency[entry](ctx, state);
    assert.ok(next.systemPrompt.includes(agency.spec.systemBlock));
    assert.equal(next.systemPrompt, old.systemPrompt.replace(control.spec.systemBlock, agency.spec.systemBlock));
    assert.ok(next.userPrompt.endsWith(agencySpec.userTailReplacement));
    assert.equal(next.userPrompt, old.userPrompt.replace(control.spec.userTailReplacement, agencySpec.userTailReplacement));
    assert.equal(next.userPrompt.includes(reason), rejected);
    const request = agency.buildProviderRequestBody({
      profile: { provider: "openai", model: "fixture" }, ...next, expectJson: false, useArmor: true,
    });
    const task = request.messages.find((m: { role: string }) => m.role === "tool").content;
    assert.ok(task.includes(agencyLines.COMPOSITION_STAGE1_TIMING_AND_HANDOFF_LINE));
    assert.ok(task.includes(agencyLines.COMPOSITION_STAGE2_DELIVERY_ITEM1_LINE));
    assert.ok(task.includes(ctx.latestUserText));
    assert.ok(task.includes(agencySpec.userTailReplacement));
  });
}

const plan = "阿禾私下想拍母亲交完棒的样子";
const belief = "周叔猜她会把录像发给跑团";
const first = "周叔在去终点的路上把空票转给阿禾，发来转赠回执。";
const stance = "他照约拍冲线，转票不包含替人揽下拍摄。";
const baseline = "周叔答应下来的事肯自己办。";
const raw = `让弯道与终点各有值得看的地方。
===【导演便签】===
卷名：看台两头
潮汐：蓄水铺垫
当前主调：弯道能看见交棒。
===【后台底牌与后手】===
①【题材底色与红线】：区运动会。
②【远景主轴与长期关系】：各自看比赛。
③【当前中观一幕与选定局面】：空票已交周叔安排，尚未发出。
④【各方力场、热账与演化条件】：${plan}。${belief}，仅是猜测。若票已收回，原安排作废。
⑤【休眠闲笔仓】：无。
===【当期台前风向与引子】===
场域气压：发令前的看台逐渐安静。
关系与分寸：${baseline}
世界重力：
1. ${first}｜适用时机：空票仍由周叔处置时｜角色当下态度：${stance}`;

const ownChoice = "阿禾把镜头留在交完棒的母亲身上，没去追最后一棒。";
const second = `===【导演便签】===
卷名：看台两头
潮汐：涨潮发酵
当前主调：弯道的人看不清终点。
===【后台底牌与后手】===
①【题材底色与红线】：区运动会。
②【远景主轴与长期关系】：各自看比赛。
③【当前中观一幕与选定局面】：周叔已把空票转给阿禾。她是否入场看后续正文。
④【各方力场、热账与演化条件】：${plan}。周叔在终点，尚未得知她打算拍什么。
⑤【休眠闲笔仓】：无。
===【当期台前风向与引子】===
场域气压：看台两头的欢呼隔了一阵。
关系与分寸：${baseline}
世界重力：
1. ${ownChoice}｜适用时机：阿禾已坐到弯道边，母亲刚交棒时｜角色当下态度：录下的片子先给母亲自己看。`;

function merge(rt: typeof agency, state: ReturnType<typeof agency.createDefaultState>, result: string, floor: number) {
  const fn = { name: "nde_deliver_result", arguments: JSON.stringify({ result }) };
  const tool = { choices: [{ message: { tool_calls: [{ function: fn }] }, finish_reason: "tool_calls" }] };
  const response = rt.parseProviderResponseText("openai", JSON.stringify(tool));
  assert.equal(response.rawText, result);
  const payload = rt.parseBrainProseOutput(response.rawText, response.explicitReasoning);
  const isInit = !state.macro.initialized;
  const check = rt.validateBrainCommitPayload(payload, {
    isInit, finishReason: response.finishReason, existingBackstageVault: state.macro.backstageVault,
  });
  assert.ok(check.ok, check.reason);
  const merged = rt.mergeBrainPayload(state, payload, floor, isInit);
  assert.ok(merged.accepted, merged.reason);
  return merged.state;
}

for (const revoked of [false, true]) {
  test(`人工回包走工具壳、落盘和 @D0，${revoked ? "收回委托后过窗" : "受托办完后核销"}，与 A 同路`, () => {
    const ctx = revoked
      ? context("先别发，留给小邱。", "周叔还没发票，看到消息就停了。", relay.charCardBio, 8)
      : context("好。", "周叔把空票转给阿禾，发来回执。", relay.charCardBio, 8);
    const trace = (rt: typeof agency) => {
      const state = merge(rt, rt.createDefaultState(ctx.chatId), raw, 6);
      const options = { d0PressureMode: "auto" };
      const before = rt.compileAdvisoryCompass(state, options);
      const [spark] = state.macro.sparks;
      assert.deepEqual([...before.selectedSparkIds], [spark.id]);
      assert.ok(before.d0Text.includes(first) && before.d0Text.includes(stance));
      for (const hidden of [plan, belief]) {
        assert.ok(state.macro.backstageVault.includes(hidden));
        assert.ok(!before.d0Text.includes(hidden));
      }

      // The latest input can overtake an already selected suggestion. These
      // settlements are synthetic inputs, not inferred from the player's text.
      const shown = rt.incrementShownSparks(state, [spark.id], 7);
      const sync = rt.buildSyncPrompt(ctx, shown, options);
      const validated = rt.validateAndSanitizeSyncResult({
        fact_line: ctx.latestAssistantTurn!.proseExcerpt,
        consumed_spark_ids: revoked ? [] : [spark.id],
        expired_spark_ids: revoked ? [spark.id] : [],
        next_stage_mode: "live_scene", d0_pick_ids: [], d0_pressure: "subtle",
      }, { knownSparkIds: [spark.id] });
      assert.ok(validated.ok);
      const { state: settled, retiredColdIds } = rt.applySyncResult(shown, validated.value, 8, 0, 4);
      if (revoked) {
        assert.deepEqual([...retiredColdIds], [spark.id]);
        assert.equal(settled.macro.sparks.length, 0);
      } else {
        assert.equal(settled.macro.sparks[0].status, "consumed");
      }
      const after = rt.compileAdvisoryCompass(settled, options);
      assert.equal(after.stageMode, "live_scene");
      assert.equal(after.selectedSparkIds.length, 0);
      assert.ok(after.d0Text.includes(baseline) && !after.d0Text.includes(first));
      const tick = rt.buildBrainTickPrompt(ctx, settled);
      assert.ok(tick.userPrompt.includes(ctx.latestUserText) && tick.userPrompt.includes(plan));
      const wake = rt.evaluateBrainWakeup(settled, rt.createDefaultApiSettings(), 8, false);
      // A separate, manually supplied Tick result. No assumption that the
      // scheduler woke here, or that accepting a ticket implied attendance.
      let followup;
      if (!revoked) {
        const next = merge(rt, settled, second, 8);
        followup = rt.compileAdvisoryCompass(next, options);
        assert.ok(followup.d0Text.includes(ownChoice));
        assert.ok(followup.d0Text.includes("阿禾已坐到弯道边，母亲刚交棒时"));
        assert.ok(!followup.d0Text.includes(first) && !followup.d0Text.includes(belief));
      }
      return { sync, before, after, validated, funnel: settled.macro.funnel, wake, followup };
    };
    assert.deepEqual(structuredClone(trace(agency)), structuredClone(trace(control)));
  });
}

test("安静散场可以清空盒子。若把未获授权的事写进公开栏，编译器本身挡不住", () => {
  const state = merge(agency, agency.createDefaultState("negative"), raw.replace(baseline, "苏乐已答应替跑团拍摄。"), 6);
  assert.ok(agency.compileAdvisoryCompass(state, {}).d0Text.includes("苏乐已答应替跑团拍摄。"));
  const quiet = merge(agency, state, `===【导演便签】===
卷名：看台两头
潮汐：退潮余波
当前主调：散场
===【后台底牌与后手】===
比赛结束，各自回家。
===【当期台前风向与引子】===
场域气压：看台渐空。
关系与分寸：${baseline}
世界重力：
- 暂无新切口`, 10);
  assert.equal(quiet.macro.intentionalEmptyBox, true);
  assert.equal(agency.compileAdvisoryCompass(quiet, {}).selectedSparkIds.length, 0);
});

test("酒馆包交叉核验。重逢提案只进入显式组装的 A 私有请求，不随人物稿或拒绝线带出", () => {
  for (const branch of ["passing", "refusal"] as const) {
    const { live, review } = boatCase(branch);
    const { ctx, base } = compositionTick(live);
    const tick = control.buildBrainTickPrompt(ctx, live.state);
    assert.equal(tick.systemPrompt, base.systemPrompt);
    assert.equal(tick.userPrompt, base.userPrompt);
    const draft = agency.buildBrainTickPrompt(ctx, live.state);
    const cue = review.offscreenStore.reunionCandidates[0].spoilerSafeSurfaceCue;
    const request = (runtime: typeof control, pair: typeof base) =>
      runtime.buildProviderRequestBody({
        profile: { provider: "openai", model: "fixture" }, ...pair, expectJson: false, useArmor: true,
      });
    const ordinary = request(control, tick);
    const staged = request(control, withReunion(tick, ctx, live, review));
    assert.equal(staged.tool_choice.function.name, "nde_deliver_result");
    assert.equal(JSON.stringify(ordinary).includes(cue), false);
    assert.equal(JSON.stringify(request(agency, draft)).includes(cue), false);
    assert.equal(withReunion(draft, ctx, live, review), draft);
    if (branch === "refusal") {
      assert.deepEqual(staged, ordinary);
      continue;
    }
    const changed = staged.messages.filter((m: {content?: string}, i: number) =>
      m.content !== ordinary.messages[i].content);
    assert.equal(changed.length, 1);
    assert.equal(changed[0].role, "tool");
    assert.equal(changed[0].content.split(cue).length, 2);
    assert.equal(changed[0].content.includes(review.chronicleStore.promises[0].evidenceQuote), true);
  }
});

test("自动取材核对两份酒馆脚本。旧楼只进单独生成的私有请求，拒绝原话仍属玩家", async () => {
  const { radioCase, hidden, planned } = await import("../curator-retrieval/sample");
  const { harvestHistory, buildHistoryTick } = await import("../curator-retrieval/retrieval");
  for (const variant of ["radio", "refusal", "ambiguous"] as const) {
    const source = radioCase(variant);
    const before = structuredClone(source);
    const ctx = harvestHistory(source);
    const { base, prompt, passage } = buildHistoryTick(source);
    const request = (runtime: typeof control, pair: typeof base) =>
      runtime.buildProviderRequestBody({
        profile: { provider: "openai", model: "fixture" }, ...pair, expectJson: false, useArmor: true,
      });
    const label = "【旧楼原文 · 仅供编剧核对】";
    for (const runtime of [control, agency]) {
      const tick = runtime.buildBrainTickPrompt(ctx, source.state);
      if (runtime === control) {
        assert.equal(tick.systemPrompt, base.systemPrompt);
        assert.equal(tick.userPrompt, base.userPrompt);
      }
      assert.ok(!JSON.stringify(request(runtime, tick)).includes(label));
      assert.ok(!runtime.compileAdvisoryCompass(source.state, {}).d0Text.includes(label));
    }
    assert.deepEqual(source, before);
    const ordinary = request(control, base);
    const isolated = request(control, prompt);
    if (variant === "ambiguous") {
      assert.deepEqual(isolated, ordinary);
      continue;
    }
    const changed = isolated.messages.filter((m: {content?: string}, i: number) =>
      m.content !== ordinary.messages[i].content);
    assert.equal(changed.length, 1);
    assert.equal(changed[0].role, "tool");
    assert.equal(isolated.tool_choice.function.name, "nde_deliver_result");
    const note = changed[0].content.split(label);
    assert.equal(note.length, 2);
    assert.equal(passage?.turns[2].role, "user");
    assert.ok(note[1].includes("F3/S0 玩家输入 " + JSON.stringify(source.chat[3].mes)));
    assert.ok(!note[1].includes(hidden) && !note[1].includes(planned));
  }
});
