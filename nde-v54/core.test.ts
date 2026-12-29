import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import vm from "node:vm";
import { buildPackage } from "./build.mjs";
import type { RuntimeHost } from "./orchestrator";
import type { HarvestedContext, NdeV5State } from "./types";

type Probe = Pick<typeof import("./state"), "createDefaultState" | "createDefaultApiSettings" |
  "mergeBrainPayload" | "applySyncResult" | "saveFloorCheckpoint" | "reconcileLoadedChatState" |
  "rollbackToFloor" | "evaluateBrainWakeup"> &
  Pick<typeof import("./llm"), "callLlmApi" | "parseBrainProseOutput" | "validateAndSanitizeSyncResult"> &
  Pick<typeof import("./prompts"), "buildBrainTickPrompt" | "buildSyncPrompt"> &
  Pick<typeof import("./firewall"), "compileAdvisoryCompass"> &
  { Engine: typeof import("./orchestrator").NdeV5Orchestrator };

// Only the test VM returns the functions in the private bundle scope.
// It has neither a browser host nor a network transport.
function probe(content: string): Probe {
  const exports = `return {
    Engine:_NdeV5Orchestrator, callLlmApi, createDefaultState, createDefaultApiSettings, mergeBrainPayload,
    applySyncResult, saveFloorCheckpoint, reconcileLoadedChatState, rollbackToFloor, evaluateBrainWakeup,
    parseBrainProseOutput, validateAndSanitizeSyncResult, buildBrainTickPrompt, buildSyncPrompt,
    compileAdvisoryCompass
  };`;
  const end = "\n})();\n";
  assert.ok(content.endsWith(end));
  const fixedMath = Object.assign(Object.create(Math), { random: () => 0.5 });
  class FixedDate extends Date { static override now() { return 1777777777111; } }
  return vm.runInNewContext(content.slice(0, -end.length) + "\n" + exports + end,
    { console, Date: FixedDate, Math: fixedMath, setTimeout, clearTimeout, AbortController, URL, Response, Headers },
    { timeout: 5000 });
}

const key = "fixture::harbour";
const idea = "用两层透明纸重叠比对航迹。";
const former = "船长摊开一本旧日志。";
const current = "新船长把木牌挂到了门口。";
const offer = "船长提出交换航线。";
const time = "船队返航，确实过去了四十七小时。";
const draft = [
  "===【导演便签】===", "卷名：潮水", "潮汐：涨潮发酵", "当前主调：江边人家",
  "===【后台底牌与后手】===",
  "①【题材底色与红线】：港口。", "②【远景主轴与长期关系】：药船往返。",
  "③【当前中观一幕与选定局面】：洪水冲出了浅滩。", "④【各方力场、热账与演化条件】：" + idea,
  "- [硬底账] HL_MAP｜航线｜关联方：船行、药铺｜诉求：核验｜底线：保护私港｜筹码：航线｜交换口：验图｜失效条件：航道封闭｜台前边界：" + former,
  "- [态势时钟] CL_A｜药船返航｜类型：客观期限｜0/72｜推进中｜条件：每小时一格｜溢出：停船",
  "- [态势时钟] CL_E｜船队起航｜类型：事件压力｜0/1｜推进中｜条件：船长发令｜溢出：离港",
  "⑤【休眠闲笔仓】：无。",
  "===【当期台前风向与引子】===", "场域气压：潮湿。", "关系与分寸：相识。", "世界重力：吃水影响通行。",
  "1. " + offer + "｜适用时机：旧图在手｜角色当下态度：正在找新渔场。",
  "2. 掌柜拿出新图。｜适用时机：店铺开门",
].join("\n");
const input = "我只买图。";
const prose = "新图已经到手。" + time + current;
const reply = {
  fact_line: prose, fact_epistemic: "fact", fact_certainty: "confirmed", player_stance: "starting",
  intensity: "calm", scene_shifted: false, next_stage_mode: "live_scene", d0_pick_ids: [],
  clock_ticks: [
    { id: "CL_A", delta: 47, elapsed_anchor: time, reason: time },
    { id: "CL_E", delta: 1, reason: "船长已发令。" },
  ],
  a02_updates: [{ id: "HL_MAP", outcome: "npc_pivot", backstage_verdict: idea, onstage_boundary: current }],
};
const last = { role: "assistant" as const, floor: 2, proseExcerpt: prose, rawLength: prose.length, summary: "", swipeId: 0 };
const context: HarvestedContext = {
  chatId: "harbour", chatBindingKey: key, charName: "旁白", charHash: "fixture", userName: "玩家",
  totalFloors: 3, lastFloor: 2, lastIsUser: false, latestUserText: input, replyInputFloors: [1],
  hasExplicitDirectorNote: false, isBypassMode: false, historicalSummaries: [], mvuSnapshot: "天气晴",
  charCardBio: "江边人家", activeWorldbookLore: "码头临时关闭。", activeWorldbookKeys: ["码头"],
  isBlankOrMinimalCard: false, assistantTurnCount: 2, latestAssistantTurn: last,
  recentTurns: [{ ...last, floor: 1, role: "user", proseExcerpt: input, rawLength: input.length }, last],
};

