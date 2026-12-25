import assert from "node:assert/strict";
import { after, test } from "node:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import vm from "node:vm";
import { context, merge } from "../agency-playtest/test-support";
import { probeBrowserScript } from "../agency-playtest/build-agency-playtest.mjs";
import { replaceExactOnce } from "../composition-playtest/transforms.mjs";
import { buildNineteen, deriveNineteen } from "./build.mjs";

const dir = mkdtempSync(join(tmpdir(), "nde-nineteen-"));
after(() => rmSync(dir, { force: true, recursive: true }));
const files = await buildNineteen(dir);
function load(path: string) {
  const pkg = JSON.parse(readFileSync(path, "utf8"));
  const js = replaceExactOnce(pkg.content, "\n})();\n",
    "\nreturn {Engine:_NdeV5Orchestrator,buildWritersRoomPrompt,saveFloorCheckpoint,rollbackToFloor,beginHistoryReview,computeBranchSig,normalizeProseForTimelineGuard};\n})();\n", "nineteen:probe");
  return { pkg, rt: probeBrowserScript(pkg.content), api: vm.runInNewContext(js,
    { console, setTimeout, clearTimeout, AbortController, URL, Response, Headers }, { timeout: 5000 }) };
}
const old = load(files.eighteen);
const builds = [load(files.nineteen), load(files.nineteenAtlas)];
type Version = typeof old;
const previous = "老黄来收棋摊的租钱。";
const missed = "同业已经凑好钱，在公所等摊主来交租。";
const later = "摊主摆回昨天那盘和棋。昨天跟我守城的孩子今天坐在了对面，冲我摊开手要那枚车。";
const unseen = "摊主早认出了孩子的生父。";
const story = (text: string) => [
  "===【导演便签】===", "卷名：渡口", "潮汐：涨潮发酵", "当前主调：街坊",
  "===【后台底牌与后手】===", "①【题材底色与红线】：小城。", "②【远景主轴与长期关系】：棋友。",
  "③【当前中观一幕与选定局面】：摊主靠残局谋生。", "④【各方力场、热账与演化条件】：" + unseen,
  "⑤【休眠闲笔仓】：无。", "===【当期台前风向与引子】===",
  "场域气压：船还没到。", "关系与分寸：相识。", "世界重力：日落停渡。",
  "1. " + text + "｜适用时机：" + (text === later ? "再到摊上" : "交租前"),
].join("\n");
const start = (v: Version) => merge(v.rt, v.rt.createDefaultState("fixture::test"), story(previous), 0);
const sync = (data: object = {}) => ({
  fact_epistemic: "fact", fact_certainty: "confirmed", fact_line: "摊主仍在等船。",
  fact_involved: ["摊主"], fact_holders: ["摊主"], player_stance: "observing",
  intensity: "calm", scene_shifted: false, next_stage_mode: "live_scene", d0_pick_ids: [], ...data,
});

test("独立普通包和绘卷包只换本稿身份。无新增结算字段，创作与落盘同在实际普通请求和工具壳里", () => {
  const t = context("我去看看。", "渡口开门。");
  const keys = (v: Version) => Object.keys(JSON.parse(v.rt.buildSyncPrompt(t, start(v))
    .systemPrompt.split("仅输出严格合法 JSON（不要多余解释）：").at(-1)));
  for (const v of builds) {
    const { pkg, rt } = v;
    assert.equal(pkg.enabled, false);
    assert.equal(pkg.id, rt.spec.scriptId);
    assert.ok(rt.spec.id.startsWith("v5-agency-19"));
    assert.throws(() => deriveNineteen(pkg), /十八稿/);
    assert.throws(() => deriveNineteen({ ...old.pkg, content: old.pkg.content.replace("function plotSupply", "function obsolete") }));
    assert.deepEqual(keys(v), keys(old));
    const s = rt.buildSyncPrompt(t, start(v));
    assert.ok(s.systemPrompt.includes("意思相近也不能补签"));
    assert.ok(s.userPrompt.includes("谁真能知道整条经过"));
    for (const p of [rt.buildBrainInitPrompt(t, rt.createDefaultState("")), rt.buildBrainTickPrompt(t, start(v))])
      for (const useArmor of [false, true]) {
        const body = rt.buildProviderRequestBody({ profile: { provider: "openai", model: "offline" }, ...p, expectJson: false, useArmor });
        const text = JSON.stringify(body);
        assert.equal(!!body.tools, useArmor);
        assert.ok(text.includes("他亲历、听说或信错了什么") && text.includes("时机未到的另候场"));
        assert.ok(text.includes("谁因此腾出手去办别的事") && text.includes("各忙各的更有意思就分开"));
        assert.ok(!text.includes(later));
      }
  }
});

