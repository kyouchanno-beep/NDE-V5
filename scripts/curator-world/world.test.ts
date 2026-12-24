import assert from "node:assert/strict";
import { after as cleanup, test } from "node:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import vm from "node:vm";
import { probeBrowserScript } from "../agency-playtest/build-agency-playtest.mjs";
import { context, merge } from "../agency-playtest/test-support";
import { buildWorld, deriveWorld } from "./build.mjs";
import { accept, collect, forBrain, readWorld, type Ripple } from "./world";
import { toggle, prepare, after, status, stamp, attach, cancel } from "./runtime";
import { network, publicIndex } from "./graph";
import { reconcileLoadedChatState, rollbackToFloor, saveFloorCheckpoint } from "../../nde-v5/state";

const dir = mkdtempSync(join(tmpdir(), "nde-w4-"));
cleanup(() => rmSync(dir, { recursive: true, force: true }));
const pair = await buildWorld(dir);
const read = (file: string) => JSON.parse(readFileSync(file, "utf8"));
const six = read(pair.six),
  pack = read(pair.world);
const rt = vm.runInNewContext(
  pack.content.replace(
    "\n})();\n",
    "\nreturn {world:ndeWorld,Orch:_NdeV5Orchestrator,createDefaultState,createDefaultApiSettings,applySyncResult,callLlmApi,validateAndSanitizeSyncResult,compileAdvisoryCompass,checkCircuitBreaker,saveFloorCheckpoint,resolveHostFetch};\n})();\n",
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
潮汐：退潮余波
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
  s.macro.lastBrainFloor = 0;
  s.macro.arcWave.tidalPhase = "rising";
  s.macro.dormantFacts = [{ floor: 0, fact: chat[0].mes, source: "sync", epistemicType: "fact", certainty: "confirmed" }];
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
// The direct transport tests exercise the same before/after split as the
// full runBrain tests below, where the parser actually commits this phase.
function wrapAct(o: any, ctx: ReturnType<typeof context>) {
  const ticket = prepare(o, ctx);
  o.state = structuredClone(o.state);
  o.state.macro.lastBrainFloor = ctx.lastFloor;
  o.state.macro.arcWave.tidalPhase = "aftermath";
  return ticket;
}

test("独立六稿保持原样，新包可回退，锚点漂移拒绝打包", () => {
  assert.ok(!six.content.includes("你负责世界推演"));
  assert.equal(pack.id, "nde_v5_world_trial_4");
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
  assert.ok(!calls[0].includes(rt.world.division));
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
  const ticket = wrapAct(o, ctx)!;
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
    let started = false;
    const running = after(o, ctx, wrapAct(o, ctx), {
      ...rt,
      callLlmApi: async () => {
        started = true;
        await hold;
        return { ok: true, parsedJson: raw };
      },
    });
    assert.ok(started);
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

function enableWorld(o: ReturnType<typeof fixture>["o"]) {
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
  rt.world.mount(dom, { pages: [], throughFloor: 2 }, () => true, o);
  dom.children[1].children[2].onclick();
  dom.children[2].children.find((node) => node.textContent.includes("同意额外调用"))!.onclick();
}

test("完整酒馆包使用已打开的开关，第二次正常重编能见到幕后结果，普通刷新不再推演", async () => {
  const { o, ctx, chat, calls } = fixture();
  enableWorld(o);
  const run = () => o.runBrain("brain_tick", false);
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
  assert.equal(calls.length, 4, "转折及连续余波不让推演跟着重编跑");
  assert.equal(o.state.macro.curatorWorld.floor, 2);
});

test("关闭、限流、失败退避和重试均遵守独立一次请求边界", async () => {
  const { o, ctx, calls } = fixture();
  const old = prepare(o, ctx);
  toggle(o);
  await after(o, ctx, old, rt);
  assert.equal(calls.length, 0);
  const ticket = wrapAct(o, ctx);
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
  await after(o, ctx, wrapAct(o, ctx), rt);
  const next = context("往前走。", "日光还好。", "借用场地须先登记。", 4);
  chat.push({ mes: next.latestUserText, is_user: true }, { mes: next.latestAssistantTurn!.proseExcerpt });
  await after(o, next, prepare(o, next), rt);
  assert.equal(posts, 1);
  assert.equal(redirect, "error");
});

test("同轮读同一份旧局面，编排新写的场外收场不能反过来当推演前提", async () => {
  const { o, calls } = fixture();
  const previous = "上版只说管理员有意缩短值班。";
  o.state.macro.backstageVault = previous;
  enableWorld(o);
  assert.ok(await o.runBrain("brain_tick", false), o.statusBanner);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(calls.length, 2);
  assert.ok(calls[0].includes(previous) && calls[0].includes(rt.world.division));
  assert.ok(o.state.macro.backstageVault.includes("保安想早点下班"));
  assert.ok(calls[1].includes(previous) && calls[1].includes(fact));
  assert.ok(!calls[1].includes("保安想早点下班"));
  assert.ok(o.state.macro.curatorWorld);
  const handoff = forBrain(o.state.macro.curatorWorld);
  const parts = JSON.parse(handoff.split("\n")[2]);
  assert.deepEqual(parts.幕后已采取的行动.map((e: any) => e.内容), [move.development]);
  assert.deepEqual(parts.当事人的看法.map((e: any) => e.内容), [belief.development]);
  assert.deepEqual(parts.尚未确定的可能.map((e: any) => e.内容), [possible.development]);
  assert.equal(parts.幕后已采取的行动[0].知情途径, move.access);
  assert.equal(parts.幕后已采取的行动[0].影响与可能, move.effect);
  assert.ok(!handoff.includes(move.quote));
  const saved = structuredClone(o.state);
  saved.macro.curatorWorld.entries[1].kind = "move";
  assert.equal(readWorld(saved, 2, () => saved.macro.curatorWorld.prefix), undefined);
  saved.macro.curatorWorld = structuredClone(o.state.macro.curatorWorld);
  delete saved.macro.curatorWorld.entries[0].window;
  assert.equal(readWorld(saved, 2, () => saved.macro.curatorWorld.prefix), undefined);
});

test("酒馆真实重编在等待期间可继续发言。迟到推演只供后来的编剧核对一次", async () => {
  const { o, calls, chat, ctx } = fixture();
  const tick = () => o.runBrain("brain_tick", false);
  const turn = () => new Promise((resolve) => setImmediate(resolve));
  const original = o.host.fetchImpl;
  let release!: () => void;
  const wait = new Promise<void>((resolve) => { release = resolve; });
  o.host.fetchImpl = async (url: unknown, init: RequestInit) => {
    const reply = original(url, init);
    if (String(init.body).includes("你负责世界推演")) await wait;
    return reply;
  };
  enableWorld(o);
  assert.ok(await tick(), o.statusBanner);
  assert.equal(calls.length, 2);
  const next = context("先去别处。", "学校临时宣布闭馆。", ctx.charCardBio, 4);
  chat.push({ mes: next.latestUserText, is_user: true });
  release();
  await turn();
  assert.equal(o.state.macro.curatorWorld, undefined);
  assert.equal(o.state.macro.curatorReview.entries[0].development, move.development);
  assert.equal(o.state.macro.curatorReview.entries[0].authority, undefined);
  chat.push({ mes: next.latestAssistantTurn!.proseExcerpt });
  Object.assign(ctx, next);
  assert.ok(await tick(), o.statusBanner);
  await turn();
  assert.equal(calls.length, 3);
  assert.ok(calls[2].includes("学校临时宣布闭馆") && calls[2].includes(move.development));
  assert.ok(calls[2].includes("仅供编剧复核") && !calls[2].includes("幕后已采取的行动"));
  assert.equal(o.state.macro.curatorWorld, undefined);
  assert.equal(o.state.macro.curatorReview.deliveredAt, 4);
  assert.ok(!JSON.stringify(o.state.micro).includes(move.development));
  assert.ok(!rt.compileAdvisoryCompass(o.state, {}).d0Text.includes(move.development));
  assert.ok(await tick(), o.statusBanner);
  assert.equal(calls.length, 4);
  assert.ok(!calls[3].includes(move.development));
});

const browser = probeBrowserScript(pack.content);
const base = probeBrowserScript(six.content);
test("二稿的出题、交付和切口模板都到达 Init 与 Tick 工具请求，不改 Sync 或玩家原话", () => {
  const user = "我说的是「世界重力：（可选，无需时留空）」这几个字。";
  const ctx = context(user, "她等着我读下去。");
  for (const entry of ["buildBrainInitPrompt", "buildBrainTickPrompt"] as const) {
    const s = browser.createDefaultState(ctx.chatId);
    s.macro.initialized = entry === "buildBrainTickPrompt";
    const prompt = browser[entry](ctx, s);
    const req = browser.buildProviderRequestBody({
      profile: { provider: "openai", model: "fixture" }, ...prompt, expectJson: false, useArmor: true,
    });
    assert.equal(req.tool_choice.function.name, "nde_deliver_result");
    const wire = req.messages.find((x: { role: string }) => x.role === "tool").content;
    for (const piece of [user, "从那里倒推缺的条件", "站到受影响的人那边", "想过的解法留在草稿",
      "只给玩家动手前可知的部分", "换过场、用过一次仍成立", "未决的场外进展", "暂无新切口"]) {
      assert.ok(wire.includes(piece), piece);
    }
    assert.ok(!wire.includes(rt.world.division));
    assert.deepEqual(structuredClone(browser.buildSyncPrompt(ctx, s)), structuredClone(base.buildSyncPrompt(ctx, s)));
  }
});

// Fixtures exercise filtering and stage selection, not an assertion about model compliance.
test("公开机会能落到台前，草稿里的解法不过去。续演不重发开头，静场不插手", () => {
  const solution = "把总钥匙压在收据背面拓印。";
  const idea = "管理员让出自己的排练时段，手里还拿着没签字的申请。";
  const note = "管理员愿意换班，场地归属仍由社团决定。";
  const output = solution + "\n" + story
    .replace("世界重力：", "世界重力：闭馆后借用场地需双签。")
    .replace("- 暂无新切口", "1. " + idea + "｜适用时机：管理员在场｜角色当下态度：" + note);
  const start = merge(browser, browser.createDefaultState("test"), output, 6);
  const [spark] = start.macro.sparks;
  assert.ok(start.macro.latestBrainNotes.includes(solution));
  const shown = browser.incrementShownSparks(start, [spark.id], 7);
  for (const mode of ["play_picks", "live_scene", "climax_blank"]) {
    const decision = browser.validateAndSanitizeSyncResult({
      fact_line: "管理员把书面申请交给社团。",
      next_stage_mode: mode, d0_pick_ids: mode === "play_picks" ? [spark.id] : [],
      in_progress_spark_ids: [spark.id],
    }, { knownSparkIds: [spark.id] });
    assert.ok(decision.ok);
    const next = browser.applySyncResult(shown, decision.value, 8, 0, 4).state;
    for (const d0PressureMode of ["auto", "guided", "subtle", "assertive"]) {
      for (const state of [start, next]) {
        const d0 = browser.compileAdvisoryCompass(state, { d0PressureMode });
        const original = base.compileAdvisoryCompass(state, { d0PressureMode });
        assert.equal(d0.d0CuesText, original.d0CuesText);
        assert.ok(!d0.d0Text.includes(solution));
        assert.equal(d0.d0Text.includes(idea), state === start);
        assert.equal(d0.d0Text.includes(note), state === start || mode === "play_picks");
        assert.equal(d0.d0Text.includes("肯付什么代价"), state === start || mode === "play_picks");
        assert.equal(d0.d0Text.includes("沿用背景"), state === next && mode !== "climax_blank");
      }
    }
  }
});

const pursuit: Ripple = {
  ...possible, kind: "pursuit", development: "孟青想带夜班工人排一出无声戏",
  condition: "能否借到不用乐队的场地", effect: "人手充足，馆里还缺一处方便换班的场地",
};
test("未决事项跨编排保留。早期事实离开近期账后，他人带来的新条件仍可改变玩法", async () => {
  const { o, ctx, chat } = fixture();
  enableWorld(o);
  const transcript: string[] = [];
  const newFact = "杨老师把带独立侧门的小礼堂交给工会，已经过去一周。";
  const solved = {
    ...move, basis: "W2-0-origin",
    window: { source: "F6-1", quote: "杨老师把带独立侧门的小礼堂交给工会" },
    development: "孟青向工会借了侧门旁的更衣间做排练场",
    effect: "晚班与早班的人有了一起排戏的时段",
  };
  let worldReply: unknown = { retire: [], changes: [pursuit] };
  let script = story;
  o.host.fetchImpl = async (_: unknown, init: RequestInit) => {
    const body = String(init.body);
    transcript.push(body);
    const content = body.includes("你负责世界推演") ? JSON.stringify(worldReply) : script;
    return new Response(JSON.stringify({ choices: [{ message: { content }, finish_reason: "stop" }] }));
  };
  const run = async () => {
    assert.ok(await o.runBrain("brain_tick", false), o.statusBanner);
    await new Promise(resolve => setImmediate(resolve));
  };
  await run();
  const saved = JSON.parse(JSON.stringify(o.state));
  assert.equal(saved.macro.curatorWorld.entries[0].kind, "pursuit");
  assert.equal(forBrain(saved.macro.curatorWorld), "");
  o.state = reconcileLoadedChatState(saved, ctx.chatBindingKey, 2, 0, 2).state;
  // Model a rotation, without copying the selected premise into the dormant archive.
  o.state.micro.recentFacts = [];
  const step = (floor: number, text: string, who: string) => {
    Object.assign(ctx, context("我继续。", text, ctx.charCardBio, floor));
    chat.push({ is_user: true, mes: ctx.latestUserText }, { mes: text, swipe_id: 0 });
    const check = rt.validateAndSanitizeSyncResult({
      fact_line: text, fact_involved: [who], fact_holders: [who],
      fact_epistemic: "fact", next_stage_mode: "live_scene", d0_pick_ids: [],
    }, { knownSparkIds: [] });
    assert.ok(check.ok);
    o.state = rt.applySyncResult(o.state, check.value, floor, 0, 4).state;
  };
  step(4, "杨老师负责校舍腾退。", "杨老师");
  script = story.replace("退潮余波", "涨潮发酵");
  await run();
  assert.equal(transcript.length, 3);
  step(6, newFact, "杨老师");
  script = story;
  worldReply = { retire: ["W2-0"], changes: [solved] };
  await run();
  assert.equal(transcript.length, 5);
  assert.ok(transcript[4].includes(pursuit.development) && transcript[4].includes(newFact));
  assert.ok(transcript[4].includes("W2-0-origin"));
  assert.equal(o.state.macro.curatorWorld.entries[0].endedAt, 6);
  step(8, "工会来了新干事。", "齐丰");
  await run();
  assert.equal(transcript.length, 6);
  assert.ok(transcript[5].includes(solved.effect));
  for (const wire of transcript.filter(x => !x.includes("你负责世界推演"))) {
    assert.ok(!wire.includes(pursuit.development));
  }
  assert.ok(!rt.compileAdvisoryCompass(o.state, {}).d0Text.includes(pursuit.development));
  assert.ok(!JSON.stringify(o.state.micro).includes(pursuit.development));
  const index = publicIndex([{ floor: 6, role: "assistant", text: newFact }], o.state.micro.recentFacts, () => 0);
  assert.deepEqual([...index.keys()], ["杨老师"]);
});

test("追踪的愿望、被更正的旧事和已失效的窗口均不能给新行动作证", () => {
  const { o, ctx } = fixture();
  const source = o.state.micro.recentFacts[0];
  const first = collect(ctx, o.state);
  const previous = accept(first, { retire: [], changes: [pursuit] }, "prefix")!;
  const later = { ...ctx, lastFloor: 4 };
  const withNew = () => collect(later, o.state, previous);
  assert.ok(!withNew().evidence["W2-0"]);
  assert.equal(withNew().evidence["W2-0-origin"].current, false);
  assert.equal(accept(first, { retire: [], changes: [{ ...pursuit, actor: "无关者" }] }, "s"), undefined);
  assert.equal(accept(first, { retire: [], changes: [{ ...pursuit, authority: "npc" }] }, "s"), undefined);
  source.supersededById = "new";
  assert.equal(withNew().evidence["W2-0-origin"], undefined);
});

test("首次推演不能用旧楼当新行动窗口，旧案仍能给当前行动提供来由", () => {
  const { o, ctx } = fixture();
  const prior = { ...o.state.micro.recentFacts[0], floor: 0, fact: "孟青负责重新排班。" };
  o.state.macro.dormantFacts = [prior];
  const a = collect(ctx, o.state);
  const submit = (row: Ripple) => accept(a, { retire: [], changes: [row] }, "prefix");
  assert.ok(submit({ ...move, basis: "D0" }));
  assert.equal(submit({ ...move, basis: "D0", window: { source: "D0", quote: prior.fact } }), undefined);
});
