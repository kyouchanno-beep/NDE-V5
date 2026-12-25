import assert from "node:assert/strict";
import { after, test } from "node:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import vm from "node:vm";
import type { NdeV5State } from "../../nde-v5/types";
import { context, merge } from "../agency-playtest/test-support";
import { probeBrowserScript } from "../agency-playtest/build-agency-playtest.mjs";
import { replaceExactOnce } from "../composition-playtest/transforms.mjs";
import { buildSixteen, deriveSixteen } from "./build.mjs";

const out = mkdtempSync(join(tmpdir(), "nde-sixteen-"));
after(() => rmSync(out, { recursive: true, force: true }));
const files = await buildSixteen(out);
function load(file: string) {
  const pack = JSON.parse(readFileSync(file, "utf8"));
  const source = replaceExactOnce(pack.content, "\n})();\n",
    "\nreturn {Engine:_NdeV5Orchestrator,saveFloorCheckpoint,rollbackToFloor};\n})();\n", "test");
  const api = vm.runInNewContext(source, { console, setTimeout, clearTimeout, AbortController, URL, Response, Headers },
    { timeout: 5000 });
  return { pack, rt: probeBrowserScript(pack.content), api };
}
const both = [load(files.sixteen), load(files.sixteenAtlas)];
type Runtime = ReturnType<typeof probeBrowserScript>;

// Fictional fixtures. The first proposal can be independently settled by the
// current scene. A different playable idea and durable constraints must survive.
const bio = "镇上最后一次组织业余乐队。";
const old = "团长还没听过代班鼓手演奏。";
const fresh = "团长和鼓手约好用家乡话对拍。";
const backstage = "老板正想挖人。";
const first = "鼓手自己带了面小鼓来试音。";
const other = "指挥把旧曲交给观众领唱，乐队跟着即兴伴奏。";
const rule = "落幕以后场地交给剧团。";
const boundary = "参演者凭票根进后台。";
const outline = (guard: string, idea = first) => [
  "===【导演便签】===", "卷名：夏夜合奏", "潮汐：涨潮发酵", "当前主调：排练",
  "===【后台底牌与后手】===", "①【题材底色与红线】：演奏。", "②【远景主轴与长期关系】：同行。",
  "③【当前中观一幕与选定局面】：排练旧曲。", "④【各方力场、热账与演化条件】：" + backstage,
  "⑤【休眠闲笔仓】：无。",
  "- [硬底账] HL_X｜剧院｜关联方：场务、团长｜诉求：维持秩序｜底线：交班｜筹码：钥匙｜台前边界：" + boundary + "｜台前状态：在场",
  "- [权限与分寸] 鼓手：允许自行编曲。",
  "===【当期台前风向与引子】===", "场域气压：灯光明亮。", "关系与分寸：" + guard, "世界重力：" + rule,
  "1. " + idea + "｜适用时机：排练期间｜角色当下态度：鼓手喜欢即兴。",
  "2. " + other + "｜适用时机：观众入场｜角色当下态度：指挥熟悉民歌。",
  "- [微痕] 焦点：合唱｜意象：台边摆了对旧木鱼。｜载体：舞台",
].join("\n");
const start = (rt: Runtime) => merge(rt, rt.createDefaultState("fixture::test"), outline("指挥是团长的学长。", "领队分谱。"), 0);
const stage = (rt: Runtime, s: NdeV5State) => rt.compileAdvisoryCompass(s, { d0MaxPlotSparks: 2 });
const a = context("我把自己的谱给他。", "领队接过曲谱。", bio, 2);
const b = context("还有人缺谱吗？", "团长已经听完鼓手的试奏。", bio, 4);
b.recentTurns.unshift(...a.recentTurns);
const c = context("我去观众席。", "邻座在哼歌。", bio, 6);
c.recentTurns.unshift(...b.recentTurns);
function settle(rt: Runtime, s: NdeV5State, t: typeof a, fields = {}, opts = {}) {
  const offeredPremises = new Map();
  const turn = { ...t, replyInputFloors: [t.lastFloor - 1] };
  const req = rt.buildSyncPrompt(turn, s, { offeredPremises });
  const parsed = rt.validateAndSanitizeSyncResult({
    fact_line: t.latestAssistantTurn!.proseExcerpt, intensity: "calm", scene_shifted: false,
    next_stage_mode: "live_scene", player_stance: "observing", d0_pick_ids: [], consumed_spark_ids: [], ...fields,
  }, { knownSparkIds: s.macro.sparks.map(sp => sp.id) });
  assert.ok(parsed.ok, parsed.reason);
  return rt.applySyncResult(s, parsed.value, t.lastFloor, 0, 5, {
    replyInputFloors: turn.replyInputFloors, hasReplyInputText: true, offeredPremises,
    reviewedChoice: req.reviewedChoice, ...opts,
  }).state as NdeV5State;
}