function trace(r: Probe) {
  const parsed = r.parseBrainProseOutput(draft);
  assert.ok(parsed);
  const init = r.mergeBrainPayload(r.createDefaultState(key), parsed, 0, true);
  assert.ok(init.accepted, init.reason);
  const before = r.saveFloorCheckpoint(init.state, 0, 0);
  const front = (s: NdeV5State, floor: number) => r.compileAdvisoryCompass(s, { observedAssistantFloor: floor });
  const open = front(before, 0), pending = front(before, 2);
  assert.ok(open.d0Text.includes(former) && open.d0Text.includes(offer));
  assert.ok(pending.suppressionReasons.includes("awaiting_settlement"));
  for (const part of [former, offer, idea]) assert.ok(!pending.d0Text.includes(part));
  const offeredPremises = new Map<string, string>();
  const sync = r.buildSyncPrompt(context, before, { offeredPremises });
  assert.ok(JSON.stringify(sync).includes("按原定单位与实际跨过的时段或事件计步"));
  assert.ok(!JSON.stringify(sync).includes(idea));
  const tick = r.buildBrainTickPrompt(context, before).userPrompt;
  for (const field of ["诉求：核验", "交换：验图", "失效：航道封闭", idea]) assert.ok(tick.includes(field), field);

  const ids = before.macro.sparks.map(s => s.id);
  const raw = { ...reply, expired_spark_ids: [ids[0]] };
  const rejected = r.validateAndSanitizeSyncResult(raw, { finishReason: "length" });
  assert.equal(rejected.ok, false);
  const checked = r.validateAndSanitizeSyncResult(raw, { knownSparkIds: ids });
  assert.ok(checked.ok && checked.value, checked.reason);
  const after = r.applySyncResult(before, checked.value, 2, 0, 5, {
    offeredPremises, reviewedChoice: sync.reviewedChoice, replyInputFloors: [1], hasReplyInputText: true,
  });
  const committed = r.saveFloorCheckpoint(after.state, 2, 0);
  assert.equal(committed.macro.clocks.find(c => c.id === "CL_A")?.progress, 47);
  assert.equal(committed.macro.clocks.find(c => c.id === "CL_E")?.status, "ready");
  const visible = front(committed, 2);
  assert.ok(visible.d0Text.includes(current));
  for (const part of [former, offer, idea]) assert.ok(!visible.d0Text.includes(part));
  const loaded = r.reconcileLoadedChatState(JSON.parse(JSON.stringify(committed)), key, 2, 0);
  const replay = r.applySyncResult(loaded.state, checked.value, 2);
  assert.equal(replay.state.macro.clocks.find(c => c.id === "CL_A")?.progress, 47);
  const earlier = r.rollbackToFloor(loaded.state, 0);
  assert.ok(earlier.rolledBack);
  assert.equal(earlier.state.macro.clocks.find(c => c.id === "CL_A")?.progress, 0);
  assert.ok(front(earlier.state, 0).d0Text.includes(former));
  return { before, open, pending, sync, checked, rejected, after, visible, loaded, earlier,
    wake: r.evaluateBrainWakeup(loaded.state, r.createDefaultApiSettings(), 2, false) };
}

