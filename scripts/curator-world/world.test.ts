import assert from "node:assert/strict";
import { after as cleanup, test } from "node:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import vm from "node:vm";
import { context } from "../agency-playtest/test-support";
import { buildWorld, deriveWorld } from "./build.mjs";
import { accept, collect, forBrain, readWorld, type Ripple } from "./world";
import { toggle, prepare, after, status, stamp, attach, cancel } from "./runtime";
import { network, publicIndex } from "./graph";
import { reconcileLoadedChatState, rollbackToFloor, saveFloorCheckpoint } from "../../nde-v5/state";

const dir = mkdtempSync(join(tmpdir(), "nde-w1-"));
cleanup(() => rmSync(dir, { recursive: true, force: true }));
const pair = await buildWorld(dir);
const read = (file: string) => JSON.parse(readFileSync(file, "utf8"));
const six = read(pair.six),
  pack = read(pair.world);
const rt = vm.runInNewContext(
  pack.content.replace(
    "\n})();\n",
    "\nreturn {Orch:_NdeV5Orchestrator,createDefaultState,createDefaultApiSettings,applySyncResult,callLlmApi,validateAndSanitizeSyncResult,compileAdvisoryCompass,checkCircuitBreaker,saveFloorCheckpoint,resolveHostFetch};\n})();\n",
  ),
  { console, URL, Headers, Response, setTimeout, clearTimeout, AbortController },
  { timeout: 3000 },
);
const fact = "裴家已归还话剧社钥匙，孟青负责重新排班。";
const move: Ripple = {
  kind: "move",
  actor: "孟青",
  basis: "F2-0",
  quote: "孟青负责重新排班",
  window: { source: "F2-0", quote: "已归还话剧社钥匙" },
  development: "闭馆前孟青给夜班工人另开了排练时段",
  effect: "保安改为次日早晨巡楼",
  access: "保安只见到新班表",
  condition: "场馆仍开放",
  authority: "npc",
};
const belief: Ripple = { ...move, kind: "belief", authority: "open", development: "孟青误以为裴家要搬离" };
const possible: Ripple = { ...belief, kind: "opening", development: "社员有机会共用排练场" };
const raw = { retire: [], changes: [move, belief, possible] };
const story = `===【导演便签】===
卷名：剧场
潮汐：蓄水铺垫
当前主调：学期结束。
===【后台底牌与后手】===
①【题材底色与红线】：校内。
②【远景主轴与长期关系】：各社团求存。
③【当前中观一幕与选定局面】：各自回家。
④【各方力场、热账与演化条件】：保安想早点下班。
⑤【休眠闲笔仓】：无。
===【当期台前风向与引子】===
场域气压：散场。
关系与分寸：社员仍能借教室。
世界重力：
- 暂无新切口`;
function fixture() {
  const ctx = context("我走了。", fact, "借用场地须先登记。", 2);
  const chat = [
    { mes: "学校开门。" },
    { mes: ctx.latestUserText, is_user: true },
    { mes: fact, swipe_id: 0 },
  ];
  const s = rt.createDefaultState(ctx.chatBindingKey);
  s.enabled = true;
  s.macro.initialized = true;
  const check = rt.validateAndSanitizeSyncResult(
    {
      fact_line: fact,
      fact_involved: ["裴家", "孟青"],
      fact_holders: ["孟青"],
      fact_epistemic: "fact",
      next_stage_mode: "live_scene",
      d0_pick_ids: [],
    },
    { knownSparkIds: [] },
  );
  assert.ok(check.ok);
  const state = saveFloorCheckpoint(
    rt.applySyncResult(saveFloorCheckpoint(s, 0), check.value, 2, 0, 4).state,
    2,
    0,
  );
  const apiSettings = rt.createDefaultApiSettings();
  apiSettings.maxCallsPerMinute = 20;
  apiSettings.brain = {
    ...apiSettings.brain,
    provider: "openai",
    proxyMode: "direct",
    antiRefusalMode: "off",
    apiKey: "not-a-key",
    baseUrl: "https://offline.invalid/v1",
    model: "offline",
  };
  const calls: string[] = [];
  const host = {
    getSTContext: () => ({ chat, name1: ctx.userName }),
    fetchImpl: async (_: unknown, init: RequestInit) => {
      const body = String(init.body);
      calls.push(body);
      const answer = body.includes("你负责世界推演") ? JSON.stringify(raw) : story;
      return new Response(
        JSON.stringify({ choices: [{ message: { content: answer }, finish_reason: "stop" }] }),
      );
    },
  };
  const o = new rt.Orch(host);
  Object.assign(o, {
    state,
    apiSettings,
    host,
    resolveLiveChatIdentity: () => ({
      isReliable: true,
      chatId: ctx.chatId,
      bindingKey: ctx.chatBindingKey,
      groupId: "",
    }),
    ensureActiveChatSynced() {},
    persistState() {},
    syncBridgeToTavern() {},
    emit() {},
    harvestCurrentContext: async () => ctx,
    probeLiveChatTimeline: () => ({
      lastFloor: ctx.lastFloor,
      latestAssistant: ctx.latestAssistantTurn,
    }),
  });
  return { o, ctx, chat, calls };
}
test("独立六稿保持原样，新包可回退，锚点漂移拒绝打包", () => {
  assert.ok(!six.content.includes("你负责世界推演"));
  assert.notEqual(six.id, pack.id);
  assert.equal(pack.enabled, false);
  assert.throws(() =>
    deriveWorld({ ...six, content: six.content.replace("return outcome.accepted;", "return true;") }),
  );
});
test("实际编排路径默认零附加请求，关掉推演不改变原有调用", async () => {
  const { o, calls } = fixture();
  assert.equal(await o.runBrain("brain_tick", false), true, o.statusBanner);
  assert.equal(calls.length, 1);
  assert.ok(!calls[0].includes("你负责世界推演"));
  assert.ok(!o.state.macro.curatorWorld);
});
test("候选不升格、错引和越权不提交，旧条件只在显式退场后退出", () => {
  const { o, ctx, chat } = fixture();
  const a = collect(ctx, o.state);
  const sig = stamp(chat, 2);
  for (const patch of [
    { basis: "missing" },
    { actor: ctx.userName },
    { actor: "不在场的玩家" },
    { quote: "冒认原话" },
    { authority: "open" },
    { kind: "fact" },
    { condition: "" },
    { basis: "lore", quote: "登记" },
  ]) {
    assert.equal(accept(a, { retire: [], changes: [{ ...move, ...patch }] }, sig), undefined);
  }
  assert.equal(accept(a, { ...raw, retire: ["missing"] }, sig), undefined);
  assert.equal(accept(a, { ...raw, changes: [move, move] }, sig), undefined);
  const w = accept(a, raw, sig)!;
  const next = collect({ ...ctx, lastFloor: 4 }, o.state, w);
  assert.equal(accept(next, { retire: [], changes: [{ ...move, development: "事后倒推" }] }, sig), undefined);
  const revised = accept(next, { retire: [w.entries[1].id], changes: [] }, sig)!;
  assert.ok(forBrain(w).includes(belief.development));
  assert.ok(!forBrain(revised).includes(belief.development));
  assert.ok(forBrain(revised).includes(possible.development));
});
test("开关、低频、真实传输解析、重编私有交接、存读与回滚", async () => {
  const { o, ctx, chat, calls } = fixture();
  toggle(o);
  const ticket = prepare(o, ctx)!;
  const before = rt.compileAdvisoryCompass(o.state, {}).d0Text;
  await after(o, ctx, ticket, rt);
  assert.equal(calls.length, 1, status(o).label);
  assert.ok(o.state.macro.curatorWorld, status(o).label);
  assert.equal(rt.compileAdvisoryCompass(o.state, {}).d0Text, before);
  assert.ok(!JSON.stringify(o.state.micro).includes(move.development));
  assert.equal(o.state.usage.worldCalls, 1);
  assert.equal(o.state.usage.brainCalls, 0);
  await after(o, ctx, ticket, rt);
  assert.equal(calls.length, 1);
  o.state = reconcileLoadedChatState(JSON.parse(JSON.stringify(o.state)), ctx.chatBindingKey, 2, 0, 2).state;
  const pt = prepare(o, ctx)!;
  const user = "世界\n尾句";
  assert.ok(attach(o, ctx, pt, "", user, "尾句").includes(belief.development));
  assert.equal(
    attach(o, { ...ctx, budgets: { ...ctx.budgets!, totalChars: 1 } }, pt, "", user, "尾句"),
    user,
  );
  toggle(o);
  const off = attach(o, ctx, pt, "", user, "尾句");
  assert.ok(!off.includes(belief.development) && off.includes(move.development));
  chat[0].mes = "旧楼改写";
  assert.ok(!prepare(o, ctx)?.prior);
  chat[0].mes = "学校开门。";
  const w = o.state.macro.curatorWorld;
  assert.ok(readWorld(o.state, 2, (f) => stamp(chat, f)));
  o.state = rollbackToFloor(o.state, 0).state;
  assert.ok(!o.state.macro.curatorWorld);
  assert.ok(
    w &&
      !readWorld(
        { ...o.state, chatBindingKey: "另一个分支", macro: { ...o.state.macro, curatorWorld: w } },
        2,
        (f) => stamp(chat, f),
      ),
  );
});
test("过时的请求、主动关闭或异步换档不能写回", async () => {
  for (const change of ["edit", "switch", "cancel", "toggle", "state"]) {
    const { o, ctx, chat } = fixture();
    toggle(o);
    let release!: () => void;
    const hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    const running = after(o, ctx, prepare(o, ctx), {
      ...rt,
      callLlmApi: async () => {
        await hold;
        return { ok: true, parsedJson: raw };
      },
    });
    if (change === "edit") chat[2].mes = "新版本";
    if (change === "switch") o.state.chatBindingKey = "其他档";
    if (change === "cancel") cancel(o);
    if (change === "toggle") toggle(o);
    if (change === "state") o.state.macro.backstageVault = "换了底牌";
    release();
    await running;
    assert.ok(!o.state.macro.curatorWorld, change);
  }
});
test("图谱只收已读当前版本中逐字可见的称呼，共现证据可按时点回查", () => {
  const pages = [
    { floor: 2, role: "assistant" as const, text: fact },
    { floor: 4, role: "assistant" as const, text: "保安找到孟青。" },
  ];
  const index = publicIndex(
    pages,
    [
      { source: "sync", floor: 2, swipeId: 0, involvedEntities: ["裴家", "孟青", "保密人物"] },
      { source: "brain", floor: 2, swipeId: 0, involvedEntities: ["话剧社"] },
      { source: "sync", floor: 2, swipeId: 1, involvedEntities: ["钥匙"] },
      { source: "sync", floor: 4, swipeId: 0, involvedEntities: ["保安"] },
    ],
    () => 0,
  );
  assert.deepEqual([...index.keys()], ["裴家", "孟青", "保安"]);
  assert.ok(!network(pages, index, 2).has("保安"));
  assert.deepEqual(network(pages, index, 4).get("保安")!.get("孟青"), [pages[1]]);
});

