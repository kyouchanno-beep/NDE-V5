import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { after, test } from "node:test";
import { buildAgencyPair } from "../agency-playtest/build-agency-playtest.mjs";
import { replaceExactOnce } from "../composition-playtest/transforms.mjs";
import { atlasCase, privateNote, proposal } from "../curator-retrieval/long-sample";
import { harvestHistory } from "../curator-retrieval/retrieval";
import { curatorTick } from "./attach";
import { installCurator } from "./install.mjs";

const marker = "【旧楼原文 · 仅供编剧核对】";
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nde-curator-live-"));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const pair = await buildAgencyPair(dir, 5);
const js = JSON.parse(fs.readFileSync(pair.candidate.path, "utf8")).content;
const runtime = vm.runInNewContext(replaceExactOnce(js, "\n})();\n", `
  return { Engine: _NdeV5Orchestrator, buildBrainTickPrompt, buildProviderRequestBody,
    compileAdvisoryCompass, buildSyncPrompt, spec: COMPOSITION_CANDIDATE_SPEC };
})();\n`, "test:browser"), { console, setTimeout, clearTimeout, AbortController, URL });

test("五稿自动 Tick 在工具请求中带回旧提议和改口，不改原局、不重复采集、不追加调用", async () => {
  const st = { name1: "薛陶", name2: "海岛天文台", chatId: "local_test", chat: [] as unknown[],
    chatMetadata: {}, extensionSettings: {} };
  const calls: { messages: { role: string; content?: string }[] }[] = [];
  const engine = new runtime.Engine({
    getSTContext: () => st,
    fetchImpl: async (_: string, options: RequestInit) => {
      calls.push(JSON.parse(String(options.body)));
      engine.activeControllers.get("brain").abort();
      throw new Error("intercepted");
    },
  });
  const src = atlasCase("title", { chatBindingKey: engine.resolveLiveChatIdentity().bindingKey,
    userName: st.name1, charName: st.name2 });
  st.chat = src.chat;
  engine.state = src.state;
  const profile = { provider: "openai", baseUrl: "https://example.invalid", model: "fixture",
    proxyMode: "direct", antiRefusalMode: "tool_armor", apiKey: "mock" };
  engine.apiSettings.brain = profile;
  const harvest = engine.harvestCurrentContext.bind(engine);
  let count = 0;
  engine.harvestCurrentContext = (...args: unknown[]) => { count++; return harvest(...args); };
  const ctx = await harvest(true, true);
  const d0 = () => structuredClone(runtime.compileAdvisoryCompass(engine.state));
  const sync = () => structuredClone(runtime.buildSyncPrompt(ctx, engine.state));
  const before = [d0(), sync()];
  const ordinary = runtime.buildBrainTickPrompt(ctx, engine.state, "", {
    narrativeProfile: engine.getEffectiveNarrativeProfile().profile,
    rhythmProfile: engine.getEffectiveRhythmProfile().profile,
  });
  const control = runtime.buildProviderRequestBody({ profile, ...ordinary, expectJson: false, useArmor: true });
  assert.ok(!ordinary.userPrompt.includes(src.chat[13].mes!));
  await engine.runBrain("brain_tick", false);
  assert.equal(count, 1);
  assert.equal(calls.length, 1);
  const changes = calls[0].messages.filter((m, i) => m.content !== control.messages[i].content);
  assert.deepEqual(changes.map(m => m.role), ["tool"]);
  const task = changes[0].content!;
  assert.equal(task.split(marker).length, 2);
  for (const floor of [3, 11, 13, 14]) assert.ok(task.includes(src.chat[floor].mes!));
  assert.ok(task.indexOf(marker) < task.indexOf(runtime.spec.userTailReplacement));
  for (const text of [privateNote, proposal]) assert.ok(!task.includes(text));
  assert.ok(!task.slice(task.indexOf(marker), task.indexOf(runtime.spec.userTailReplacement)).includes("停航通知"));
  assert.deepEqual([d0(), sync()], before);
  assert.ok(!JSON.stringify(engine.state).includes(marker));
  assert.ok(!js.includes("那就算了，还我吧") && !js.includes(privateNote));
  assert.throws(() => installCurator(js), /锚点/);
});

const seed = atlasCase();
function scenario() {
  const src = structuredClone(seed);
  const ctx = harvestHistory(src);
  const id = { chatId: ctx.chatId, groupId: "", charName: src.charName, bindingKey: src.chatBindingKey, isReliable: true };
  const session = {
    host: { getSTContext: () => ({ chat: src.chat, name1: src.userName }) },
    resolveLiveChatIdentity: () => id, state: src.state, apiSettings: { customStripTags: "" },
  };
  return { src, ctx, id, session, run: () => curatorTick(session, ctx, "sys", "request\ntail", "tail") };
}

test("只引用当前选择的完整问答，老楼编辑后不从旧摘要或备选版本复活", () => {
  const { src, run } = scenario();
  assert.ok(run().includes("别翻模"));
  const old = src.chat[13].mes!;
  src.chat[13].mes = "改由我自己展出。";
  Object.assign(src.chat[13], { swipes: [old, src.chat[13].mes], swipe_id: 1 });
  const result = run();
  assert.ok(result.includes("F13/S1") && result.includes(src.chat[13].mes));
  assert.ok(!result.includes(old));
});

test("暂态重摇、组聊、异档、旧楼断档、非公开材料和挤占预算都逐字回退", () => {
  for (const change of [
    ({ src }) => { Object.assign(src.chat[13], { swipes: ["错版"], swipe_id: 0 }); },
    ({ src }) => { Object.assign(src.chat.at(-1)!, { swipes: ["切换中"] }); },
    ({ src }) => { src.chat.at(-2)!.mes = "这次不进去了"; },
    ({ id }) => { id.groupId = "another"; },
    ({ id }) => { id.bindingKey = "other"; },
    ({ id }) => { id.isReliable = false; },
    ({ src }) => { src.chat[13].is_system = true; },
    ({ src }) => { src.chat[13].mes = "<think>不可引用</think>"; },
    ({ src }) => { src.chat[13].mes = "<summary>旧摘要</summary>"; },
    ({ src }) => { src.chat.splice(12, 2); },
    ({ src }) => { src.state.micro.lastBranchSig = "other"; },
    ({ src, session }) => { src.chat[14].mes = "<story>自定义隐藏</story>"; session.apiSettings.customStripTags = "story"; },
    ({ ctx }) => { ctx.budgets!.totalChars = 40; },
    ({ session }) => { session.host.getSTContext = () => { throw new Error("host unavailable"); }; },
  ] as Array<(s: ReturnType<typeof scenario>) => void>) {
    const item = scenario();
    change(item);
    assert.equal(item.run(), "request\ntail", change.toString());
  }
});