test("Playtest 2 根安装件保持不变，修复候选含绘卷与史官，默认关闭，版本和诊断一致", async () => {
  const { script, inputs, filename, json } = await buildPackage("playtest2");
  const tag = "5.4.0-playtest2-sync1-pause1-account1";
  assert.equal(filename, "NDE-V" + tag + ".json");
  const original = readFileSync(new URL("../NDE-V5.4.0-playtest2.json", import.meta.url), "utf8");
  assert.equal(createHash("sha256").update(original.replace(/\r\n/g, "\n")).digest("hex"),
    "993f3a225c0fc9926cc5072aa45c0325b5af943147885445c92fba4b4d3c6115");
  assert.equal(createHash("sha256").update(json).digest("hex"),
    "a94ec6617010307ab0afc99ba290358a237bb6d4af03ab31caaa952bae3370fc");
  assert.equal(script.id, "nde_v5_story_ecology_engine_beta");
  assert.equal(script.type, "script");
  assert.equal(script.enabled, false);
  assert.deepEqual(script.data, {});
  assert.ok(script.info.includes(tag) && script.name.includes(tag));
  for (const name of ["nde-v54/companion.ts", "book/runtime.ts", "book/ui/index.ts"]) {
    assert.ok(inputs.includes(name), name);
  }
  assert.ok(!inputs.includes("nde-v54/chronicle.ts"));
  const { Engine } = probe(script.content);
  const host = { topWindow: {}, getSTContext: () => null, fetchImpl: assert.fail } as unknown as RuntimeHost;
  const engine = new Engine(host);
  try {
    assert.ok(engine.exportDiagnosticMarkdown().split("\n")[0].includes("V" + tag));
  } finally {
    engine.destroy();
  }
});

test("5.4 正式入口与同修订试玩候选的脚本正文只差卷首和版本串", async () => {
  const stable = await buildPackage();
  const prior = await buildPackage("playtest2");
  assert.equal(stable.filename, "NDE-V5.4.0.json");
  assert.equal(stable.json, (await buildPackage("standard")).json);
  assert.deepEqual(stable.inputs, prior.inputs);
  const body = (s: string) => s.slice(s.indexOf("\n") + 1);
  assert.equal(body(stable.script.content),
    body(prior.script.content).replaceAll("5.4.0-playtest2-sync1-pause1-account1", "5.4.0"));
  assert.deepEqual(stable.script.button, prior.script.button);
  assert.deepEqual(stable.script.export_with, prior.script.export_with);
  assert.ok(stable.script.info.includes("史官") && stable.script.info.includes("计费"));
});

const approved = {
  standard: "e56f59d4289a81edadb126a12704fdaa3024c00e17c46c2e7a99f3dee3d28813",
  atlas: "a5f2cb8a1c5d3c9992df4d6885993a569e1248f2b1201a3f732fd75897b2f09b",
};