test("故人只在旧账，异地的新条件仍能改变第三人的选择。旧依据与本期窗口缺一不可", () => {
  const { o, ctx } = fixture();
  o.state.macro.dormantFacts = [
    {
      floor: 0,
      fact: "陆岚请托借用空闲展厅，等旧社员归还钥匙。",
      source: "brain",
      involvedEntities: ["陆岚"],
      epistemicType: "fact",
      certainty: "confirmed",
    },
  ];
  const a = collect(ctx, o.state);
  const away = {
    ...move,
    basis: "D0",
    quote: "陆岚请托借用空闲展厅",
    actor: "陆岚",
    development: "陆岚已在散场后向馆务处提交申请",
    effect: "管理员得先处理第二份申请，保安还不能封门",
    access: "馆务处收到两份申请，社员还不知情",
    condition: "馆务处尚未答复",
  };
  const acceptOne = (x: unknown) => accept(a, { changes: [x], retire: [] }, "sig");
  assert.ok(acceptOne(away));
  assert.equal(acceptOne({ ...away, window: { source: "D0", quote: away.quote } }), undefined);
  assert.equal(acceptOne({ ...away, window: undefined }), undefined);
  assert.equal(acceptOne({ ...away, window: { source: "F2-0", quote: "管理员已批准" } }), undefined);
  o.state.macro.dormantFacts[0].epistemicType = "hypothesis";
  assert.equal(accept(collect(ctx, o.state), { changes: [away], retire: [] }, "sig"), undefined);
});

