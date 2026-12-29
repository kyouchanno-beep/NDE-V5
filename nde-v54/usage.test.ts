import {test, type TestContext} from "node:test";
import assert from "node:assert/strict";
import {setImmediate as tick} from "node:timers/promises";
import {METADATA_STATE_KEY, NdeV5Orchestrator, type RuntimeHost} from "./orchestrator";
import type {NdeV5State} from "./types";

const fact = "船家点亮了灯。";
const syncText = JSON.stringify({fact_line:fact, fact_epistemic:"fact", fact_certainty:"confirmed",
  player_stance:"observing", intensity:"calm", scene_shifted:false, next_stage_mode:"live_scene", d0_pick_ids:[]});
const response = (content = syncText) =>
  Response.json({choices:[{finish_reason:"stop", message:{content}}]});

function deferResponse() {
  let resolve!: (r:Response)=>void;
  const promise = new Promise<Response>(f=>{resolve=f;});
  return {promise,resolve};
}

function desk(t: TestContext) {
  const player = {mes:"还有船吗？", is_user:true};
  const data = {chatId:"dock", name1:"旅人", name2:"船家", chatMetadata:{} as Record<string,NdeV5State>,
    chat:[{mes:"雾气散了。"},player,{mes:fact}]};
  const events = new Map<string,(...args:unknown[])=>unknown>();
  const calls: string[] = [];
  const transport = {answer:async (_model:string) => response()};
  const host:RuntimeHost = {
    topWindow:{} as RuntimeHost["topWindow"], getSTContext:()=>data,
    eventOn:(event,handler)=>{events.set(event,handler);}, eventOff:event=>{events.delete(event);},
    fetchImpl:async (_,init)=>{
      const {model} = JSON.parse(String(init?.body));
      calls.push(model);
      return transport.answer(model);
    },
  };
  const o = new NdeV5Orchestrator(host);
  t.after(()=>o.destroy());
  o.loadStateFromChat();
  o.bindTavernEvents();
  o.state.enabled = true;
  Object.assign(o.state.macro,{initialized:true,initializedAtFloor:0,lastBrainFloor:0});
  o.state.micro.lastSyncedFloor = 0;
  o.apiSettings.brainTriggerMode = "manual";
  for (const model of ["sync","brain"] as const) Object.assign(o.apiSettings[model],{
    provider:"openai",baseUrl:"https://example.invalid/v1",model,apiKey:"fixture",proxyMode:"direct",antiRefusalMode:"off"});
  return {o,player,data,transport,calls,host,fire:(id:string,...args:unknown[])=>events.get(id)!(...args)};
}

const opening = "===【后台底牌与后手】===\n船家等人。\n===【当期台前风向与引子】===\n场域气压：安静。\n1. 船家招手。｜适用时机：来客走近。";
for (const stage of ["开卷前检查","自动开卷","自动场记"]) {
  test(stage+"读取世界书时暂停再开启，不续读、不发旧请求，随后仍能手动运行",async t=>{
    t.mock.timers.enable({apis:["setTimeout","Date"],now:100_000});
    const {o,data,host,fire,calls,transport} = desk(t);
    const sync = stage==="自动场记";
    transport.answer = async model=>response(model==="brain"?opening:syncText);
    o.state.macro.initialized = sync;
    o.apiSettings.brainTriggerMode = "auto";
    if (stage==="自动开卷") Object.assign(data,{characterId:0,characters:[{description:"船家"}]});
    const books:string[] = [];
    let release!:()=>void;
    host.getCharWorldbookNames = ()=>({primary:"甲",additional:["乙"]});
    host.getWorldbook = async name=>{
      books.push(name);
      if (books.length===1) await new Promise<void>(resolve=>{release=resolve;});
      return [{name,constant:true,content:"船家夜半在此迎客。".repeat(25)}];
    };
    const received = fire("message_received",2,"normal");
    t.mock.timers.tick(750);
    assert.deepEqual(books,["甲"]);
    o.setEnabled(false);
    o.setEnabled(true);
    release();
    await received;
    await tick();
    t.mock.timers.tick(5000);
    await tick();
    assert.deepEqual(calls,[]);
    assert.deepEqual(books,["甲"]);
    assert.equal(o.busyKind,"");
    assert.match(o.statusBanner,/中止/);
    assert.equal(o.state.usage.recentCallTimestamps.length,0);

    o.setEnabled(false);
    assert.equal(await (sync ? o.runMicroSync(false) : o.runBrain("brain_init",false)),false);
    const manual = sync ? o.runMicroSync(true) : o.runBrain("brain_init",true);
    t.mock.timers.tick(1);
    assert.ok(await manual,o.statusBanner);
    assert.deepEqual(books,["甲","甲","乙"]);
    assert.deepEqual(calls,[sync?"sync":"brain"]);
  });
}

