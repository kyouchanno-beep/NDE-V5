import assert from "node:assert/strict";
import { after, test } from "node:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import vm from "node:vm";
import { probeBrowserScript } from "../agency-playtest/build-agency-playtest.mjs";
import { context, merge } from "../agency-playtest/test-support";
import { replaceExactOnce } from "../composition-playtest/transforms.mjs";
import { atlasCase, privateNote, proposal } from "../curator-retrieval/long-sample";
import { buildNine, deriveNine, nineSpec, nineAtlasSpec } from "./build.mjs";
import { arrangeNinth, ninthTail } from "./arrangement.mjs";
import type { NdeV5State } from "../../nde-v5/types";

const dir = mkdtempSync(join(tmpdir(), "nde-nine-"));
after(() => rmSync(dir, { recursive: true, force: true }));
const paths = await buildNine(dir);
const read = (file: string) => JSON.parse(readFileSync(file, "utf8"));
const parent = read(paths.eightAtlas), pack = read(paths.nineAtlas);
const old = probeBrowserScript(parent.content), rt = probeBrowserScript(pack.content);
const plain = read(paths.nine);

function orchestrator(js: string) {
  return vm.runInNewContext(replaceExactOnce(js, "\n})();\n",
    "\n  return _NdeV5Orchestrator;\n})();\n", "nine-test"),
    { console, setTimeout, clearTimeout, AbortController, URL, Headers, Response }, { timeout: 5000 });
}

test("九稿两包标识独立且默认停用，取材和绘卷跟随各自亲本，历史修复可独立撤回", () => {
  for (const [previous, current, spec] of [[read(paths.eight), plain, nineSpec], [parent, pack, nineAtlasSpec]]) {
    assert.equal(current.id, spec.scriptId);
    assert.equal(current.enabled, false);
    assert.deepEqual(current.button, previous.button);
    assert.deepEqual(current.data, previous.data);
    const content = current.content;
    assert.equal(probeBrowserScript(content).spec.systemBlock, rt.spec.systemBlock);
    assert.ok(!previous.content.includes(ninthTail));
    assert.ok(arrangeNinth(previous.content).includes("拿掉那段往事"));
    for (const text of ["方荞", "歪脖子火柴人", "preparePublic(", "ndeWorld.after", privateNote])
      assert.ok(!content.includes(text), text);
  }
  assert.ok(pack.content.includes("curatorLiveSix.recordAtlas(this);"));
  assert.ok(!plain.content.includes("recordAtlas("));
  assert.throws(() => deriveNine(pack));
  assert.throws(() => deriveNine({ ...parent, content: parent.content.replace("最高事实基准", "变更") }), /漂移/);
});

for (const entry of ["buildBrainInitPrompt", "buildBrainTickPrompt"]) {
  test(entry + " 正常与打回的实际工具请求保留原话、实绩、分歧与创作空间", () => {
    const tick = entry === "buildBrainTickPrompt";
    const user = "墙上写着「以正文为准」，我把灯关了。";
    const ctx = context(user, "他又说，三年前也是他关的灯。", "两个人都来过这里。");
    ctx.mvuSnapshot = "走廊亮灯";
    ctx.externalMemoryLedger = "三年前有一人未出席";
    for (const rejected of [false, true]) {
      ctx.mvuSourceFloor = rejected ? null : 2;
      const s = rt.createDefaultState(ctx.chatBindingKey);
      s.macro.initialized = tick;
      if (tick) {
        s.macro.lastBrainFloor = 2;
        s.macro.backstageVault = "当年由谁关灯仍有争议。";
      }
      if (rejected) {
        s.macro.pendingRejectedReplan = true;
        s.macro.rejectedDrafts = [{ summary: "约饭", reason: "我不去吃晚饭", floor: 4, timestamp: 1 }];
      }
      const body = rt.buildProviderRequestBody({
        profile: { provider: "openai", model: "fixture" }, ...rt[entry](ctx, s), expectJson: false, useArmor: true,
      });
      assert.equal(body.tool_choice.function.name, "nde_deliver_result");
      const text = body.messages.find((m: { role: string }) => m.role === "tool").content as string;
      assert.equal(text.split(rt.spec.systemBlock).length, 2);
      assert.ok(text.indexOf("拿掉那段往事") < text.indexOf("从草稿最有意思的地方"));
      for (const part of [user, ctx.mvuSnapshot, ctx.externalMemoryLedger, "拿掉那段往事", "想办的事能自己办到哪儿",
        "独力办成后的惊喜", "从草稿最有意思的地方", "亲近和旧许可", "当时实绩与各方说法",
        "近轮新行动和结果更新现状", "追述旧事要区分", "按记录时点核对", "追述不改写当时经过", ninthTail])
        assert.ok(text.includes(part), part);
      for (const part of ["最高事实基准", "近轮已演出正文 >", "一律以近轮真实正文为准", "与正文冲突时以正文为准", "请直接以近轮正文为准"])
        assert.ok(!text.includes(part), part);
      assert.equal(text.includes("当年由谁关灯仍有争议"), tick);
      assert.equal(text.includes("我不去吃晚饭"), rejected);
      assert.equal(text.includes("从实演重新选戏"), tick && !rejected);
      assert.equal(text.includes("不必给初遇补交情"), !tick && !rejected);
      assert.ok(rt.buildSyncPrompt(ctx, s).systemPrompt.includes("履行另计"));
    }
  });
}

