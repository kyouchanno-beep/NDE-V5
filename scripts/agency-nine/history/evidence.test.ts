import assert from "node:assert/strict";
import { after, test } from "node:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import vm from "node:vm";
import { buildEight } from "../../agency-eight/build.mjs";
import { probeBrowserScript } from "../../agency-playtest/build-agency-playtest.mjs";
import { context, merge } from "../../agency-playtest/test-support";
import { replaceExactOnce } from "../../composition-playtest/transforms.mjs";
import { applyHistory } from "./transform.mjs";
import { deriveNine } from "../build.mjs";
import type { NdeV5State } from "../../../nde-v5/types";

const dir = mkdtempSync(join(tmpdir(), "nde-history-"));
after(() => rmSync(dir, { force: true, recursive: true }));
const paths = await buildEight(dir);
const read = (path: string): string => JSON.parse(readFileSync(path, "utf8")).content;
const original = read(paths.eightAtlas);
const old = probeBrowserScript(original);
type Runtime = typeof old;

function draft(ledger = "", inscription = "", volume = "卷名：青瓦", pitch = "也许能请回老班主返场。") {
  return `===【导演便签】===
${volume}
潮汐：涨潮发酵
当前主调：${pitch}
${inscription && "永久锚点：" + inscription}
===【后台底牌与后手】===
①【题材底色与红线】：春末的戏班。
②【远景主轴与长期关系】：几家人分头寻人。
③【当前中观一幕与选定局面】：岑师傅敲开了侧门。
④【各方力场、热账与演化条件】：许老板只肯当面议价。
⑤【休眠闲笔仓】：旧曲谱仍在。
${ledger}
===【当期台前风向与引子】===
场域气压：院里渐渐安静。
关系与分寸：许老板和岑师傅同门。
世界重力：
- 暂无新切口`;
}

function scene(floor = 6) {
  return context("我替你看门。", "招贴还在，首演改到明天了。", "戏班", floor);
}

function started(rt: Runtime): NdeV5State {
  return merge(rt, rt.createDefaultState(scene().chatBindingKey), draft(), 2);
}

function sync(rt: Runtime, state: NdeV5State, floor: number, fact: string, fields = {}, options = {}, swipe = 0): NdeV5State {
  const reply = rt.validateAndSanitizeSyncResult({ fact_line: fact, ...fields }, { knownSparkIds: [] });
  assert.ok(reply.ok, reply.reason);
  return rt.applySyncResult(state, reply.value, floor, swipe, 4, options).state;
}

function sent(rt: Runtime, prompt: { systemPrompt: string; userPrompt: string }) {
  const body = rt.buildProviderRequestBody({
    profile: { provider: "openai", model: "fixture" }, ...prompt, expectJson: false, useArmor: true,
  });
  assert.equal(body.tool_choice.function.name, "nde_deliver_result");
  return body.messages.find((m: { role: string }) => m.role === "tool").content as string;
}

function advance(rt: Runtime, state: NdeV5State) {
  for (let f = 6; f <= 20; f += 2) state = sync(rt, state, f, `搬完第${f}箱。`);
  return state;
}

const belief = "旧戏院已经停演";
const labels = { fact_epistemic: "belief", fact_certainty: "confirmed", fact_involved: ["许老板"], fact_holders: ["岑师傅"] };
const fix = (key: string) => `- [事实勘误] ${key}：演出如期举行｜类型：事实`;
const first = "首演照常举行。";
const second = "首演未照常举行。";

function volumes(rt: Runtime) {
  const before = merge(rt, started(rt), draft("", first), 4);
  return merge(rt, before, draft("", second, "新卷：台外", "回乡。"), 6);
}

test("八稿对照 · 场记入早年史丢归属，EV 与楼号都能改已确认记录，换卷主调和相反碑文并列", () => {
  const s = sync(old, started(old), 4, belief, labels);
  const early = sent(old, old.buildBrainTickPrompt(scene(), s));
  assert.ok(early.includes("[主观] " + belief + "（涉及：许老板）（知情/持有者：岑师傅）"));
  const last = sent(old, old.buildBrainTickPrompt(scene(22), advance(old, s)));
  assert.ok(last.includes("[F4 场记归档] " + belief));
  assert.ok(!last.includes("[主观] " + belief));
  const ok = sync(old, started(old), 4, "演出已经取消");
  for (const key of ["F4", ok.micro.recentFacts[0].id!]) {
    const next = merge(old, ok, draft(fix(key)), 6);
    assert.equal(next.micro.recentFacts[0].fact, "演出如期举行");
    assert.equal(next.micro.recentFacts[0].source, "sync");
  }
  const v = volumes(old);
  const tick = sent(old, old.buildBrainTickPrompt(scene(8), v));
  for (const text of [first, second, "阶段收束：也许能请回老班主返场。"]) assert.ok(tick.includes(text), text);
});