for (const mode of ["standard", "atlas"] as const) {
  const suffix = mode === "atlas" ? "-atlas" : "";
  const { script, inputs, filename } = await buildPackage(mode);
  const currentRuntime = probe(script.content);
  test(`${mode} 只链接该版所需模块，整理入口随读本，成品默认关闭`, () => {
    assert.equal(filename, "NDE-V5.4.0" + suffix + ".json");
    assert.equal(script.id, "nde_v5_story_ecology_engine" + (mode === "standard" ? "" : "_atlas"));
    assert.deepEqual(script.data, {});
    assert.ok(script.name.includes("V5.4.0" + suffix + " "));
    assert.equal(script.enabled, false);
    assert.equal(script.type, "script");
    assert.ok(!inputs.some(s => /playtest|agency-|\.test\.|nde-v5\/(?:index|orchestrator)\.ts/.test(s)));
    if (mode === "standard") {
      for (const name of ["nde-v54/companion.ts", "book/runtime.ts", "book/ui/index.ts"]) assert.ok(inputs.includes(name), name);
      assert.ok(!inputs.includes("nde-v54/edition.ts") && !inputs.includes("nde-v54/reader.ts"));
    } else {
      assert.ok(!inputs.some(s => s.startsWith("book/")));
      assert.ok(!inputs.some(s => s.includes("chronicle") && s !== "scripts/chronicle-54/safe-scroll.ts"));
    }
    assert.equal(inputs.includes("nde-v54/atlas-reader.ts"), mode === "atlas");
    const host = { topWindow: {}, getSTContext: () => null, fetchImpl: assert.fail } as unknown as RuntimeHost;
    const o = new currentRuntime.Engine(host);
    assert.ok(o.exportDiagnosticMarkdown().split("\n")[0].includes("V5.4.0" + suffix));
    o.destroy();
  });

  test(`${mode} 硬底账、时钟、等待核销、重载、同楼重试与回退`, () => {
    const result = trace(currentRuntime);
    const dir = process.env.NDE_V54_REFERENCE_DIR;
    if (!dir) return;
    // Optional check against the two published draft-21 digests. Never run
    // an unverified JSON body, and never read a player's chat or settings.
    const data = readFileSync(join(dir, "NDE-v5-agency-21" + suffix + ".json"));
    assert.equal(createHash("sha256").update(data).digest("hex"), approved[mode]);
    const reference = trace(probe(JSON.parse(data.toString("utf8")).content));
    for (const field of Object.keys(reference) as (keyof typeof reference)[]) {
      assert.equal(JSON.stringify(result[field]), JSON.stringify(reference[field]), field);
    }
  });

  test(`${mode} 在途改动本人原话时，开卷、场记和重编都不接收旧回包`, async t => {
    const player = { mes: input, is_user: true };
    const chat = [{ mes: "港口有船靠岸。", is_user: false }, player, { mes: prose, is_user: false }];
    const data = { chatId: "berth", name1: "玩家", name2: "旁白", chat, chatMetadata: {},
      extensionSettings: {}, chatCompletionSettings: {} };
    let requests = 0;
    let change = true;
    const o = new currentRuntime.Engine({
      topWindow: {} as RuntimeHost["topWindow"], getSTContext: () => data,
      fetchImpl: async (_, init) => {
        requests++;
        const { model } = JSON.parse(String(init?.body));
        if (change) player.mes += " 我改了主意。";
        const message = { content: model === "brain" ? draft : JSON.stringify(reply) };
        return Response.json({ choices: [{ message, finish_reason: "stop" }] });
      },
    });
    t.after(() => o.destroy());
    o.loadStateFromChat();
    o.apiSettings.brainTriggerMode = "manual";
    for (const model of ["brain", "sync"] as const) Object.assign(o.apiSettings[model], {
      baseUrl: "https://example.invalid/v1", provider: "openai", apiKey: "offline", model,
      antiRefusalMode: "off", proxyMode: "direct",
    });
    assert.equal(await o.runBrain("brain_init", true), false);
    assert.equal(o.state.macro.initialized, false);
    change = false;
    assert.ok(await o.runBrain("brain_init", true));
    chat.push({ mes: "我上前问问。", is_user: true }, { mes: prose + "船已靠稳。", is_user: false });
    change = true;
    assert.equal(await o.runMicroSync(true), false);
    assert.notEqual(o.state.micro.lastSyncedFloor, 4);
    change = false;
    assert.ok(await o.runMicroSync(true), o.statusBanner);
    const before = JSON.stringify(o.state.macro);
    change = true;
    assert.equal(await o.runBrain("brain_tick", true), false);
    assert.equal(JSON.stringify(o.state.macro), before);
    assert.equal(requests, 5);
  });

  test(`${mode} 一次开卷、一次场记与一次主动重编。停用与销毁不会产生额外请求`, async () => {
    const chat = [{ mes: "药铺订的船刚刚入港。", is_user: false }];
    const data = { chatId: "harbour", name1: "玩家", name2: "旁白", chat, chatMetadata: {},
      extensionSettings: {}, chatCompletionSettings: {} };
    const prompts = new Map<string, string>();
    const requests: { model: string; messages: unknown }[] = [];
    let saves = 0;
    const host: RuntimeHost = {
      topWindow: {} as RuntimeHost["topWindow"],
      getSTContext: () => ({ ...data, saveMetadataDebounced() { saves++; } }),
      injectPrompts: rows => rows.forEach(row => prompts.set(String(row.id), String(row.content))),
      uninjectPrompts: ids => ids.forEach(id => prompts.delete(id)),
      fetchImpl: async (_url, init) => {
        const req = JSON.parse(String(init?.body));
        requests.push(req);
        const message = { content: req.model === "brain" ? draft : JSON.stringify(reply) };
        return Response.json({ choices: [{ message, finish_reason: "stop" }] });
      },
    };
    const o = new currentRuntime.Engine(host);
    o.loadStateFromChat();
    o.apiSettings.brainTriggerMode = "manual";
    for (const model of ["brain", "sync"] as const) Object.assign(o.apiSettings[model], {
      baseUrl: "https://example.invalid/v1", provider: "openai", apiKey: "offline", model,
      antiRefusalMode: "off", proxyMode: "direct",
    });
    assert.ok(await o.runBrain("brain_init", true), o.statusBanner);
    assert.equal(o.state.usage.brainCalls, 1);
    for (const scan of [true, false]) {
      o.apiSettings.d0WorldbookScan = scan;
      o.syncBridgeToTavern(false, { observedAssistantFloor: 0 });
      assert.equal(prompts.size, scan ? 2 : 1);
      assert.ok([...prompts.values()].join("").includes(offer));
      assert.ok(![...prompts.values()].join("").includes(idea));
    }
    chat.push({ mes: input, is_user: true }, { mes: prose, is_user: false });
    o.syncBridgeToTavern(false, { observedAssistantFloor: 2 });
    assert.ok(![...prompts.values()].join("").includes(former));
    assert.ok(await o.runMicroSync(true), o.statusBanner);
    assert.equal(o.state.usage.syncCalls, 1);
    assert.equal(o.state.micro.lastSyncedFloor, 2);
    assert.ok(await o.runBrain("brain_tick", true), o.statusBanner);
    assert.equal(o.state.usage.brainCalls, 2);
    assert.equal(JSON.stringify(requests[1].messages).includes(idea), false);
    assert.ok(JSON.stringify(requests[2].messages).includes(idea));
    o.setEnabled(false);
    assert.equal(prompts.size, 0);
    assert.equal(o.isDisposed, false);
    o.setEnabled(true);
    const count = saves;
    prompts.clear();
    o.destroy();
    o.persistState();
    o.syncBridgeToTavern(false);
    assert.equal(await o.runBrain("brain_tick", true), false);
    assert.equal(await o.runMicroSync(true), false);
    assert.equal(prompts.size, 0);
    assert.equal(saves, count);
    assert.deepEqual(requests.map(r => r.model), ["brain", "sync", "brain"]);
  });
}