// Stop the real orchestrator at the injected transport. No live service.
for (const script of [plain, pack]) {
  test(script.id + " 长档自然重编仍只有一个请求，保留旧提议、当事人的改口及其来处", async () => {
    const st = { name1: "薛陶", name2: "海岛天文台", chatId: "local", chat: [] as unknown[],
      chatMetadata: {}, extensionSettings: {} };
    const calls: { messages: { role: string; content?: string }[] }[] = [];
    const Engine = orchestrator(script.content);
    const engine = new Engine({
      getSTContext: () => st,
      fetchImpl: async (_url: string, options: RequestInit) => {
        calls.push(JSON.parse(String(options.body)));
        engine.activeControllers.get("brain").abort();
        throw Error("offline");
      },
    });
    const src = atlasCase("title", { chatBindingKey: engine.resolveLiveChatIdentity().bindingKey,
      userName: st.name1, charName: st.name2 });
    st.chat = src.chat;
    engine.state = src.state;
    engine.apiSettings.brain = { provider: "openai", baseUrl: "https://example.invalid", model: "fixture",
      proxyMode: "direct", antiRefusalMode: "tool_armor", apiKey: "mock" };
    await engine.runBrain("brain_tick", false);
    assert.equal(calls.length, 1);
    const text = calls[0].messages.find(m => m.role === "tool")!.content!;
    const marker = "【旧楼原文 · 仅供编剧核对】";
    assert.equal(text.split(marker).length, 2);
    assert.ok(text.indexOf(marker) < text.indexOf(ninthTail));
    for (const floor of [3, 11, 13, 14]) assert.ok(text.includes(src.chat[floor].mes!), String(floor));
    for (const hidden of [privateNote, proposal]) assert.ok(!text.includes(hidden));
    assert.ok(!JSON.stringify(engine.state).includes(marker));
  });
}

// Authored examples exercise the real provider envelope, parser, state,
// compiler and host bridge. No model generated or graded these scenes.
const bond = "两人从前轮流给对方的画补结尾。";
const surprise = "林禾这次画完了四格，两只失踪的袖子在树上兜着一窝小鸟。";
const privatePlan = "若愿意合画，林禾才会提议印一本送给老邻居。";
const tag = "私下打听过印厂";
const stance = "林禾愿意让对方只看。";
function scene(idea: string, pending: string) {
  return `===【导演便签】===
卷名：周末
潮汐：涨潮发酵
当前主调：周六洗衣。
===【后台底牌与后手】===
①【题材底色与红线】：当代日常。
②【远景主轴与长期关系】：两人曾一起画过一整本。
③【当前中观一幕与选定局面】：${pending}
④【各方力场、热账与演化条件】：邻居即将搬家。
⑤【休眠闲笔仓】：无。
===【当期台前风向与引子】===
场域气压：雨后放晴。
关系与分寸：${bond}
世界重力：
${idea || "- 暂无新切口"}`;
}
const seed: NdeV5State = merge(rt, rt.createDefaultState("fixture::test"), scene(
  `1. ${surprise}｜适用时机：两人在家时｜角色当下态度：${stance}｜焦点：${tag}
2. 楼下在搭戏台。｜适用时机：在街上｜角色当下态度：鼓手正在招人。`, privatePlan), 6);
const id = seed.macro.sparks[0].id;
const Engine = orchestrator(pack.content);
function inject(state: NdeV5State, latestUserInput: string) {
  const rows: { content: string; should_scan: boolean }[] = [];
  const engine = new Engine({
    getSTContext: () => ({ chat: [], name1: "苏乐", chatMetadata: {}, extensionSettings: {} }),
    injectPrompts: (p: typeof rows) => { rows.push(...p); },
  });
  engine.state = structuredClone(state);
  engine.apiSettings.d0WorldbookScan = true;
  engine.syncBridgeToTavern(false, { latestUserInput });
  for (const row of rows) {
    for (const hidden of [privatePlan, tag, "邻居即将搬家", "鼓手正在招人"])
      assert.ok(!row.content.includes(hidden), hidden);
  }
  return rows;
}