const scripts = [read(paths.eight), original].map(applyHistory);
const [plain, plus] = scripts.map(probeBrowserScript);

test("八稿两包都可独立变换，来源漂移或重复应用时停编", () => {
  assert.throws(() => applyHistory(scripts[0]), /锚点/);
  assert.throws(() => applyHistory(original.replace("const autoInscription =", "const drift =")), /锚点/);
  for (const src of scripts) {
    for (const example of [belief, first, second, "岑师傅", "王冠", "旧戏院"]) assert.ok(!src.includes(example));
    assert.ok(!src.includes("场记归档] ${f.fact}"));
  }
});

test("Tick、打回、早年归档与 Sync 同传原 ID、涉及者、持有者及判断范围", () => {
  for (const rt of [plain, plus]) for (const [type, badge, certainty] of [
    ["belief", "[主观]", "confirmed"], ["plan", "[计划]", "confirmed"],
    ["hypothesis", "[推测][待复核]", "uncertain"], ["fact", "[待复核]", "uncertain"],
  ]) {
    const s = sync(rt, started(rt), 4, belief, { ...labels, fact_epistemic: type, fact_certainty: certainty });
    const line = `${s.micro.recentFacts[0].id} [F4]${badge} ${belief}（涉及：许老板）（知情/持有者：岑师傅）`;
    const later = advance(rt, s);
    later.macro.pendingRejectedReplan = true;
    later.macro.rejectedDrafts = [{ floor: 20, reason: "不用这版", summary: "南下", timestamp: 1 }];
    for (const text of [
      sent(rt, rt.buildBrainTickPrompt(scene(), s)),
      sent(rt, rt.buildBrainTickPrompt(scene(22), later)),
      rt.buildSyncPrompt(scene(), s).userPrompt,
    ]) {
      const rows = text.split("\n").filter((r: string) => r.includes(belief));
      assert.ok(rows.length && rows.every((r: string) => r.includes(line)), rows.join("\n"));
    }
    const ctx = scene(22);
    ctx.historicalSummaries = [{ floor: 4, summary: "当日客满" }];
    const withSummary = sent(rt, rt.buildBrainTickPrompt(ctx, later));
    assert.ok(withSummary.includes("[F4 摘要] 当日客满"));
    assert.ok(!withSummary.includes("[场记] 当日客满"));
    assert.ok(withSummary.includes(line), "同楼摘要不能替另一件事、另一人的认知作证");
    ctx.externalMemoryReplacesSummaries = true;
    ctx.externalMemoryBeforeFloor = 5;
    const replaced = sent(rt, rt.buildBrainTickPrompt(ctx, later));
    assert.ok(!replaced.includes(line), "仍遵守外部记忆已经接管的范围");
  }
});

test("换卷保留显式碑文与上卷主调，标清各自来源和录入楼，旧档保留原状", () => {
  const s = volumes(plus);
  assert.equal(s.macro.arcWave.volumeNumber, 2);
  assert.equal(s.macro.coldMilestones.length, 3);
  const legacy = { id: "MS_1_1", floor: 1, volume: 1, inscription: "《旧台》阶段收束：立刻返场。" };
  s.macro.coldMilestones.unshift(legacy);
  const before = structuredClone(s.macro.coldMilestones);
  const text = sent(plus, plus.buildBrainTickPrompt(scene(8), s));
  const lines = [
    "旧档来源未分，可能含预告",
    "[V1·F1·旧档] " + legacy.inscription,
    "[V1·F4·编剧碑文] " + first,
    "[V1·F6·上卷主调·当时构想，非实绩] 《青瓦》也许能请回老班主返场。",
    "[V2·F6·编剧碑文] " + second,
  ];
  let pos = -1;
  for (const line of lines) {
    assert.ok(text.indexOf(line) > pos, line);
    pos = text.indexOf(line);
  }
  assert.deepEqual(structuredClone(s.macro.coldMilestones), before);
  const d0 = plus.compileAdvisoryCompass(s);
  for (const hidden of [first, second, "返场"]) assert.ok(!d0.d0Text.includes(hidden) && !d0.d0CuesText.includes(hidden));
  const repeat = merge(plus, s, draft("", second, "卷名：台外"), 8);
  assert.deepEqual(structuredClone(repeat.macro.coldMilestones), before);
  const changed = merge(plus, s, draft("", "首演未照常举行？", "卷名：台外"), 8);
  assert.equal(changed.macro.coldMilestones.length, before.length + 1);
  s.macro.pendingRejectedReplan = true;
  const retry = merge(plus, s, draft("", "", "新卷：散场"), 8);
  assert.deepEqual(structuredClone(retry.macro.coldMilestones), before);
});