for (const kind of ["sync","brain"]) test(kind+" 已发出后暂停，保留计次，迟到结果不能合入、唤醒或改掉停止提示",async t=>{
  const {o,transport,data,calls} = desk(t);
  o.apiSettings.brainTriggerMode = "auto";
  const sync = kind==="sync";
  o.state.macro.initialized = sync;
  const first = deferResponse();
  transport.answer = ()=>first.promise;
  const run = sync ? o.runMicroSync(false) : o.runBrain("brain_init",false);
  await tick();
  assert.deepEqual(calls,[kind]);
  o.setEnabled(false);
  o.setEnabled(true);
  first.resolve(response(sync?syncText:opening));
  assert.equal(await run,false);
  await tick();
  assert.deepEqual(calls,[kind]);
  const saved = data.chatMetadata[METADATA_STATE_KEY];
  assert.equal(sync?saved.usage.syncCalls:saved.usage.brainCalls,1);
  assert.equal(saved.usage.recentCallTimestamps.length,1);
  assert.equal(saved.macro.initialized,sync);
  assert.equal(saved.micro.lastSyncedFloor,0);
  assert.match((sync?saved.usage.lastSyncStatus:saved.usage.lastBrainStatus) ?? "",/已发起.*中止/);
  assert.match(o.statusBanner,/中止/);
});

test("暂停本聊天不停止独立的圆桌和通道测试",async t=>{
  const {o,transport,calls} = desk(t);
  const first = deferResponse();
  transport.answer = async model=>model==="brain" ? response("船上只有客人。") : first.promise;
  const writers = o.sendWritersRoomMessage("船上还有谁？");
  const probe = o.testApiConnection("sync");
  o.setEnabled(false);
  first.resolve(response('{"ok":true}'));
  await Promise.all([writers,probe]);
  assert.deepEqual(calls,["sync","brain"]);
  assert.match(o.testResultMsg,/成功/);
  assert.equal(o.state.writersRoom.at(-1)?.content,"船上只有客人。");
});

test("发出即计次，停止后不会重复计次或结算，重载仍受限",async t=>{
  const {o,transport,data,calls} = desk(t);
  const pending = deferResponse();
  transport.answer = ()=>pending.promise;
  const run = o.runMicroSync(false);
  await tick();
  const atSend = o.state.usage.syncCalls;
  o.abortActiveTask();
  pending.resolve(response());
  assert.equal(await run,false);
  assert.equal(atSend,1);
  assert.equal(data.chatMetadata[METADATA_STATE_KEY].usage.syncCalls,1);
  o.loadStateFromChat();
  assert.equal(o.state.micro.lastSyncedFloor,0);
  assert.equal(o.state.usage.syncCalls,1);
  assert.equal(o.state.usage.recentCallTimestamps.length,1);
  o.apiSettings.maxCallsPerMinute = 1;
  assert.equal(await o.runMicroSync(false),false);
  assert.deepEqual(calls,["sync"]);
});

test("连续改写七次时第七次限流，旧回包不能污染账本或触发自动重编",async t=>{
  const {o,transport,calls,player} = desk(t);
  o.apiSettings.brainTriggerMode = "auto";
  transport.answer = async ()=>{ player.mes += "我改主意了。"; return response(); };
  for (let i=0;i<7;i++) assert.equal(await o.runMicroSync(false),false);
  assert.equal(o.state.micro.lastSyncedFloor,0);
  assert.equal(o.state.micro.recentFacts.length,0);
  assert.deepEqual(calls,Array(6).fill("sync"));
  assert.equal(o.state.usage.syncCalls,6);
  assert.equal(o.state.usage.brainCalls,0);
  assert.match(o.statusBanner,/6\/6/);
});

test("重编发出后改口，旧结果作废，自动重试不发生",async t=>{
  const {o,player,calls,transport} = desk(t);
  transport.answer = async ()=>{ player.mes += "我还在等人。"; return response("stale-private-data"); };
  assert.equal(await o.runBrain("brain_tick"),false);
  assert.equal(o.state.usage.brainCalls,1);
  assert.equal(o.state.macro.lastBrainFloor,0);
  assert.deepEqual(calls,["brain"]);
  assert.doesNotMatch(o.exportDiagnosticMarkdown(),/stale-private-data/);
  assert.match(o.exportDiagnosticMarkdown(),/作废/);
});

