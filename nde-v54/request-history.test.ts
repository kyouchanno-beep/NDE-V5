import {test, type TestContext} from "node:test";
import assert from "node:assert/strict";
import {NdeV5Orchestrator, type RuntimeHost} from "./orchestrator";
import type {RawChatMessage} from "./harvester";

function table(t:TestContext, end=104, start=89) {
  const chat: RawChatMessage[] = Array.from({length:end+1},(_,i)=>({
    mes:i%2?"我只托付Q"+i+"号包裹。":"船家点亮A"+i+"号灯笼。",
    is_user:!!(i%2),swipe_id:0,is_system:i<start
  }));
  const data={chatId:"dock", name1:"旅人",name2:"船家",chat,chatMetadata:{},extensionSettings:{}};
  const sent:string[]=[];
  const sync={fact_line:"船家亮灯。",fact_epistemic:"fact",fact_certainty:"confirmed",player_stance:"observing",
    intensity:"calm",scene_shifted:false,next_stage_mode:"live_scene",d0_pick_ids:[],
    recovered_facts:[100,102].map(floor=>({floor,fact:"船家点亮A"+floor+"号灯笼。"}))};
  const transport={change:()=>{}};
  const host:RuntimeHost={topWindow:{} as RuntimeHost["topWindow"],getSTContext:()=>data,
    fetchImpl:async (_,init)=>{
      const body=JSON.parse(String(init?.body));
      sent.push(body.messages.map((v:any)=>v.content).join("\n"));
      transport.change();
      return Response.json({choices:[{finish_reason:"stop",message:{content:JSON.stringify(sync)}}]});
    }};
  const o=new NdeV5Orchestrator(host);
  t.after(()=>o.destroy());
  o.loadStateFromChat();o.state.enabled=true;
  Object.assign(o.state.macro,{initialized:true,initializedAtFloor:2,lastBrainFloor:98,intentionalEmptyBox:true});
  o.state.micro.lastSyncedFloor=98;
  o.apiSettings.brainTriggerMode="manual";o.apiSettings.brainContextTokenBudget=64000;
  for(const model of ["sync","brain"] as const)Object.assign(o.apiSettings[model],{
    provider:"openai",model,baseUrl:"https://example.invalid/v1",proxyMode:"direct",apiKey:"offline",antiRefusalMode:"off"});
  return {o,chat,data,sent,transport};
}

test("滚动隐藏无关旧轮，场记只发一次，正常补核并推进",async t=>{
  const {o,chat,sent,transport}=table(t);
  transport.change=()=>{chat[89].is_system=chat[90].is_system=true};
  await o.runMicroSync(false);
  assert.equal(o.state.micro.lastSyncedFloor,104);
  assert.equal(o.state.micro.turnsSinceBrain,1);
  assert.equal(sent.length,1);
  assert.deepEqual(o.state.micro.recentFacts.map(f=>f.floor),[100,102,104]);
});

test("分隔楼隐藏不串轮，其他隐藏标记也不能把玩家原话送出",async t=>{
  const {o,chat,sent}=table(t);
  chat[102].is_system=true;
  await o.runMicroSync(false);
  assert.equal(sent.length,1);
  assert.doesNotMatch(sent[0],/Q101/);
  assert.match(sent[0],/Q103/);
  const a=table(t);
  a.chat[103].extra={hidden:true};
  await a.o.runMicroSync(false);
  assert.doesNotMatch(a.sent.join(""),/Q103/);
});
test("补核正文改写、换页、当轮隐藏、旧楼改口均作废，无自动补发",async t=>{
  for(const [n,patch] of [[100,{mes:"不再亮灯。"}],[102,{swipe_id:1}],[103,{is_system:true}],[101,{mes:"我不托运了。"}],[104,{mes:"没有亮灯。"}]] as const){
    const {o,chat,sent,transport}=table(t);
    transport.change=()=>Object.assign(chat[n],patch);
    await o.runMicroSync(false);
    assert.equal(o.state.micro.lastSyncedFloor,98);
    assert.equal(o.state.micro.recentFacts.length,0);
    assert.equal(sent.length,1);
    assert.match(o.exportDiagnosticMarkdown(),new RegExp("F"+n+" [^，]+.*作废"));
  }
});