const me = "我答应替你问问。";
const said = "学徒跟我说东家许了假，心里却在担心会扣钱。我又替她付了定金。";
const both = "我本人答应付定金。学徒和我均知东家会扣钱。";
const certain = "坐实东家已经准假。";
const input = context(me, said);
function report(v: Version, fields: object = {}) {
  const data = sync({ fact_line: both, fact_involved: ["我", "学徒"], fact_holders: ["我", "学徒"],
    improv_seed: certain, ...fields });
  const check = v.rt.validateAndSanitizeSyncResult(data);
  assert.ok(check.ok);
  const branchSig = v.api.computeBranchSig({ chatBindingKey: input.chatBindingKey, floor: 6,
    swipeId: 0, proseAnchor: v.api.normalizeProseForTimelineGuard(said) });
  return v.rt.applySyncResult(start(v), check.value, 6, 0, 5, { branchSig, replyInputFloors: [5] }).state;
}

test("即使姓名和确证格式都对，不能再借流水、苗头与同文简报把代演署给本人，把口供写成实证", () => {
  const oldState = report(old, { brief_for_brain: certain });
  const before = old.rt.buildBrainTickPrompt(input, oldState).userPrompt;
  assert.ok(before.includes(both) && before.includes(certain));
  for (const v of builds) for (const s of [oldState, report(v, { brief_for_brain: certain }), report(v, { brief_for_brain: both })]) {
    const keep = JSON.stringify(s);
    const tick = v.rt.buildBrainTickPrompt(input, s).userPrompt;
    const room = v.api.buildWritersRoomPrompt(input, s, "我当时答应了什么？").userPrompt;
    for (const p of [tick, room]) {
      assert.ok(p.includes(me) && p.includes(said));
      assert.ok(!p.includes(both) && !p.includes(certain) && !p.includes("知情/持有者：我、学徒"));
    }
    const t = context("回家。", "学徒还在等消息。", "渡口", 8);
    const next = v.rt.buildSyncPrompt({ ...t, recentTurns: [...input.recentTurns, ...t.recentTurns] }, s);
    assert.ok(next.userPrompt.includes(said) && !next.userPrompt.includes(both));
    assert.equal(JSON.stringify(s), keep);
  }
});

test("原句、主观误信和旧事仍有来路。缺少完整原文不造指针，同楼重核可撤回联想", () => {
  for (const v of builds) {
    const quote = "学徒跟我说东家许了假";
    const bel = "学徒相信东家会扣钱。";
    const f = report(v, { fact_line: bel, fact_epistemic: "belief", fact_holders: ["学徒"], improv_seed: quote });
    const text = v.rt.buildBrainTickPrompt(input, f).userPrompt;
    assert.ok(text.includes("[主观]") && text.includes(bel) && text.includes("知情/持有者：学徒"));
    assert.ok(text.includes("正文摘引") && text.includes(quote));
    const partial = { ...input, recentTurns: input.recentTurns.map(t => ({ ...t, wasTruncated: true })) };
    const s = report(v, { fact_line: "渡船已开。", brief_for_brain: "船东另有安排。" });
    for (const ctx of [partial, context("等一等。", "风停了。", "渡口", 60)]) {
      const p = v.rt.buildBrainTickPrompt(ctx, s).userPrompt;
      assert.ok(p.includes("渡船已开。") && p.includes("需核消息来路"));
      assert.ok(!p.includes(certain));
    }
    const changed = context("走了。", "学徒没来。");
    changed.recentTurns[1].swipeId = 1;
    const other = v.rt.buildBrainTickPrompt(changed, s).userPrompt;
    assert.ok(!other.includes("渡船已开。") && !other.includes(certain));
    const again = v.rt.applySyncResult(s, sync(), 6).state;
    assert.equal(again.micro.improvSeeds.length, 0);
    assert.equal(again.micro.partnerFieldNote, "");
    assert.equal(s.micro.improvSeeds.length, 1);
  }
});

test("只看正文的待核项仍需分支、原文和实发位置齐全才能勘误。确证不因此可改", () => {
  for (const v of builds) for (const pending of [true, false]) {
    const s = report(v, { fact_certainty: pending ? "uncertain" : "confirmed" });
    const f = s.micro.recentFacts.at(-1);
    const session = {
      resolveLiveChatIdentity: () => ({ isReliable: true, bindingKey: input.chatBindingKey, chatId: input.chatId }),
      apiSettings: v.rt.createDefaultApiSettings(), host: { getSTContext: () => ({ chat: { 6: { mes: said } } }) },
    };
    const historyReview = v.api.beginHistoryReview(input, s, session);
    const p = v.rt.buildBrainTickPrompt(input, s, "", { historyReview }).userPrompt;
    const read = (wire: string) => historyReview.seal(wire)?.(s, 6, { id: f.id });
    assert.equal(read(p), pending ? f : undefined);
    assert.equal(read(p.replaceAll(said, "")), undefined);
    assert.ok(!p.includes(certain) && !p.includes(both));
  }
});