test("多人误解和实际约定可以并存，公开进展仍可承接，私下认知不进正文", () => {
  const premise = "林掌柜和隋班主约好明早排练。林掌柜把迟到当作躲债，隋班主以为林掌柜没看招贴。";
  const publicPart = "林掌柜和隋班主约好明早排练。";
  const seeded = merge(plus, started(plus), draft().replace("- 暂无新切口", "1. 林掌柜提出明早排练。｜适用时机：散班前｜角色当下态度：隋班主想试试。｜焦点：排练"), 4);
  const msg = plus.buildSyncPrompt(context("他们怎么说？", premise), seeded);
  for (const t of ["即使彼此误解", "履行另计", "句中写清", "在句内各归其主", "知情有限就标明"]) assert.ok(msg.systemPrompt.includes(t), t);
  const id = seeded.macro.sparks[0].id;
  const shown = plus.incrementShownSparks(seeded, [id], 5);
  for (const privatePart of [false, true]) {
    const s = sync(plus, shown, 6, privatePart ? premise : publicPart, {
      fact_involved: ["林掌柜", "隋班主"], fact_holders: privatePart ? ["林掌柜", "隋班主"] : [],
      in_progress_spark_ids: [id], next_stage_mode: "play_picks", d0_pick_ids: [id], d0_pressure: "guided",
    });
    assert.equal(s.micro.recentFacts[0].certainty, "confirmed");
    assert.equal(s.micro.recentFacts[0].epistemicType, "fact");
    assert.equal(s.macro.sparks[0].inProgressSummary, privatePart ? undefined : publicPart);
    const tick = sent(plus, plus.buildBrainTickPrompt(scene(8), s));
    assert.ok(tick.includes(privatePart ? premise : publicPart));
    const d0 = plus.compileAdvisoryCompass(s, { d0PressureMode: "guided" });
    assert.ok(!d0.d0Text.includes("躲债") && !d0.d0CuesText.includes("躲债"));
    if (!privatePart) assert.ok(d0.d0CuesText.includes(publicPart));
  }
});

test("仅沿枚举和台账协议解释类型，异常标记不坐实为真", () => {
  const bad = "这只是他以为的计划";
  for (const fields of [{ fact_epistemic: bad }, { fact_certainty: "未得到明确答复" }]) {
    const s = sync(plus, started(plus), 4, belief, fields);
    assert.equal(s.micro.recentFacts[0].certainty, "uncertain");
  }
  const shelf = merge(plus, started(plus), draft(`- [归档事实] F4 ${belief}｜类型：${bad}
- [归档事实] F4 招贴作废｜类型：主观｜涉及：许老板｜知情：岑师傅`), 6);
  assert.equal(shelf.macro.dormantFacts?.length, 1);
  assert.equal(shelf.macro.dormantFacts?.[0].epistemicType, "belief");
  const tick = sent(plus, plus.buildBrainTickPrompt(scene(8), shelf));
  assert.ok(tick.includes("[主观] 招贴作废（涉及：许老板）（知情/持有者：岑师傅）"));
});

// The exact browser orchestration path and request body, with a local
// transport that returns a handwritten tool result. No provider is called.
const integrated = [paths.eight, paths.eightAtlas].map(file => deriveNine(JSON.parse(readFileSync(file, "utf8"))).content);
const engines = integrated.map(script => vm.runInNewContext(replaceExactOnce(script, "\n})();\n",
  "\nreturn { Engine: _NdeV5Orchestrator, computeBranchSig, normalizeProseForTimelineGuard };\n})();\n",
  "history-test:browser"), { console, URL, Headers, Response, setTimeout, clearTimeout, AbortController }, { timeout: 5000 }));