test("注入的传输函数覆盖直连、工具重试、代理刷新与后端转发，调用方可限制发送次数", async () => {
  const r = probe((await buildPackage()).script.content);
  const profile = { ...r.createDefaultApiSettings().brain, provider: "openai" as const, baseUrl: "https://example.invalid/v1",
    apiKey: "offline", model: "fixture", antiRefusalMode: "off" as const };
  const results = (profile: "openai" | "anthropic" | "gemini") => {
    const text = '{"ok":true}';
    return Response.json(profile === "openai" ? { choices: [{ message: { content: text }, finish_reason: "stop" }] }
      : profile === "anthropic" ? { content: [{ type: "text", text }], stop_reason: "end_turn" }
      : { candidates: [{ content: { parts: [{ text }] }, finishReason: "STOP" }] });
  };
  const base = { systemPrompt: "模拟系统", userPrompt: "模拟输入", expectJson: true, forceHostOrigin: true };
  for (const provider of ["openai", "anthropic", "gemini"] as const) {
    let posts = 0;
    const result = await r.callLlmApi({ ...base, profile: { ...profile, provider, proxyMode: "direct" },
      fetchImpl: async (_, options) => {
        if (options?.method === "POST") posts++;
        return results(provider);
      } });
    assert.ok(result.ok, result.error);
    assert.equal(posts, 1);
  }
  for (const route of ["armor", "csrf", "backend", "one-post"] as const) {
    const methods: string[] = [];
    let count = 0;
    const result = await r.callLlmApi({ ...base,
      profile: { ...profile, proxyMode: route === "csrf" ? "proxy" : route === "armor" ? "direct" : "auto",
        antiRefusalMode: route === "armor" ? "tool_armor" : "off" },
      onCuratorRequest: () => count++,
      fetchImpl: async (url, options) => {
        if (route === "one-post" && methods.includes("POST")) throw Error("本次不再发送");
        methods.push(options?.method ?? "GET");
        if (route === "armor" && methods.length === 1) return new Response("Unsupported tools", { status: 400 });
        if (route === "csrf") {
          if (String(url) === "/csrf-token") return Response.json({ token: "local" });
          if (methods.length === 1) return new Response("Renew token", { status: 403 });
        }
        if ((route === "backend" || route === "one-post") &&
            String(url) !== "/api/backends/chat-completions/generate") throw Error("Failed to fetch");
        return results("openai");
      },
    });
    assert.equal(result.ok, route !== "one-post", result.error);
    if (route === "armor") assert.deepEqual(methods, ["POST", "POST"]);
    if (route === "csrf") assert.deepEqual(methods, ["POST", "GET", "POST"]);
    if (route === "backend") {
      assert.ok(result.viaStBackend);
      assert.deepEqual(methods, ["POST", "POST", "POST"]);
    }
    if (route === "one-post") assert.deepEqual(methods, ["POST"]);
    else assert.equal(count, methods.filter(m => m === "POST").length);
  }
  const aborted = new AbortController();
  aborted.abort();
  const result = await r.callLlmApi({ ...base, profile, signal: aborted.signal, fetchImpl: () => assert.fail("aborted request") });
  assert.equal(result.aborted, true);
});