test("补核分楼提供前两次原话，保持本轮独立且不多发请求",async t=>{
  const {o,sent}=table(t);
  await o.runMicroSync(false);
  assert.equal(sent.length,1);
  const idx=sent[0].lastIndexOf("【本轮玩家输入】");
  const prior=sent[0].slice(0,idx),now=sent[0].slice(idx);
  assert.ok(prior.includes("F99") && prior.includes("我只托付Q99号包裹。"));
  assert.ok(prior.includes("F101") && prior.includes("我只托付Q101号包裹。"));
  assert.match(now,/Q103/);
  assert.doesNotMatch(now,/Q99|Q101/);
});
test("折叠块的按钮不是历史摘要，保留真正的楼层摘要",async t=>{
  const {o,chat}=table(t);
  chat[104].mes+="<details open><summary>按钮</summary>内容</details><wave_summary>船到了</wave_summary>";
  const s=await o.exportEvalSnapshot();
  assert.ok(s.ok);
  assert.ok(JSON.stringify(s).includes("船到了"));
  assert.ok(!JSON.stringify(s).includes("按钮"));
});

test("用量页诊断区分采到的楼层、发出的原话与未补核缺口，畸形鉴权行不落盘",async t=>{
  const {o,chat}=table(t);
  chat[100].is_system=true;
  await o.runMicroSync(false);
  const report=o.exportDiagnosticMarkdown().split("## 二")[0];
  assert.match(report,/未覆盖.*F100/);
  assert.match(report,/本轮原话 F103/);
  assert.doesNotMatch(report,/Q103/);
  const second=table(t);
  second.o.apiSettings.sync.customHeaders="Authorization Bearer LOCAL_TEST_ONLY";
  await second.o.runMicroSync(false);
  assert.equal(second.sent.length,0);
  assert.doesNotMatch(second.o.exportDiagnosticMarkdown()+JSON.stringify(second.data.chatMetadata),/LOCAL_TEST_ONLY/);
});
test("重编在途中隐藏旧输入或待回末楼，保持旧编排",async t=>{
  for(const n of [101,105]){
    const {o,chat,transport,sent}=table(t,105);
    transport.change=()=>{chat[n].is_system=true};
    await o.runBrain("brain_tick",true);
    assert.equal(sent.length,1);
    assert.equal(o.state.macro.lastBrainFloor,98);
    assert.match(o.exportDiagnosticMarkdown(),new RegExp("F"+n+" 可见性变化"));
  }
});

test("过长补核原话整条省略，未拆半句、未触发额外任务",async t=>{
  const {o,chat,sent}=table(t);
  chat[99].mes="我答应了"+"甲".repeat(1300)+"这件事，但不是另一件事。";
  await o.runMicroSync(false);
  assert.equal(sent.length,1);
  assert.ok(!sent[0].includes("我答应了") && sent[0].includes("Q101"));
  assert.match(o.exportDiagnosticMarkdown(),/补核缺原话 F100/);
});

test("前文被折叠到补核边界时，能分清完整输入和截断的连续发言",async t=>{
  const {o,sent}=table(t,104,99);
  await o.runMicroSync(false);
  assert.ok(sent[0].includes("Q99") && sent[0].includes("Q101") && sent[0].includes("Q103"));
  const b=table(t,104,99);
  b.chat[98].is_user=true;
  await b.o.runMicroSync(false);
  assert.ok(!b.sent[0].includes("Q99") && b.sent[0].includes("Q101"));
});
test("未参与结算的中段楼单独隐藏，不能冒充滚动移出窗口",async t=>{
  const {o,chat,transport}=table(t,104,0);
  transport.change=()=>{chat[89].is_system=chat[90].is_system=true};
  await o.runMicroSync(false);
  assert.equal(o.state.micro.lastSyncedFloor,98);
});

test("主聊天过去隐藏的原话不随场记或总编剧请求发送", async t => {
  const {o, chat, sent} = table(t, 104, 91);
  chat[89].mes = "PRIVATE_SENTINEL_F89";
  chat[90].mes = "PRIVATE_SENTINEL_F90";
  await o.runMicroSync(false);
  await o.runBrain("brain_tick", true);
  assert.equal(sent.length, 2);
  for (const text of sent) {
    assert.doesNotMatch(text, /PRIVATE_SENTINEL/);
    assert.match(text, /Q103/);
  }
});