test("完整酒馆包使用已打开的开关，第二次正常重编能见到幕后结果，普通刷新不再推演", async () => {
  const { o, ctx, chat, calls } = fixture();
  const view = vm.runInNewContext(
    pack.content.replace("\n})();\n", "\nreturn {world:ndeWorld,Orch:_NdeV5Orchestrator};\n})();\n"),
    { console, URL, Response, Headers, setTimeout, clearTimeout, AbortController },
    { timeout: 3000 },
  );
  // A tiny DOM substitute captures only the isolated graph tab and consent button.
  class Dom {
    textContent = "";
    className = "";
    value = "";
    max = "0";
    children: Dom[] = [];
    onclick = () => {};
    get valueAsNumber() {
      return Number(this.value);
    }
    ownerDocument = { createElement: () => new Dom(), createElementNS: () => new Dom() };
    append(...nodes: Dom[]) {
      this.children.push(...nodes);
    }
    replaceChildren(...nodes: Dom[]) {
      this.children = nodes;
    }
    after(...nodes: Dom[]) {
      this.append(...nodes);
    }
    setAttribute() {}
    querySelectorAll() {
      return [];
    }
    querySelector() {
      return this;
    }
  }
  const dom = new Dom();
  view.world.mount(dom, { pages: [], throughFloor: 2 }, () => true, o);
  dom.children[1].children[2].onclick();
  dom.children[2].children.find((node) => node.textContent.includes("同意额外调用"))!.onclick();
  const run = () => view.Orch.prototype.runBrain.call(o, "brain_tick", false);
  assert.ok(await run(), o.statusBanner);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(calls.length, 2);
  assert.equal(o.state.macro.curatorWorld.entries.length, 3);
  assert.ok(calls[1].includes("你负责世界推演"));
  const next = context("我去旁边看看。", "附近的课刚结束。", "借用场地须先登记。", 4);
  chat.push({ mes: next.latestUserText, is_user: true }, { mes: next.latestAssistantTurn!.proseExcerpt });
  Object.assign(ctx, next);
  assert.ok(await run(), o.statusBanner);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(calls.length, 3);
  assert.ok(calls[2].includes(move.effect));
  assert.ok(calls[2].includes("仅供编剧"));
  assert.ok(!rt.compileAdvisoryCompass(o.state, {}).d0Text.includes(move.effect));
  const newer = context("我想退团。", "学校宣布分社迁出。", "借用场地须先登记。", 6);
  Object.assign(ctx, newer);
  chat.push({ mes: ctx.latestUserText, is_user: true }, { mes: ctx.latestAssistantTurn!.proseExcerpt });
  o.state.micro.pendingTopologyChange = true;
  assert.ok(await run(), o.statusBanner);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(calls.length, 5);
  assert.ok(calls[4].includes("你负责世界推演"));
  assert.equal(o.state.macro.curatorWorld.floor, 2, "重复响应不能重复采纳");
});