const uncertain = "首演日期不明";
const source = "招贴上第二个字被雨冲花了。";
const corrected = "首演延期一天。";
const correction = (key: string) => `- [事实勘误] ${key}：${corrected}｜类型：事实`;
type Row = { mes: string; is_user?: boolean; swipe_id?: number; swipes?: string[]; hidden?: boolean };

function host(index = 1) {
  const rt = [plain, plus][index], browser = engines[index], ctx = scene();
  const chat: Row[] = [{ mes: "戏院开门。" }, { mes: "我去看戏。", is_user: true }, { mes: "来了。" },
    { mes: "看一眼。" , is_user: true }, { mes: source, swipe_id: 0 }, { mes: ctx.latestUserText, is_user: true },
    { mes: ctx.latestAssistantTurn!.proseExcerpt, swipe_id: 0 }];
  function signature(floor: number, prose = chat[floor].mes, swipeId = 0) {
    return browser.computeBranchSig({ chatBindingKey: ctx.chatBindingKey, floor, swipeId,
      proseAnchor: browser.normalizeProseForTimelineGuard(prose) });
  }
  const api = rt.createDefaultApiSettings();
  api.brain = { ...api.brain, provider: "openai", proxyMode: "direct", antiRefusalMode: "tool_armor",
    apiKey: "fixture", model: "offline", baseUrl: "https://offline.invalid/v1" };
  const live = { chatId: ctx.chatId, bindingKey: ctx.chatBindingKey, isReliable: true, groupId: "", lastFloor: ctx.lastFloor };
  const sent: string[] = [];
  let reply = "", inFlight = () => {};
  const host = {
    getSTContext: () => ({ chat, name1: ctx.userName, chatMetadata: {} }),
    fetchImpl: async (_: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body));
      sent.push(body.messages.find((m: { role: string }) => m.role === "tool").content);
      inFlight();
      const fn = { name: "nde_deliver_result", arguments: JSON.stringify({ result: reply }) };
      const result = { choices: [{ message: { tool_calls: [{ function: fn }] }, finish_reason: "tool_calls" }] };
      return new Response(JSON.stringify(result), { headers: { "Content-Type": "application/json" } });
    },
  };
  const app = new browser.Engine(host);
  const state = sync(rt, started(rt), 4, uncertain, { ...labels, fact_certainty: "uncertain" }, { branchSig: signature(4) });
  const row = state.micro.recentFacts[0];
  Object.assign(app, {
    apiSettings: api, state, host, resolveLiveChatIdentity: () => live,
    harvestCurrentContext: async () => ctx,
    probeLiveChatTimeline: () => ({ lastFloor: ctx.lastFloor, latestAssistant: ctx.latestAssistantTurn }),
    ensureActiveChatSynced() {}, syncBridgeToTavern() {}, emit() {}, persistState() {},
  });
  async function run(command = correction(row.id!), change = () => {}, reject = false) {
    reply = draft(command, "院门重新打开。", "卷名：守门", "有人等在门外。");
    inFlight = change;
    const accepted = reject ? await app.rejectAndReplan("不想看返场。") : await app.runBrain("brain_tick", false);
    assert.equal(accepted, true, app.statusBanner);
    assert.equal(sent.length, 1);
    assert.equal(app.state.macro.directorPitch, "有人等在门外。");
    return app.state as NdeV5State;
  }
  return { app, chat, ctx, sent, live, state, row, run, signature };
}

test("正常与打回 Tick 的实发工具请求都只接受本次可核验的单点勘误，旧版本信息随修订传到后来", async () => {
  for (const i of [0, 1]) for (const rejected of [false, true]) {
    const { app, run, sent: calls, row } = host(i);
    const s = await run(correction(rejected ? "F4" : row.id!), undefined, rejected);
    assert.ok(calls[0].includes("拿掉那段往事"));
    assert.ok(calls[0].includes("待复核存疑记录") && calls[0].includes(row.id!));
    assert.equal(calls[0].includes("不想看返场。"), rejected);
    assert.deepEqual(structuredClone(s.micro.recentFacts), [{ ...structuredClone(row), fact: corrected,
      epistemicType: "fact", certainty: "confirmed", source: "brain" }]);
    assert.ok(!app.state.worldAtlas?.anchors.length);
    const next = sent(plus, plus.buildBrainTickPrompt(scene(22), advance(plus, s)));
    assert.ok(next.includes(`[编剧勘误] ${row.id} [F4] ${corrected}（涉及：许老板）（知情/持有者：岑师傅）`));
    assert.ok(!next.includes(`[场记] ${row.id}`));
  }
});

