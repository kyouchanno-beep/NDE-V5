import assert from "node:assert/strict";
import { after, test } from "node:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { probeBrowserScript } from "../agency-playtest/build-agency-playtest.mjs";
import { context, merge } from "../agency-playtest/test-support";
import { buildEight, deriveEight, eightSpec, eightAtlasSpec } from "./build.mjs";
import { eighthTail } from "./arrangement.mjs";

const dir = mkdtempSync(join(tmpdir(), "nde-eight-"));
after(() => rmSync(dir, { recursive: true, force: true }));
const paths = await buildEight(dir);
const read = (path: string) => JSON.parse(readFileSync(path, "utf8"));
const seven = read(paths.seven), atlas = read(paths.atlas);
const standalone = read(paths.eight), pack = read(paths.eightAtlas);
const rt = probeBrowserScript(pack.content);
const old = probeBrowserScript(atlas.content);

test("独立脚本与绘卷包共用同一稿，公开整理离线样例不进酒馆，旧稿可重建", () => {
  for (const [parent, current, spec] of [[seven, standalone, eightSpec], [atlas, pack, eightAtlasSpec]]) {
    assert.equal(current.id, spec.scriptId);
    assert.equal(current.enabled, false);
    assert.deepEqual(current.button, parent.button);
    assert.deepEqual(current.data, parent.data);
    assert.equal(probeBrowserScript(current.content).spec.systemBlock, rt.spec.systemBlock);
    assert.ok(!parent.content.includes(eighthTail));
    for (const str of ["露台放映会", "preparePublic(", "ndeWorld.after", "给献剑的人", "夜光贴纸", "天文馆画星空"])
      assert.ok(!current.content.includes(str), str);
  }
  assert.ok(pack.content.includes("curatorLiveSix.recordAtlas(this);"));
  assert.ok(!standalone.content.includes("recordAtlas("));
  assert.ok(readFileSync(paths.publicDemo, "utf8").includes("露台放映会"));
  assert.throws(() => deriveEight(pack));
  assert.throws(() => deriveEight({ ...atlas, content: atlas.content.replace("const topicLabel =", "const changed =") }), /锚点/);
});

for (const entry of ["buildBrainInitPrompt", "buildBrainTickPrompt"]) {
  test(entry + " 工具请求先选戏再交付，保留玩家原话、打回、Sync 与已有协议", () => {
    const tick = entry === "buildBrainTickPrompt";
    const user = "先读这行，关系与分寸：跨场仍可用。";
    const ctx = context(user, "她把日历倒扣在桌上。");
    for (const rejected of [false, true]) {
      const s = rt.createDefaultState(ctx.chatBindingKey);
      s.macro.initialized = tick;
      if (tick) {
        s.macro.lastBrainFloor = 2;
        s.macro.backstageVault = "失约缘故尚无定论。";
      }
      if (rejected) {
        s.macro.pendingRejectedReplan = true;
        s.macro.rejectedDrafts = [{ summary: "宴请", reason: "不去吃酒", floor: 4, timestamp: 1 }];
      }
      const prompt = rt[entry](ctx, s);
      const body = rt.buildProviderRequestBody({
        profile: { provider: "openai", model: "fixture" },
        ...prompt, expectJson: false, useArmor: true,
      });
      assert.equal(body.tool_choice.function.name, "nde_deliver_result");
      const text = body.messages.find((m: { role: string }) => m.role === "tool").content;
      assert.equal(text.split(rt.spec.systemBlock).length, 2);
      for (const line of [user, "省略中间这段", "依他的品味", "同一件事到了另一个人手里", "从那里倒推",
        "分清", "把依赖回应的好点子连同成立条件留给后来", "区分盼望、约定和实绩", "不列玩家的行动方案",
        "只写无需预设玩家下一步便能成立的部分", eighthTail]) assert.ok(text.includes(line), line);
      assert.equal(text.includes("上回值得期待的事"), tick && !rejected);
      assert.equal(text.includes("先想玩家亲历它"), !tick && !rejected);
      assert.equal(text.includes("不去吃酒"), rejected);
      assert.equal(text.includes("失约缘故尚无定论"), tick);
      assert.ok(!text.includes("用同一批人和条件另排一次"));
      assert.deepEqual(structuredClone(rt.buildSyncPrompt(ctx, s)), structuredClone(old.buildSyncPrompt(ctx, s)));
    }
  });
}

// Authored fixtures. The parser, merge, Sync settlement, selection, actual
// handoff and scan rows run inside the candidate. No model is simulated as a judge.
const privateTag = "归谱以后也许另立门户";
const privateNext = "倘若试剑，才有机会看见合力绞剑。";
const plan = "试过以后或许会请他们开馆。";
const publicEntry = "鱼行掌柜领着五人来还剑，长凳上摆了剖鱼刀。";
const stance = "鱼行掌柜说一个人使不出来。";
const prior = "按规矩，能使出失传剑招的外人可以献剑。";
function scene(now: string, cards: string, tie = prior) {
  return `===【导演便签】===
卷名：雨停
潮汐：涨潮发酵
当前主调：故人归山。
===【后台底牌与后手】===
①【题材底色与红线】：战后
②【远景主轴与长期关系】：双方尚未商妥。
③【当前中观一幕与选定局面】：${now}
④【各方力场、热账与演化条件】：掌柜私下想用赏钱另谋生路。
⑤【休眠闲笔仓】：无。
===【当期台前风向与引子】===
场域气压：春风和缓。
关系与分寸：${tie}
世界重力：
${cards || "- 暂无新切口"}`;
}
const draft = plan + "\n" + scene(privateNext,
  `1. ${publicEntry}｜适用时机：仍在坪前｜角色当下态度：${stance}｜焦点：${privateTag}
2. 花匠在卖桃树。｜适用时机：城南｜角色当下态度：有树苗可送。`);
const seeded = merge(rt, rt.createDefaultState("test"), draft, 6);
const id = seeded.macro.sparks[0].id;
const progress = "鱼行掌柜把剖鱼刀搁在长凳上，人已经到齐。";
function settled(mode: string, privateFact = false) {
  const shown = rt.incrementShownSparks(seeded, [id], 7);
  const reply = rt.validateAndSanitizeSyncResult({
    fact_line: progress, fact_involved: ["鱼行掌柜"], fact_holders: privateFact ? ["掌柜"] : [],
    next_stage_mode: mode, d0_pick_ids: mode === "play_picks" ? [id] : [],
    in_progress_spark_ids: [id], d0_pressure: "guided",
  }, { knownSparkIds: [id] });
  assert.ok(reply.ok);
  return rt.applySyncResult(shown, reply.value, 8, 0, 4).state;
}