function gate() {
  let open!: () => void;
  const wait = new Promise<void>(resolve => { open = resolve; });
  return { wait, open };
}

// A draft in flight when the next Sync starts. Only the two HTTP servers
// are simulated. Let the real orchestrator settle, hold, release or merge.
function play(v: Version) {
  const chat = [{ mes: "渡口。", is_user: false }];
  const host = { chatId: "fixture", name1: "苏乐", name2: "旁白", chatMetadata: {}, extensionSettings: {}, chat };
  const calls: string[] = [];
  const requests: { sent: ReturnType<typeof gate>; reply: ReturnType<typeof gate>; done: Promise<boolean> }[] = [];
  let reply: () => Promise<Response>;
  const injections: string[] = [];
  const e = new v.api.Engine({ topWindow: {}, getSTContext: () => host,
    injectPrompts: (items: { content: string }[]) => injections.push(items.map(r => r.content).join("")),
    fetchImpl: async (_: string, init: RequestInit) => {
      const data = JSON.parse(String(init.body));
      if (data.model === "gemini-helium") return reply();
      assert.equal(data.model, "brain");
      const i = calls.length;
      const req = requests[i];
      calls.push(JSON.stringify(data.messages));
      req.sent.open();
      await req.reply.wait;
      const next = i === 0 ? missed : i === 1 ? later : "船家开了舱门。";
      const fn = { name: "nde_deliver_result", arguments: JSON.stringify({ result: story(next) }) };
      return Response.json({ choices: [{ finish_reason: "tool_calls", message: { tool_calls: [{ function: fn }] } }] });
    } });
  e.loadStateFromChat();
  const profile = { provider: "openai", baseUrl: "https://example.invalid", proxyMode: "direct", apiKey: "offline" };
  Object.assign(e.apiSettings, { brainTriggerMode: "auto", maxCallsPerMinute: 100,
    sync: { ...profile, model: "gemini-helium", antiRefusalMode: "off" },
    brain: { ...profile, model: "brain", antiRefusalMode: "tool_armor" } });
  e.state = { ...start(v), enabled: true, chatBindingKey: e.state.chatBindingKey };
  const run = e.runBrain.bind(e);
  e.runBrain = (...args: unknown[]) => {
    const req = { sent: gate(), reply: gate(), done: Promise.resolve(false) };
    requests.push(req);
    req.done = run(...args);
    return req.done;
  };
  async function complete(i: number, expected: boolean) {
    const req = requests[i];
    req.reply.open();
    assert.equal(await req.done, expected, e.statusBanner);
  }
  async function turn(user: string, prose: string, fields: object, during?: number) {
    chat.push({ mes: user, is_user: true }, { mes: prose, is_user: false });
    const i = requests.length;
    reply = async () => {
      if (during !== undefined) await complete(during, false);
      const content = JSON.stringify(sync({ fact_line: prose, ...fields }));
      return Response.json({ choices: [{ finish_reason: "stop", message: { content } }] });
    };
    assert.equal(await e.runMicroSync(false), true, e.statusBanner);
    const req = requests[i];
    if (req) {
      await Promise.race([req.sent.wait, req.done]);
      assert.equal(calls.length, i + 1, e.statusBanner);
    }
  }
  async function first(newLead = true) {
    const id = e.state.macro.sparks[0].id;
    await turn("租钱归我管。", "摊主接过了租钱。", { consumed_spark_ids: [id], player_stance: "starting" });
    assert.equal(calls.length, 1);
    await turn("数清楚。", "摊主还在数。", { player_stance: "F1" }, 0);
    const stale = e.lateIdeas.sparks[0].id;
    await turn(newLead ? "我来替孩子守城。" : "不用找钱了。", newLead ? "孩子给我留了个位置。" : "摊主去拿收据。",
      { scene_shifted: newLead, expired_spark_ids: [stale], player_stance: newLead ? "starting" : "F3" });
    assert.ok(e.state.micro.lateReview);
    assert.equal(calls.length, 1);
    assert.ok(!e.state.macro.sparks.some((s: { id: string }) => s.id === stale));
  }
  const follow = (vote = "F5") => turn("我把车交给他走。", "他没急着吃子。", { player_stance: vote });
  function stage() {
    e.syncBridgeToTavern(false, { latestUserInput: "我过来看看。" });
    return injections.at(-1)!;
  }
  return { e, calls, first, follow, complete, turn, stage };
}