test("已确认记录按完整 ID、楼号都不能覆盖，无授权的独立合并不能自行授予勘误权", async () => {
  for (const byId of [true, false]) {
    const { run, row, state } = host();
    row.certainty = "confirmed";
    row.epistemicType = "fact";
    row.fact = "演出已经取消";
    const s = await run(fix(byId ? row.id! : "F4"));
    assert.deepEqual(structuredClone(s.micro.recentFacts), structuredClone(state.micro.recentFacts));
    assert.ok(s.macro.coldMilestones.some(m => m.inscription === "院门重新打开。"));
  }
  const { state, row } = host();
  const untrusted = merge(plus, state, draft(correction(row.id!)), 6);
  assert.deepEqual(structuredClone(untrusted.micro.recentFacts), [structuredClone(row)]);
});

test("同楼多记录只接受唯一 ID，重号、重复指令、无效标签都不择一写入", async () => {
  for (const mode of ["floor", "id", "duplicate", "conflict", "unknown"]) {
    const { state, row, run } = host();
    const other = { ...row, id: mode === "duplicate" ? row.id!.toUpperCase() : "RC_F4_second",
      source: "catchup" as const, fact: "另笔账" };
    state.micro.recentFacts.push(other);
    const key = mode === "floor" ? "F4" : row.id!;
    const cmd = mode === "conflict" ? correction(key) + "\n" + fix(key) :
      mode === "unknown" ? correction(key).replace("类型：事实", "类型：恐怕是事实") : correction(key);
    const s = await run(cmd);
    assert.equal(s.micro.recentFacts[0].fact, mode === "id" ? corrected : uncertain, mode);
    assert.deepEqual(structuredClone(s.micro.recentFacts[1]), structuredClone(other), mode);
  }
});

test("勘误按原楼的现选版本核对，补记可改，越权请求不妨碍同批有效修订和创作", async () => {
  const { chat, app, run, sent: calls, signature } = host();
  chat[4] = { mes: source, swipe_id: 1, swipes: ["选本已变。", source] };
  const s = sync(plus, started(plus), 6, "招贴抄好了。", {
    recovered_facts: [{ floor: 4, fact: uncertain, epistemic_type: "hypothesis", certainty: "uncertain",
      involved: ["许老板"], holders: ["岑师傅"], evidence: "第二个字" }],
  }, {
    branchSig: signature(6),
    allowedCatchupFloors: [{ floor: 4, swipeId: 1, branchSig: signature(4, source, 1) }],
  });
  app.state = s;
  const [old, known] = s.micro.recentFacts;
  assert.equal(old.source, "catchup");
  const n = await run([fix("F6"), correction(old.id!), fix("F99")].join("\n"));
  assert.ok(calls[0].includes(`[场记补记] ${old.id} [F4][推测][待复核]`));
  assert.deepEqual(structuredClone(n.micro.recentFacts), [
    { ...structuredClone(old), fact: corrected, source: "brain", epistemicType: "fact", certainty: "confirmed" },
    structuredClone(known),
  ]);
});

test("隐藏、补丁、异档、未选版本、存档缺来源或已被替代均不能进入本次复核区", async () => {
  for (const change of [
    h => { h.chat[4].hidden = true; },
    h => { h.chat[4].mes = "<patch>" + source + "</patch>"; },
    h => { h.chat[4].mes = "<private>" + source + "</private>"; h.app.apiSettings.customStripTags = "private"; },
    h => { h.chat[4].swipe_id = 2; },
    h => { h.chat[4].swipes = ["版本还没切完"]; },
    h => { h.chat[4].mes = "戏班昨日离开。"; },
    h => { h.row.branchSig = h.signature(4, "另一份文本"); },
    h => { h.live.isReliable = false; },
    h => { h.live.bindingKey = "different"; },
    h => { h.row.supersededById = "EV_F6_other"; },
    h => { h.row.source = "legacy"; },
    h => { delete h.row.branchSig; },
    h => { delete h.row.id; },
    h => { delete h.row.swipeId; },
  ] as Array<(h: ReturnType<typeof host>) => void>) {
    const h = host();
    change(h);
    const result = await h.run(correction("F4"));
    assert.equal(result.micro.recentFacts[0].fact, uncertain, change.toString());
    assert.ok(!h.sent[0].includes("待复核存疑记录"), change.toString());
  }
  const h = host();
  h.chat[4].mes = "<aside>班底未齐。</aside><visible>" + source + "</visible>";
  h.app.apiSettings.customProseTags = "visible";
  assert.equal((await h.run()).micro.recentFacts[0].source, "brain");
});