test("无可靠公开进展，七稿会回填内部题名，八稿正文与世界书扫描都不取题名或来源编号", () => {
  const s = settled("play_picks", true);
  assert.equal(s.macro.sparks[0].focusTag, privateTag);
  assert.equal(s.macro.sparks[0].inProgressSummary, undefined);
  for (const fallback of [privateTag, "隐藏的来源编号"]) {
    if (fallback !== privateTag) {
      delete s.macro.sparks[0].focusTag;
      s.macro.sparks[0].sourceId = fallback;
    }
    for (const d0PressureMode of ["auto", "guided", "assertive", "subtle"]) {
      const a = old.compileAdvisoryCompass(s, { d0PressureMode });
      const b = rt.compileAdvisoryCompass(s, { d0PressureMode });
      assert.ok(a.d0CuesText.includes(fallback) && a.d0Text.includes(fallback));
      assert.deepEqual([...b.selectedSparkIds], [id]);
      assert.equal(b.effectivePressure, a.effectivePressure);
      for (const text of [b.d0Text, b.d0CuesText]) {
        assert.ok(text.includes("进行中承接") && text.includes(stance));
        for (const bad of [fallback, progress, publicEntry, privateNext, plan]) assert.ok(!text.includes(bad));
      }
    }
  }
});

test("首轮仍单卡，公开进展继续传递，过期不会用内部题名补空", () => {
  const d0 = rt.compileAdvisoryCompass(seeded, { d0MaxPlotSparks: 2 });
  assert.equal(seeded.macro.sparks.length, 2);
  assert.deepEqual([...d0.selectedSparkIds], [id]);
  assert.ok(d0.d0Text.includes(publicEntry) && d0.d0Text.includes(stance));
  for (const text of [d0.d0CuesText, d0.d0Text]) {
    for (const bad of [privateTag, plan, privateNext, "花匠在卖桃树"]) assert.ok(!text.includes(bad));
  }
  const s = settled("play_picks");
  assert.equal(s.macro.sparks[0].inProgressSummary, progress);
  const active = rt.compileAdvisoryCompass(s);
  assert.ok(active.d0CuesText.includes(progress) && active.d0Text.includes(progress));
  assert.deepEqual(structuredClone(active), structuredClone(old.compileAdvisoryCompass(s)));
  s.micro.lastSyncedFloor += 2;
  const stale = rt.compileAdvisoryCompass(s);
  for (const text of [stale.d0Text, stale.d0CuesText])
    assert.ok(!text.includes(privateTag) && !text.includes(progress) && text.includes(stance));
});

test("现场续演不替玩家选法，遇到改道，重编还能读到条件但不复活旧卡", () => {
  const s = settled("live_scene");
  const live = rt.compileAdvisoryCompass(s);
  assert.equal(live.stageMode, "live_scene");
  assert.ok(live.d0Text.includes("合演依原有授权"));
  assert.equal(live.d0CuesText, old.compileAdvisoryCompass(s).d0CuesText);
  const change = "我不上试剑坪，先回家。";
  const outcome = "众人仍在阶前，我已经回家。";
  const tick = rt.buildBrainTickPrompt(context(change, outcome, "守城结束。", 8), s);
  for (const part of [change, outcome, privateNext]) assert.ok(tick.userPrompt.includes(part));
  assert.ok(!tick.userPrompt.includes(plan));
  const next = merge(rt, s, scene("旧事暂且搁下。", "", "故人仍可来往。"), 8);
  const d0 = rt.compileAdvisoryCompass(next);
  assert.equal(d0.selectedSparkIds.length, 0);
  assert.ok(!d0.d0Text.includes(publicEntry) && !d0.d0Text.includes(privateNext));
});

test("两个人留在家里就成立，当前提议和需等回应的后手分别传给正文与下一次编排", () => {
  const idea = "闻溪在家开起小天文馆，把夜光星分给对方一半。";
  const pending = "若对方想听她的往事，才有意介绍独居时住过的地方。";
  const home = merge(rt, rt.createDefaultState("test"), scene(pending,
    `1. ${idea}｜适用时机：两人在家｜角色当下态度：闻溪喜欢画自己的星空。`,
    "两人已同住多年。"), 6);
  const d0 = rt.compileAdvisoryCompass(home);
  assert.ok(d0.d0Text.includes(idea));
  assert.ok(!d0.d0Text.includes(pending) && !d0.d0CuesText.includes(pending));
  const next = rt.buildBrainTickPrompt(context("我想歇一会。", "灯灭了。", "星期日。", 8), home);
  assert.ok(next.userPrompt.includes(pending));
});