test("未发出的场记和总编剧都不计次，Token 也不变",async t=>{
  const {o,calls} = desk(t);
  o.apiSettings.brain.apiKey = o.apiSettings.sync.apiKey = "";
  const before = structuredClone(o.state.usage);
  assert.equal(await o.runMicroSync(false),false);
  assert.equal(await o.runBrain("brain_tick"),false);
  assert.deepEqual(calls,[]);
  const u = o.state.usage;
  assert.deepEqual([u.syncCalls,u.brainCalls,u.estimatedPromptTokens,u.estimatedCompletionTokens,u.recentCallTimestamps],
    [0,0,before.estimatedPromptTokens,before.estimatedCompletionTokens,[]]);
});

test("代理或工具护甲重试属于同一任务，失败回包也记一次，诊断保留尝试数",async t=>{
  const {o,transport,calls} = desk(t);
  o.apiSettings.brain.antiRefusalMode = "tool_armor";
  transport.answer = async ()=>calls.length===1 ? new Response("unsupported",{status:400}) : response("invalid");
  assert.equal(await o.runBrain("brain_tick"),false);
  assert.deepEqual(calls,["brain","brain"]);
  assert.equal(o.state.usage.brainCalls,1);
  assert.equal(o.state.usage.recentCallTimestamps.length,1);
  assert.match(o.exportDiagnosticMarkdown(),/尝试 2 次/);
});

test("酒馆代发不依赖 usage，已调酒馆但过期的结果也只计一次",async t=>{
  const {o,host,player,calls} = desk(t);
  o.apiSettings.sync.provider = "st_fallback";
  host.generateRaw = async ()=>{ player.mes += "晚些再去。"; return syncText; };
  assert.equal(await o.runMicroSync(false),false);
  assert.deepEqual(calls,[]);
  assert.equal(o.state.usage.syncCalls,1);
  assert.equal(o.state.micro.lastSyncedFloor,0);
});

for (const next of ["other",""]) test("发出后宿主改为"+(next?"另一聊天":"切换过渡态")+"，不得串档",async t=>{
  const {o,transport,data} = desk(t);
  const first = data.chatMetadata;
  transport.answer = async ()=>{ data.chatId=next; data.chatMetadata={}; return response(); };
  assert.equal(await o.runMicroSync(false),false);
  assert.deepEqual(data.chatMetadata,{});
  assert.equal(first[METADATA_STATE_KEY].usage.syncCalls,1);
  assert.equal(first[METADATA_STATE_KEY].micro.lastSyncedFloor,0);
  assert.equal(o.state.micro.recentFacts.length,0);
});

test("清空聊天后旧回包不能复活事实或次数",async t=>{
  const {o,transport} = desk(t);
  transport.answer = async ()=>{o.resetChatState();return response();};
  assert.equal(await o.runMicroSync(false),false);
  assert.equal(o.state.macro.initialized,false);
  assert.equal(o.state.micro.recentFacts.length,0);
  assert.equal(o.state.usage.syncCalls,0);
});

test("总编剧读取异常不会让玩家一直等待，也不记录私密错误内容",async t=>{
  const {o,calls} = desk(t);
  o.harvestCurrentContext = async ()=>{throw new TypeError("private-text");};
  assert.equal(await o.runBrain("brain_tick"),false);
  assert.deepEqual(calls,[]);
  assert.equal(o.busyKind,"");
  assert.match(o.statusBanner,/未请求模型/);
  assert.doesNotMatch(o.statusBanner + o.exportDiagnosticMarkdown(),/private-text/);
});

test("场记有结算，未重编时可区分冷静期和限流",async t=>{
  for (const limit of [1,6]) {
    const {o,calls} = desk(t);
    o.apiSettings.brainTriggerMode="auto";
    o.apiSettings.maxCallsPerMinute=limit;
    o.state.macro.intentionalEmptyBox=limit!==1;
    assert.equal(await o.runMicroSync(false),true);
    await tick();
    assert.deepEqual(calls,["sync"]);
    assert.equal(o.state.micro.lastSyncedFloor,2);
    const summary = o.exportDiagnosticMarkdown().split("## 二、")[0];
    assert.match(summary,limit===1?/限流|熔断/:/冷静/);
  }
});

test("旧楼场记晚到时，不得取消已排队的新楼场记",async t=>{
  t.mock.timers.enable({apis:["setTimeout","Date"],now:100_000});
  const {o,transport,data,fire,calls} = desk(t);
  o.apiSettings.brainTriggerMode="auto";
  const first = deferResponse();
  transport.answer = async ()=>calls.length===1 ? first.promise : response();
  await fire("message_received",2,"normal");
  t.mock.timers.tick(450);
  await tick();
  assert.deepEqual(calls,["sync"]);
  data.chat.push({mes:"我把包递给他。",is_user:true},{mes:"他接了过去。"});
  await fire("message_received",4,"normal");
  first.resolve(response());
  await tick();
  t.mock.timers.tick(450);
  await tick();
  assert.equal(o.state.micro.lastSyncedFloor,4);
  assert.deepEqual(calls,["sync","sync","brain"]);
});