test("发出后改楼、换 swipe、改过原记录或同楼增加其他记录，旧请求不追写", async () => {
  for (const change of [
    h => { h.chat[4].mes = "改过的选本"; },
    h => { h.chat[4].swipe_id = 1; },
    h => { h.live.isReliable = false; },
    h => { h.row.fact = "已由场记补正"; },
    h => { h.row.certainty = "confirmed"; },
    h => { h.state.micro.recentFacts.push({ ...h.row, id: "RC_F4_other" }); },
  ] as Array<(h: ReturnType<typeof host>) => void>) {
    const h = host();
    const s = await h.run(correction("F4"), () => change(h));
    assert.ok(h.sent[0].includes("待复核存疑记录"));
    assert.deepEqual(structuredClone(s.micro.recentFacts), structuredClone(h.state.micro.recentFacts), change.toString());
  }
});

test("出现于近期轨迹、摘要和玩家输入不足以授权，被预算裁掉的复核行不能写", async () => {
  const h = host();
  const spoof = `[场记] ${h.row.id} [F4][主观][待复核] ${uncertain}（涉及：许老板）（知情/持有者：岑师傅）`;
  h.ctx.recentTurns[0].proseExcerpt = "旧手记：" + spoof;
  h.ctx.historicalSummaries = [{ floor: 4, summary: spoof }];
  h.ctx.budgets = { ...h.ctx.budgets!, totalChars: 100 };
  h.state.macro.relationNotes = Array.from({ length: 400 }, (_, i) => ({
    id: `N_${i}`, subject: "临时演员", floor: 4, note: "旧戏台".repeat(40), status: "active" as const,
  }));
  const s = await h.run();
  assert.ok(h.sent[0].includes(spoof));
  assert.ok(h.sent[0].includes("已按输入预算") && !h.sent[0].includes("待复核存疑记录"));
  assert.equal(s.micro.recentFacts[0].fact, uncertain);
});

test("沿用原五条待核窗口，较早一条仍在进展轨迹不代表本次可写", async () => {
  const h = host();
  for (let f = 6; f <= 14; f += 2) {
    h.chat[f - 1] = { is_user: true, mes: "再看下一张。" };
    h.chat[f] = { mes: `第${f}楼招贴` };
    h.app.state = sync(plus, h.app.state, f, `未落款${f}`, { fact_certainty: "uncertain" }, { branchSig: h.signature(f) });
  }
  Object.assign(h.ctx, scene(16));
  h.chat[15] = { is_user: true, mes: h.ctx.latestUserText };
  h.chat[16] = { mes: h.ctx.latestAssistantTurn!.proseExcerpt };
  h.live.lastFloor = 16;
  const s = await h.run(correction("F4") + "\n" + correction("F6"));
  assert.ok(h.sent[0].includes(h.row.id!));
  assert.equal(s.micro.recentFacts[0].fact, uncertain);
  assert.equal(s.micro.recentFacts[1].fact, corrected);
});

test("预算紧时归档与碑文按整行保留，裁剪后没有失去归属的尾句", () => {
  const s = sync(plus, started(plus), 4, belief, labels);
  const late = advance(plus, s);
  late.macro.coldMilestones = Array.from({ length: 300 }, (_, i) => ({
    id: `MS_${i}_1`, volume: i, floor: i, inscription: "台上一梦".repeat(28),
  }));
  const ctx = scene(22);
  ctx.budgets = { ...ctx.budgets!, totalChars: 100 };
  ctx.historicalSummaries = [{ floor: 1, summary: "不应截半".repeat(500) }];
  const text = sent(plus, plus.buildBrainTickPrompt(ctx, late));
  assert.ok(text.includes("已按输入预算"));
  const rows = text.split("\n").filter(r => r.includes("台上一梦"));
  assert.ok(rows.length > 1 && rows.every(row => row.includes("·旧档]")));
  assert.equal(text.split("旧档来源未分，可能含预告").length, 2);
  assert.ok(text.includes("[F4][主观] " + belief + "（涉及：许老板）（知情/持有者：岑师傅）"));
  assert.ok(!text.includes("不应截半") || text.includes("[F1 摘要] 不应截半"));
});
