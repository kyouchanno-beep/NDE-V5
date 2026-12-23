import assert from "node:assert/strict";
import test from "node:test";
import type { RawChatMessage } from "./harvester";
import { NdeV5Orchestrator } from "./orchestrator";

const user = (mes: string) => ({ is_user: true, mes });
const reply = (mes: string) => ({ is_user: false, mes });

// Exercise live harvesting, request construction and same-floor settlement.
// Only the transport is stubbed; no model or network is used.
function fixture(chat: RawChatMessage[]) {
  const live = { chatId: "sync-floor", name1: "旅人", name2: "旁白", chat, chatMetadata: {} };
  const requests: string[] = [];
  const engine = new NdeV5Orchestrator({
    topWindow: {} as Window & Record<string, any>,
    getSTContext: () => live,
    eventOn: () => {},
    fetchImpl: async (_url, init) => {
      const { messages } = JSON.parse(String(init?.body));
      requests.push(messages.find((m: { role: string }) => m.role === "user").content);
      const content = JSON.stringify({
        fact_line: "交谈继续。", intensity: "calm", next_stage_mode: "climax_blank",
        consumed_spark_ids: [], d0_pick_ids: [],
      });
      return Response.json({ choices: [{ finish_reason: "stop", message: { content } }] });
    },
  });
  engine.loadStateFromChat();
  engine.updateApiSettings({
    ...engine.apiSettings,
    sync: { ...engine.apiSettings.sync, apiKey: "offline", model: "mock-sync" },
  });
  engine.state.macro.initialized = true;
  engine.state.macro.lastBrainFloor = 0;
  engine.state.micro.lastSyncedFloor = 0;
  return {
    engine,
    async settle(floor: number) {
      const before = requests.length;
      assert.equal(await engine.runMicroSync(true), true);
      assert.equal(engine.state.micro.lastSyncedFloor, floor);
      assert.equal(requests.length, before + 1);
      return requests[before];
    },
  };
}

test("Sync 重跑只结算目标正文之前的玩家输入，待回复的同意与导演指令保留给下轮", async () => {
  const pending = "我同意。<<<转到码头>>>";
  const { engine, settle } = fixture([
    reply("客船靠岸。"), user("我想先看报价。"), reply("船家递来价目表。"), user(pending),
  ]);
  const wire = await settle(2);
  assert.ok(wire.includes("【本轮玩家输入】我想先看报价。"));
  assert.ok(!wire.includes(pending));
  const scoped = await engine.harvestCurrentContext(false, false, "", { scopeUserToReply: true });
  assert.equal(scoped.hasExplicitDirectorNote, false);
  const ordinary = await engine.harvestCurrentContext();
  assert.equal(ordinary.latestUserText, pending);
  assert.equal(ordinary.hasExplicitDirectorNote, true);
});

test("连续正文不重复借用旧授权，前一楼仍能补记", async () => {
  const { settle } = fixture([
    reply("到了谢幕时间。"), user("我同意。"), reply("演员们谢幕。"), reply("经理提议再演一场。"),
  ]);
  const wire = await settle(3);
  assert.ok(wire.includes("演员们谢幕。") && wire.includes("经理提议再演一场。"));
  assert.ok(wire.includes("【本轮玩家输入】无"));
  assert.ok(!wire.includes("我同意。"));
});

test("同楼 Continue 沿用原来连续的玩家消息，忽略系统楼，保留实际导演指令", async () => {
  const chat = [
    reply("门开了。"), user("我留下。<<<先不转场>>>"),
    { is_system: true, mes: "系统通知" }, user("我等到日落。"), reply("风停了。"),
  ];
  const { engine, settle } = fixture(chat);
  const original = await settle(4);
  chat[4].mes += "灯火亮了。";
  const continued = await settle(4);
  for (const wire of [original, continued]) {
    assert.ok(wire.includes("【本轮玩家输入】我留下。<<<先不转场>>>\n我等到日落。"));
    assert.ok(!wire.includes("系统通知"));
  }
  assert.ok(continued.includes("风停了。灯火亮了。"));
  const scoped = await engine.harvestCurrentContext(false, false, "", { scopeUserToReply: true });
  assert.equal(scoped.hasExplicitDirectorNote, true);
});