test("关闭、限流、失败退避和重试均遵守独立一次请求边界", async () => {
  const { o, ctx, calls } = fixture();
  const old = prepare(o, ctx);
  toggle(o);
  await after(o, ctx, old, rt);
  assert.equal(calls.length, 0);
  const ticket = prepare(o, ctx);
  await after(o, ctx, ticket, { ...rt, checkCircuitBreaker: () => ({ allowed: false }) });
  assert.equal(calls.length, 0);
  let attempts = 0;
  o.host.fetchImpl = async () => {
    attempts++;
    return new Response("bad tools", { status: 400 });
  };
  o.apiSettings.brain.antiRefusalMode = "tool_armor";
  await after(o, ctx, ticket, rt);
  assert.equal(attempts, 1);
  assert.equal(o.state.macro.curatorWorld, undefined);
  assert.equal(o.state.usage.worldCalls, 1);
});

test("网络失败后普通重编不追发，禁止自动重定向", async () => {
  const { o, ctx, chat } = fixture();
  let posts = 0;
  let redirect;
  o.host.fetchImpl = async (_: unknown, init: RequestInit) => {
    posts++;
    redirect = init.redirect;
    return new Response("rejected", { status: 403 });
  };
  toggle(o);
  await after(o, ctx, prepare(o, ctx), rt);
  const next = context("往前走。", "日光还好。", "借用场地须先登记。", 4);
  chat.push({ mes: next.latestUserText, is_user: true }, { mes: next.latestAssistantTurn!.proseExcerpt });
  await after(o, next, prepare(o, next), rt);
  assert.equal(posts, 1);
  assert.equal(redirect, "error");
});
