import assert from "node:assert/strict";
import { after, test } from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { buildAgencyPair, deriveAgencyScript } from "../agency-playtest/build-agency-playtest.mjs";
import { replaceExactOnce } from "../composition-playtest/transforms.mjs";
import { atlasCase, privateNote, proposal, type AtlasMode } from "../curator-retrieval/long-sample";
import { settle } from "../curator-retrieval/sample";
import { harvestHistory } from "../curator-retrieval/retrieval";
import { curatorTick } from "./attach";
import { describe, onRequest } from "./trace";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nde-six-trace-"));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const pair = await buildAgencyPair(dir, 6);
const read = (file: string) => JSON.parse(fs.readFileSync(file, "utf8"));
const script = read(pair.candidate.path).content;
const runtime = vm.runInNewContext(replaceExactOnce(script, "\n})();\n", `
  return { Engine: _NdeV5Orchestrator, Panel: NdeV5PanelUI, trace: curatorLiveSix };
})();\n`, "test:browser"), { console, setTimeout, clearTimeout, AbortController, URL });
const marker = "【旧楼原文 · 仅供编剧核对】";

function fixture(mode: AtlasMode = "title") {
  const src = atlasCase(mode);
  const session = {
    host: { getSTContext: () => ({ chat: src.chat, name1: src.userName }) },
    resolveLiveChatIdentity: () => ({ bindingKey: src.chatBindingKey, isReliable: true,
      groupId: "", charName: src.charName, chatId: src.chatBindingKey }),
    get state() { return src.state; }, apiSettings: {},
  };
  return { src, session, run: () => curatorTick(session, harvestHistory(src), "sys", "test\ntail", "tail") };
}

test("六稿独有取材诊断，真实脚本 POST 与酒馆内置通道均可见，缺少密钥时只报告组装", async () => {
  assert.ok(!deriveAgencyScript(read(pair.control.path), 5).content.includes("data-curator-reference"));
  for (const mode of ["direct", "st_fallback", "invalid", "ambiguous"]) {
    const st = { name1: "薛陶", name2: "海岛天文台", chatId: "local_test", chat: [] as unknown[],
      chatMetadata: {}, extensionSettings: {} };
    const calls: string[] = [];
    const stop = (body: string) => {
      calls.push(body);
      engine.activeControllers.get("brain").abort();
      throw new Error("intercepted");
    };
    const engine = new runtime.Engine({
      getSTContext: () => st,
      fetchImpl: async (_: string, opts: RequestInit) => stop(String(opts.body)),
      generateRaw: async (args: unknown) => {
        calls.push(JSON.stringify(args));
        engine.activeControllers.get("brain").abort();
        return "";
      },
    });
    const src = atlasCase(mode === "ambiguous" ? "changed" : "title", {
      chatBindingKey: engine.resolveLiveChatIdentity().bindingKey, userName: st.name1, charName: st.name2 });
    st.chat = src.chat;
    engine.state = src.state;
    engine.apiSettings.brain = { provider: mode === "st_fallback" ? mode : "openai",
      baseUrl: "https://example.invalid", model: "fixture", proxyMode: "direct", antiRefusalMode: "tool_armor",
      apiKey: mode === "invalid" ? "" : "mock" };
    const panel = Object.create(runtime.Panel.prototype);
    panel.orch = engine;
    const describe = () => runtime.trace.describe(engine);
    assert.match(describe(), /暂无/);
    await engine.runBrain("brain_tick", false);
    const detail = describe();
    assert.equal(calls.length, mode === "invalid" ? 0 : 1, mode);
    assert.match(detail, mode === "invalid" ? /仅见组装/ : /已发起请求，是否采用未知/);
    if (mode !== "invalid") assert.equal(calls[0].includes(marker), mode !== "ambiguous");
    assert.match(detail, mode === "ambiguous" ? /未附旧楼.*不够明确/ : /F3\/S0.*F13\/S0/);
    const html = panel.renderSettingsTelemetry();
    assert.ok(html.includes("data-curator-reference") && html.includes(detail));
    assert.ok(!JSON.stringify(engine.state).includes(detail));
    assert.ok(!engine.exportDiagnosticMarkdown().includes(detail));
    for (const text of [privateNote, proposal, src.chat[13].mes!, st.name1]) assert.ok(!detail.includes(text));
    engine.invalidateActiveGeneration("history_mutated");
    assert.match(describe(), /暂无/);
  }
});

test("只列实际新增楼号，保留选择版本，近轮去重与正文内伪造的楼号都不算", () => {
  const { src, session } = fixture();
  const old = src.chat[13].mes!;
  Object.assign(src.chat[13], { mes: old + "\nF147/S0 自写", swipe_id: 1, swipes: [old, old + "\nF147/S0 自写"] });
  settle(src, "这是什么纸？", "夏衡说，《夜航》的票背可以拿来画家门口的路。", "夏衡递票。", ["夏衡"]);
  settle(src, "没带笔。", "夏衡把《夜航》的铅笔盒整个递过来了。", "夏衡递笔。", ["夏衡"]);
  const ctx = harvestHistory(src);
  const base = ctx.recentTurns.map(t => t.proseExcerpt).join("\n") + "\ntail";
  const prompt = curatorTick(session, ctx, "sys", base, "tail");
  assert.match(prompt, /F147–F148 全文在近轮中/);
  assert.match(describe(session), /F13\/S1/);
  assert.doesNotMatch(describe(session), /F147|F148|F13\/S0/);
});

test("换档、改文、回滚、切换重抽均失效，正常接戏可回看上次，不重用旧请求回执", () => {
  for (const mutate of [
    (s) => { s.chatBindingKey = "another"; }, (s) => { s.chat[10].mes += "。"; },
    (s) => { s.chat.splice(136); }, (s) => { s.chat[13].swipe_id = 1; },
    (s) => { s.chat[13].is_system = true; },
  ] as Array<(s: ReturnType<typeof atlasCase>) => void>) {
    const { src, session, run } = fixture();
    assert.ok(run().includes(marker));
    const ack = onRequest(session)!;
    assert.ok(run().includes(marker));
    ack();
    assert.match(describe(session), /仅见组装/);
    src.chat.push({ is_user: true, mes: "我跟上去。" });
    assert.match(describe(session), /F146/);
    mutate(src);
    assert.match(describe(session), /暂无/);
  }
});

test("旧回答被隐藏或落成修订标记时，不用残片代替改口", () => {
  for (const patch of [{ hidden: true }, { extra: { is_hidden: true } },
    { mes: "请摘录本段。<patch>补丁</patch>" }]) {
    const { src, session } = fixture();
    Object.assign(src.chat[13], patch);
    const prompt = runtime.trace.curatorTick(session, harvestHistory(src), "sys", "test\ntail", "tail");
    assert.equal(prompt, "test\ntail");
    assert.match(runtime.trace.describe(session), /未附旧楼/);
  }
});

test("即使诊断不可用也不阻塞正常取材", () => {
  const { session, run } = fixture();
  const read = session.host.getSTContext;
  let first = true;
  session.host.getSTContext = () => {
    if (first) { first = false; throw new Error("temporary"); }
    return read();
  };
  assert.ok(run().includes(marker));
  assert.match(describe(session), /暂无/);
});