test("两包独立、默认关闭，旧包标识和替换位置漂移会中止构建", () => {
  for (const { rt, pack } of both) {
    assert.ok(rt.spec.id.startsWith("v5-agency-16"));
    assert.equal(rt.spec.scriptId, pack.id);
    assert.equal(pack.enabled, false);
    assert.ok(!pack.content.includes(first));
    assert.throws(() => deriveSixteen(pack), /十五稿/);
  }
  const prior = JSON.parse(readFileSync(files.fifteen, "utf8"));
  prior.content = prior.content.replace("新档不必等几十轮才出彩", "漂移");
  assert.throws(() => deriveSixteen(prior), /锚点/);
});

test("开卷和重编都改到成品请求和首选模板，场记沿用原字段，正文收不到草稿问题", () => {
  for (const { rt } of both) {
    const s = start(rt);
    for (const p of [rt.buildBrainInitPrompt(a, rt.createDefaultState("fixture::test")), rt.buildBrainTickPrompt(a, s)]) {
      for (const useArmor of [false, true]) {
        const body = rt.buildProviderRequestBody({ profile: { provider: "openai", model: "offline" }, ...p, expectJson: false, useArmor });
        const text = JSON.stringify(body);
        assert.equal(!!body.tools, useArmor);
        for (const key of ["需要提前想", "试着略过", "即使只递这一条", "谁已经做了什么", "首选引子（人物能先办的事", "把只能赶上下一句"])
          assert.ok(text.includes(key), key);
        assert.ok(!text.includes("首选交出当下值得亲历的部分"));
      }
    }
    const sync = rt.buildSyncPrompt(a, s);
    assert.ok(sync.systemPrompt.includes("谁在执行时自己加了什么") && sync.systemPrompt.includes("只填卡上原 ID"));
    for (const text of [sync.systemPrompt, sync.userPrompt, stage(rt, s).d0Text])
      assert.ok(!text.includes("需要提前想") && !text.includes(backstage));
  }
});

test("只在成对的本人输入原位标记，缺原文、指令变化、关闭续演都不误标", () => {
  for (const { rt } of both) {
    const one = settle(rt, start(rt), a, { player_stance: "starting" });
    const s = settle(rt, one, b, { player_stance: "F1" });
    const mark = "【玩家输入·场记建议对照】";
    const live = "【现场正在续演】";
    const text = (ctx: typeof b, state = s) => rt.buildBrainTickPrompt(ctx, state).userPrompt;
    const msg = text(b);
    assert.ok(msg.includes("F1 → F3") && msg.includes("【这次选择以后】"));
    assert.equal(msg.split(mark).length, 3);
    for (const t of [a, b]) {
      assert.ok(msg.includes(mark + "\n" + t.latestUserText));
      assert.equal(msg.split(t.latestUserText).length, 2);
    }
    assert.ok(msg.includes(live));
    assert.ok(!text(b, one).includes(mark) && !text(b, one).includes(live));
    const damaged = structuredClone(b);
    damaged.recentTurns[0].wasTruncated = true;
    assert.ok(!text(damaged).includes(mark));
    assert.ok(!text({ ...b, recentTurns: [...b.recentTurns, b.recentTurns[0]] }).includes(mark));
    const changed = structuredClone(s);
    changed.directives = [{ text: "我改主意了。", enabled: true } as typeof changed.directives[number]];
    assert.ok(!text(b, changed).includes(mark) && !text(b, changed).includes(live));
    const next = merge(rt, s, outline(fresh), 4);
    assert.ok(!text(b, next).includes(live));
    assert.ok(!stage(rt, s).d0Text.includes(live));
  }
});