for (const swipe_id of [0,1]) test("已结末楼只隐藏时不回写前楼，显式删楼仍回退 · 末楼页号 "+swipe_id,async t=>{
  t.mock.timers.enable({apis:["setTimeout","Date"],now:100_000});
  const {o,transport,data,fire,calls} = desk(t);
  assert.ok(await o.runMicroSync(false));
  const tail = {mes:"船家解开了缆绳。",swipe_id};
  data.chat.push({mes:"我登船。",is_user:true},tail);
  transport.answer = async ()=>response(JSON.stringify({...JSON.parse(syncText),fact_line:tail.mes}));
  assert.ok(await o.runMicroSync(false));
  const before = structuredClone(o.state.checkpoints);
  assert.deepEqual(before.map(cp=>[cp.floor,cp.micro.recentFacts.map(f=>f.floor)]),[[2,[2]],[4,[2,4]]]);
  Object.assign(tail,swipe_id ? {is_system:true} : {extra:{hidden:true}});
  await fire("message_received",4,"normal");
  t.mock.timers.tick(450);
  await tick();
  assert.equal(o.state.micro.lastSyncedFloor,4);
  assert.deepEqual(calls,["sync","sync"]);
  await fire("generation_started","normal",{},false);
  const manual = o.runMicroSync(true);
  t.mock.timers.tick(1);
  assert.equal(await manual,false);
  assert.deepEqual(calls,["sync","sync"]);
  assert.deepEqual(o.state.checkpoints,before);
  o.loadStateFromChat();
  for (const state of [o.state,data.chatMetadata[METADATA_STATE_KEY]]) {
    assert.equal(state.micro.lastSyncedFloor,4);
    assert.deepEqual(state.checkpoints,before);
  }
  data.chat.splice(3);
  await fire("message_deleted",3);
  assert.equal(o.state.micro.lastSyncedFloor,2);
  assert.deepEqual(o.state.micro.recentFacts.map(f=>f.floor),[2]);
  assert.deepEqual(o.state.checkpoints.map(cp=>cp.floor),[2]);
});

test("被替换的请求晚于新场记返回，不能盖掉新结算的状态说明",async t=>{
  const {o,transport,data,calls} = desk(t);
  const first = deferResponse();
  transport.answer = async ()=>calls.length===1 ? first.promise : response();
  const old = o.runMicroSync(false);
  await tick();
  data.chat.push({mes:"请你先走。",is_user:true},{mes:"船家解开了绳子。"});
  assert.equal(await o.runMicroSync(false),true);
  first.resolve(response("withdrawn"));
  assert.equal(await old,false);
  assert.equal(o.state.usage.syncCalls,2);
  assert.equal(o.state.micro.lastSyncedFloor,4);
  assert.match(o.state.usage.lastSyncStatus ?? "",/F4 · 已结算/);
  assert.doesNotMatch(o.exportDiagnosticMarkdown(),/withdrawn/);
});

test("限流只挡住当前重编，下一轮窗口空出后可继续，未额外补发",async t=>{
  t.mock.timers.enable({apis:["Date"],now:100_000});
  const {o,data,calls} = desk(t);
  o.apiSettings.brainTriggerMode="auto";
  o.state.usage.recentCallTimestamps = Array(5).fill(Date.now());
  assert.equal(await o.runMicroSync(false),true);
  await tick();
  assert.deepEqual(calls,["sync"]);
  assert.match(o.state.usage.lastBrainStatus ?? "",/6\/6/);
  t.mock.timers.tick(61_000);
  data.chat.push({mes:"可以走了。",is_user:true},{mes:"船离开了港口。"});
  assert.equal(await o.runMicroSync(false),true);
  await tick();
  assert.deepEqual(calls,["sync","sync","brain"]);
  assert.equal(o.state.micro.lastSyncedFloor,4);
  assert.equal(o.state.usage.brainCalls,1);
});

test("总编剧准备期间切到新聊天，不发旧请求，也不写入新聊天",async t=>{
  const {o,data,calls} = desk(t);
  const harvest = o.harvestCurrentContext.bind(o);
  o.harvestCurrentContext = async (...args)=>{
    const ctx = await harvest(...args);
    data.chatId="different";
    data.chatMetadata={};
    return ctx;
  };
  assert.equal(await o.runBrain("brain_tick"),false);
  assert.equal(calls.length,0);
  assert.deepEqual(data.chatMetadata,{});
  assert.equal(o.state.usage.brainCalls,0);
});