test("一张卡交足人物能独自完成的惊喜，关系依据不进世界书扫描，后手仍在后台", () => {
  const d0 = rt.compileAdvisoryCompass(seed, { d0MaxPlotSparks: 2 });
  assert.equal(seed.macro.sparks.length, 2);
  assert.deepEqual([...d0.selectedSparkIds], [id]);
  const rows = inject(seed, "我躺下了。");
  assert.deepEqual(rows.map(r => r.should_scan), [false, true]);
  assert.ok(rows[0].content.includes(bond));
  assert.ok(!rows[1].content.includes(bond));
  assert.ok(rows[1].content.includes(surprise) && rows[1].content.includes(stance));
  assert.ok(rt.buildBrainTickPrompt(context("我去买菜。", "门开了。"), seed).userPrompt.includes(privatePlan));
});

test("续演不重播惊喜或泄露私下判断，玩家改道后可无卡，保留有效相处方式", () => {
  const privateBelief = "林禾以为对方在装睡。";
  const shown = rt.incrementShownSparks(seed, [id], 7);
  const sync = rt.validateAndSanitizeSyncResult({
    fact_line: privateBelief, fact_holders: ["林禾"], fact_involved: ["林禾", "苏乐"],
    fact_epistemic: "belief", fact_certainty: "confirmed",
    next_stage_mode: "play_picks", d0_pressure: "guided", d0_pick_ids: [id], in_progress_spark_ids: [id],
  }, { knownSparkIds: [id] });
  assert.ok(sync.ok);
  const s = rt.applySyncResult(shown, sync.value, 8, 0, 4).state;
  const user = "我去洗衣房拿衣服。";
  const current = inject(s, user);
  assert.equal(s.macro.sparks[0].inProgressSummary, undefined);
  assert.ok(current.some(r => r.content.includes(stance)));
  for (const row of current) assert.ok(!row.content.includes(surprise) && !row.content.includes(privateBelief));
  const tick = rt.buildBrainTickPrompt(context(user, "两人一前一后出了门。", "休息日。", 8), s);
  for (const item of [user, privatePlan, privateBelief]) assert.ok(tick.userPrompt.includes(item), item);
  const next = merge(rt, s, scene("", "漫画留在家里。"), 8);
  const rows = inject(next, user);
  assert.deepEqual(rows.map(r => r.should_scan), [false]);
  assert.ok(rows[0].content.includes(bond) && !rows[0].content.includes(surprise));
  for (const state of [seed, s, next]) for (const d0PressureMode of ["auto", "guided", "subtle", "assertive"] as const) {
    const opts = { d0PressureMode, latestUserInput: user };
    assert.deepEqual(structuredClone(rt.compileAdvisoryCompass(state, opts)),
      structuredClone(old.compileAdvisoryCompass(state, opts)));
  }
});

test("比赛中的旧配合给了玩家可利用的条件，现场换办法时不把旧战术算成已经同意", () => {
  const shared = "两人同队时常借追兵的后轮带冲，如今已经分队。";
  const first = "方荞在海堤先冲出去，后面集团已经追近。";
  const reason = "江芦能让出单站，还要守住总成绩。";
  const open = "方荞是否还愿意带冲，取决于旧队友是否追上来。";
  const secret = "她另有队友准备在集团里接应。";
  const stage = `===【导演便签】===
卷名：海堤
潮汐：涨潮发酵
当前主调：赛段最后一弯。
===【后台底牌与后手】===
①【题材底色与红线】：公路赛
②【远景主轴与长期关系】：${shared}
③【当前中观一幕与选定局面】：${open}
④【各方力场、热账与演化条件】：${secret}
⑤【休眠闲笔仓】：无。
===【当期台前风向与引子】===
场域气压：起了侧风。
关系与分寸：${shared}
世界重力：
1. ${first}｜适用时机：仍在前方｜角色当下态度：${reason}`;
  const start = merge(rt, rt.createDefaultState("fixture::test"), stage, 6);
  const sid = start.macro.sparks[0].id;
  const [head, cue] = inject(start, "我先喘口气。");
  assert.ok(head.content.includes(shared) && cue.content.includes(first) && cue.content.includes(reason));
  const user = "我回去帮自己的队友。";
  const result = "苏乐已退回集团，江芦独自领骑。";
  const sync = rt.validateAndSanitizeSyncResult({
    fact_line: result, fact_epistemic: "fact", fact_certainty: "confirmed",
    next_stage_mode: "live_scene", expired_spark_ids: [sid],
  }, { knownSparkIds: [sid] });
  assert.ok(sync.ok);
  const now = rt.applySyncResult(rt.incrementShownSparks(start, [sid], 7), sync.value, 8, 0, 4).state;
  const d0 = rt.compileAdvisoryCompass(now);
  assert.equal(d0.stageMode, "live_scene");
  assert.equal(d0.selectedSparkIds.length, 0);
  const follow = inject(now, "看看队友还跟得上吗。");
  assert.ok(follow.length && follow.every(r => !r.content.includes(first)));
  for (const row of [head, cue, ...follow]) assert.ok(!row.content.includes(open) && !row.content.includes(secret));
  const tick = rt.buildBrainTickPrompt(context(user, result, "环岛赛。", 8), now);
  for (const item of [user, result, open, secret]) assert.ok(tick.userPrompt.includes(item), item);
});