test("先发正文、后到新稿、再核销。旧关系退出，场记与下次重编不会把它当现况", async () => {
  for (const { rt, api } of both) {
    const u = (mes: string) => ({ is_user: true, mes });
    const reply = (mes: string) => ({ is_user: false, mes });
    const chat = [reply(bio), u(a.latestUserText), reply(a.latestAssistantTurn!.proseExcerpt), u(b.latestUserText)];
    const host = { chatId: "band", name1: "苏乐", name2: "旁白", chat, chatMetadata: {}, extensionSettings: {} };
    let id = "", calls = 0;
    const e = new api.Engine({ topWindow: {}, getSTContext: () => host,
      fetchImpl: async (_: string, opt: RequestInit) => {
        assert.equal(JSON.parse(String(opt.body)).model, "offline");
        calls++;
        const content = JSON.stringify({
          fact_line: b.latestAssistantTurn!.proseExcerpt, player_stance: "observing",
          intensity: "calm", next_stage_mode: "live_scene", scene_shifted: false,
          consumed_spark_ids: [id], d0_pick_ids: [],
        });
        return Response.json({ choices: [{ finish_reason: "stop", message: { content } }] });
      },
    });
    e.loadStateFromChat();
    e.runBrain = async () => false;
    Object.assign(e.apiSettings.sync, { model: "offline", baseUrl: "https://example.invalid", apiKey: "offline",
      provider: "openai", antiRefusalMode: "off", proxyMode: "direct" });
    e.state = { ...settle(rt, start(rt), a), enabled: true, chatBindingKey: e.state.chatBindingKey };
    e.syncBridgeToTavern(false, { fromGenerationStarted: true, targetFloor: 4, generationId: "req" });
    assert.equal(e.state.d0AuditTrail[0].brainFloorAtSend, 0);
    e.state = merge(rt, e.state, outline(old), 2);
    e.state = api.saveFloorCheckpoint(e.state, 2);
    id = e.state.macro.sparks.find((x: { onstage_spark: string }) => x.onstage_spark === first).id;
    assert.ok(!e.state.d0AuditTrail[0].injectedIds.includes(id));
    assert.ok(stage(rt, e.state).d0Text.includes(old));
    chat.push(reply(b.latestAssistantTurn!.proseExcerpt));
    assert.ok(await e.runMicroSync(true), e.statusBanner);
    assert.equal(calls, 1);
    assert.equal(e.state.macro.arcWave.nonSpoilerGuard, "");
    const d0 = stage(rt, e.state).d0Text;
    assert.ok(!d0.includes(old) && !d0.includes(first) && !d0.includes(backstage));
    assert.ok(d0.includes(rule) && d0.includes(boundary));
    const tick = rt.buildBrainTickPrompt(b, e.state).userPrompt;
    assert.ok(tick.includes("编排晚于该轮提示") && tick.includes(backstage));
    assert.ok(!tick.includes(old) && !rt.buildSyncPrompt(c, e.state).userPrompt.includes(old));
    assert.ok(JSON.stringify(e.state.macro.relationNotes).includes("允许自行编曲"));
    const residual = e.state.macro.sparks.find((x: { onstage_spark: string }) => x.onstage_spark === other);
    assert.equal(residual.status, "available");
    const pick = settle(rt, e.state, c, { next_stage_mode: "play_picks", d0_pick_ids: [residual.id] });
    assert.ok(stage(rt, pick).d0Text.includes(other));
    assert.ok(stage(rt, merge(rt, e.state, outline(fresh), 4)).d0Text.includes(fresh));
    const back = api.rollbackToFloor(e.state, 2).state;
    assert.ok(stage(rt, back).d0Text.includes(old));
    assert.ok(!rt.buildBrainTickPrompt(a, back).userPrompt.includes("编排晚于该轮提示"));
  }
});

test("只在有同次发送凭据且新稿普通卡未递已核销时撤关系，不根据话题或过了几楼猜", () => {
  for (const { rt } of both) {
    const s: NdeV5State = merge(rt, settle(rt, start(rt), a), outline(old), 2);
    const card = s.macro.sparks.find(sp => sp.onstage_spark === first)!;
    const trace = s.macro.sparks.find(sp => sp.sourceType === "trace")!;
    const ack = { consumed_spark_ids: [card.id] };
    function run(entry = {}, fields = ack, state = s, replyAuditId = "gen") {
      const copy = structuredClone(state);
      copy.d0AuditTrail = [{ generationId: "gen", floor: 4, genType: "normal",
        brainFloorAtSend: 0, injectedIds: [], ...entry } as unknown as NonNullable<NdeV5State["d0AuditTrail"]>[number]];
      return settle(rt, copy, b, fields, { replyAuditId });
    }
    assert.equal(run().macro.arcWave.nonSpoilerGuard, "");
    for (const entry of [
      { brainFloorAtSend: undefined }, { brainFloorAtSend: 2 }, { brainFloorAtSend: 6 },
      { injectedIds: [card.id] }, { genType: "continue" }, { floor: 1 }, { syncOutcome: { ok: true } },
    ]) assert.equal(run(entry).macro.arcWave.nonSpoilerGuard, old);
    assert.equal(run({}, ack, s, "other").macro.arcWave.nonSpoilerGuard, old);
    assert.equal(run({}, ack, rt.incrementShownSparks(s, [card.id], 4)).macro.arcWave.nonSpoilerGuard, old);
    assert.equal(run({}, { consumed_spark_ids: [] }).macro.arcWave.nonSpoilerGuard, old);
    assert.equal(run({}, { consumed_spark_ids: [trace.id] }).macro.arcWave.nonSpoilerGuard, old);
    const partial = { consumed_spark_ids: [], in_progress_spark_ids: [card.id] };
    assert.equal(run({}, partial).macro.arcWave.nonSpoilerGuard, old);
    const invalid = { consumed_spark_ids: [card.id, "+" + card.id] };
    assert.equal(run({}, invalid).macro.arcWave.nonSpoilerGuard, old);
    // Prior settlement resolves overlapping raw IDs as consumed.
    const conflict = { ...ack, in_progress_spark_ids: [card.id] };
    assert.equal(run({}, conflict).macro.arcWave.nonSpoilerGuard, "");
    const plain = settle(rt, s, b, ack);
    assert.ok(stage(rt, plain).d0Text.includes(old));
    const txt = rt.buildBrainTickPrompt(b, plain).userPrompt;
    assert.ok(txt.includes("未见投递记录") && !txt.includes("编排晚于该轮提示"));
    assert.equal(s.macro.arcWave.nonSpoilerGuard, old);
  }
});