test("旧稿看不到的新投入重新交给编剧。及时合入也不抢续演，等下一次核对再出场，仍可改道", async () => {
  for (const v of [old, ...builds]) for (const leave of [false, true]) {
    const h = play(v);
    await h.first();
    await h.follow();
    assert.equal(h.e.state.macro.funnel.mode, "converged");
    assert.equal(h.calls.length, v === old ? 1 : 2);
    if (v === old) continue;
    const request = h.calls[1];
    for (const bit of ["我来替孩子守城。", "我把车交给他走。", "F5 → F7", "现场正在续演", "时机候场"])
      assert.ok(request.includes(bit), bit);
    assert.ok(!h.stage().includes(later));
    await h.complete(1, true);
    assert.equal(h.e.state.macro.lastBrainFloor, 8);
    assert.equal(h.e.state.micro.nextD0ReasonCode, "live_scene_continue");
    assert.ok(!h.stage().includes(later) && !h.stage().includes(unseen));
    const card = h.e.state.macro.sparks.find((s: { onstage_spark: string }) => s.onstage_spark === later);
    assert.ok(card);
    await h.turn(leave ? "我坐船走。" : "隔天我去摊上。", leave ? "船开了。" : "摊主刚卸下棋盘。",
      leave ? { scene_shifted: true, expired_spark_ids: [card.id], player_stance: "withdrawing" }
        : { next_stage_mode: "play_picks", d0_pick_ids: [card.id] });
    const delivery = h.stage();
    assert.equal(delivery.includes(later), !leave);
    assert.ok(!delivery.includes(missed) && !delivery.includes(unseen));
    if (h.calls[2]) {
      await h.complete(2, true);
      assert.ok(!h.stage().includes(later));
    }
  }
});

test("同一方向的接续、只接一句、拒绝、无起稿楼号的旧档、手动或暂停，均不因旧稿核过而再叫", async () => {
  for (const v of builds) for (const mode of ["same", "observing", "withdrawing", "starting", "legacy", "manual", "paused"]) {
    const h = play(v);
    await h.first(mode !== "same");
    if (mode === "manual" || mode === "paused") h.e.apiSettings.brainTriggerMode = mode;
    if (mode === "legacy") delete h.e.state.micro.lateReview.baseFloor;
    if (mode === "same") await h.turn("收据给我。", "摊主签了字。", { player_stance: "F5" });
    else await h.follow(["observing", "withdrawing", "starting"].includes(mode) ? mode : "F5");
    assert.equal(h.calls.length, 1, mode);
  }
});

test("核对记录可回退。再次迟到只让场记核对，不能用新稿覆盖新近实演或循环重叫", async () => {
  for (const v of builds) {
    const h = play(v);
    await h.first();
    await h.follow();
    const s = v.api.rollbackToFloor(h.e.state, 6).state;
    assert.equal(s.micro.lateReview.baseFloor, 2);
    assert.equal(v.rt.evaluateBrainWakeup(s, h.e.apiSettings, 6, false).shouldWake, false);
    assert.equal(v.rt.evaluateBrainWakeup(s, h.e.apiSettings, 6, true).shouldWake, true);
    await h.turn("我接着守。", "孩子还在等。", { player_stance: "F7" }, 1);
    assert.equal(h.e.state.macro.lastBrainFloor, 0);
    assert.ok(!h.stage().includes(later));
    await h.turn("他自己试吧。", "他换了个走法。", { player_stance: "F9" });
    assert.equal(h.e.state.micro.lateReview.baseFloor, 8);
    assert.equal(h.calls.length, 2);
    assert.ok(!h.stage().includes(later));
  }
});

test("同一地方也能换玩法。只有一次本人投入不催，静默时仍尊重留白", async () => {
  for (const v of builds) for (const quiet of [false, true]) {
    const h = play(v);
    await h.first(false);
    await h.turn("我帮孩子守城。", "摊主把棋盘移了过来。", { player_stance: "starting" });
    assert.equal(h.calls.length, 1);
    await h.turn("我带他试着走炮。", "两人都在想下一步。", {
      player_stance: "F7", next_stage_mode: quiet ? "climax_blank" : "live_scene",
    });
    if (quiet) {
      assert.equal(h.calls.length, 1);
      assert.ok(h.e.state.micro.lateReview);
    } else {
      assert.equal(h.calls.length, 2);
      assert.ok(h.calls[1].includes("F7 → F9"));
      await h.complete(1, true);
      assert.ok(!h.stage().includes(later));
    }
  }
});
