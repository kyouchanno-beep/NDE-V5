import assert from "node:assert/strict";
import { after, test } from "node:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import vm from "node:vm";
import { context, merge } from "../agency-playtest/test-support";
import { probeBrowserScript } from "../agency-playtest/build-agency-playtest.mjs";
import { replaceExactOnce } from "../composition-playtest/transforms.mjs";
import { buildFourteen, deriveFourteen } from "./build.mjs";
import type { HarvestedContext, NdeV5State } from "../../nde-v5/types";

const out = mkdtempSync(join(tmpdir(), "nde-fourteen-"));
after(() => rmSync(out, { recursive: true, force: true }));
const files = await buildFourteen(out);
function load(path: string) {
  const pack = JSON.parse(readFileSync(path, "utf8"));
  const src = replaceExactOnce(pack.content, "\n})();\n",
    "\nreturn {Engine:_NdeV5Orchestrator,saveFloorCheckpoint,rollbackToFloor,reconcileLoadedChatState,adoptDirectedDraftState,formatFunnelBoardSummary};\n})();\n", "test");
  const api = vm.runInNewContext(src, { console, setTimeout, clearTimeout, AbortController, URL, Response, Headers },
    {timeout:5000});
  return { pack, rt: probeBrowserScript(pack.content), api };
}
const pairs = [[load(files.thirteen),load(files.fourteen)], [load(files.thirteenAtlas),load(files.fourteenAtlas)]];
type Runtime = ReturnType<typeof probeBrowserScript>;
type Ctx = HarvestedContext & { replyInputFloors: number[] };
const bio = "轮渡快停航了，镇台要办一场告别会。";
const offer = "台长托阿遥上台，隔着布听汽笛猜船。";
const other = "修船工带着旧螺旋桨找人搭手。";
const secret = "台长私下想把录音送去参赛。";
const first = "上台就免了。我只想学她在雾里怎么认出父亲的船。";
const second = "不能去驾驶室就去桥底听吧。我自己蒙上眼。";
const turn = "阿遥推掉了台长的表演邀约。";
const change = "到了老桥底下，远处汽笛响了，阿遥先看了一眼苏乐。";
const next = "阿遥把自己也蒙上了。两人第一次都看不见船。她把两枚写着船名的铜牌各放一头，等船靠岸再看谁赢。";
const branch = "我想问她租船的事，谁还肯跑夜班？";
const envelope = (cue:string, directive = "") => [
  "===【导演便签】===", "卷名：末班渡轮", "潮汐：涨潮发酵", "当前主调：临别游戏",
  "===【后台底牌与后手】===", "①【题材底色与红线】：小镇。", "②【远景主轴与长期关系】：老朋友。",
  "③【当前中观一幕与选定局面】：等船进港。", "④【各方力场、热账与演化条件】：" + secret,
  "⑤【休眠闲笔仓】：无。", directive,
  "===【当期台前风向与引子】===", "场域气压：码头人多。", "关系与分寸：彼此熟识。",
  "1. " + cue + "｜适用时机：船尚未靠岸｜角色当下态度：阿遥爱和熟人打赌。",
  "2. " + other + "｜适用时机：傍晚收工｜角色当下态度：修船工急着回家。",
].filter(Boolean).join("\n");
const init = (rt:Runtime) => merge(rt,rt.createDefaultState("fixture::test"),envelope(offer),6) as NdeV5State;
const delivery = (rt:Runtime,s:NdeV5State) => rt.compileAdvisoryCompass(s,{d0MaxPlotSparks:2});
function scene(floor:number,user:string,prose:string,prev?:Ctx):Ctx {
  const c = context(user,prose,bio,floor);
  return {...c,replyInputFloors:user ? [floor-1] : [],recentTurns:[...prev?.recentTurns??[],...c.recentTurns]};
}
const a = scene(8,first,turn), b = scene(10,second,change,a);
function settle(rt:Runtime,s:NdeV5State,c:Ctx,stance?:string,values:object={},opts:object={}) {
  const request = rt.buildSyncPrompt(c,s);
  const checked = rt.validateAndSanitizeSyncResult({
    fact_line:c.latestAssistantTurn!.proseExcerpt, fact_involved:["苏乐","阿遥"],fact_epistemic:"fact",
    fact_certainty:"confirmed",scene_shifted:true,player_stance:stance,consumed_spark_ids:[],
    intensity:"calm",next_stage_mode:"live_scene",d0_pick_ids:[],...values,
  },{knownSparkIds:s.macro.sparks.map(x=>x.id)});
  assert.ok(checked.ok,checked.reason);
  return rt.applySyncResult(s,checked.value,c.lastFloor,0,5,{
    replyInputFloors:c.replyInputFloors,hasReplyInputText:Boolean(c.latestUserText.trim()),
    hasExplicitDirectorNote:c.hasExplicitDirectorNote,reviewedChoice:request.reviewedChoice,...opts,
  }).state as NdeV5State;
}
const start = (rt:Runtime) => settle(rt,init(rt),a,"starting");
const link = (rt:Runtime) => settle(rt,start(rt),b,"F7");
const c=scene(12,branch,"阿遥正和修船工商量价钱。",b);
const d=scene(14,"我回到桥上，还想听出那一声。","阿遥自己也闭上了眼。",c);
const e=scene(16,"船租得起，换我去问船夫。","船夫正在等客。",d);
const ids = (rt:Runtime,s:NdeV5State,t:Ctx) => rt.buildSyncPrompt(t,s).reviewedChoice?.anchors.map(
  (x:{refs:number[]}) => "F"+x.refs[0]).join();
const tick = (rt:Runtime,s:NdeV5State,t:Ctx) => rt.buildBrainTickPrompt(t,s).userPrompt;
const funnel = (s:NdeV5State) => structuredClone(s.macro.funnel);

test("普通与绘卷均由十三稿派生，脚本独立、默认关闭，不打包试写素材",()=>{
  for(const [base,trial] of pairs) {
    assert.notEqual(base.pack.id,trial.pack.id);
    assert.equal(trial.pack.enabled,false);
    assert.deepEqual(base.pack.button,trial.pack.button);
    assert.equal(trial.pack.content.includes("curatorLiveSix.recordAtlas(this);"),trial===pairs[1][1]);
    for(const m of [offer,first,next,secret]) assert.ok(!trial.pack.content.includes(m));
    assert.throws(()=>deriveFourteen(trial.pack),/十三稿/);
    assert.throws(()=>deriveFourteen({...base.pack,content:base.pack.content.replace("var playerFocus =","var typo =")}),/漂移/);
  }
});

test("十三稿的笼统接续不再自动升级。只能指向本次展示的玩家选择，手段和地点可以变",()=>{
  for(const [{rt:old},{rt}] of pairs){
    const s=start(rt);
    assert.equal(s.macro.funnel?.mode,"candidate");
    assert.equal(settle(old,start(old),b,"investing").macro.funnel?.mode,"converged");
    for(const tag of [undefined,"observing","investing","F8","F9","F99","F07","F7,F9","F7 foo"])
      assert.deepEqual(funnel(settle(rt,s,b,tag)),funnel(s),tag);
    const req=rt.buildSyncPrompt(b,s);
    assert.ok(req.systemPrompt.includes('"player_stance": "starting|observing|withdrawing|uninvolved|F7"'));
    assert.ok(req.userPrompt.includes(first)&&!req.userPrompt.includes(secret));
    assert.equal(ids(rt,s,b),"F7");
    const linked=link(rt);
    assert.equal(linked.macro.funnel?.mode,"converged");
    assert.ok(tick(rt,linked,b).includes("F7 → F9"));
    assert.equal(linked.micro.pendingConvergePierce,false);
    assert.equal(linked.micro.topologyDriftFloor,10);
    assert.ok(!JSON.stringify(linked.macro.funnel).includes(first));
  }
});

test("同一人另起一件事，之后可以来回。刚开始的线也能暂时放下，明确退出则不再举荐",()=>{
  for(const [,{rt,api}] of pairs){
    const s=settle(rt,link(rt),c,"starting");
    assert.equal(s.macro.funnel?.mode,"candidate");
    assert.equal(ids(rt,s,d),"F11,F9");
    const saved=api.saveFloorCheckpoint(s,12);
    const loaded=api.reconcileLoadedChatState(saved,saved.chatBindingKey,12).state;
    const back=settle(rt,loaded,d,"F9");
    assert.equal(back.macro.funnel?.mode,"converged");
    const prompt=tick(rt,back,d);
    assert.ok(prompt.includes("F9 → F13")&&prompt.includes("【这次选择以后】"));
    assert.ok(prompt.includes("暂时搁下的玩家选择见 F11"));
    assert.equal(ids(rt,back,e),"F9,F13,F11");
    const again=settle(rt,back,e,"F11");
    assert.ok(tick(rt,again,e).includes("F11 → F15"));
    const no=settle(rt,s,d,"withdrawing");
    assert.equal(no.macro.funnel?.mode,"spread");
    assert.equal(ids(rt,no,e),"F9");
    assert.deepEqual(funnel(settle(rt,no,e,"F11")),funnel(no));
    const off=settle(rt,link(rt),c,"withdrawing");
    assert.equal(ids(rt,off,d),"");
    assert.ok(tick(rt,off,c).includes("核准拒绝范围"));
  }
});

test("只承认直接对照的一对。起点出了取材窗口，不能用剩下的一次冒充持续兴趣",()=>{
  for(const [,{rt,api}] of pairs){
    const s=link(rt), short={...c,recentTurns:c.recentTurns.filter(t=>t.floor>7)};
    assert.equal(ids(rt,s,short),"F9");
    const unproved=settle(rt,s,short,"F7");
    assert.deepEqual(funnel(unproved),funnel(s));
    assert.ok(!tick(rt,unproved,short).includes("【这次选择以后】"));
    const near=settle(rt,s,short,"f9");
    assert.ok(tick(rt,near,short).includes("F9 → F11"));
    assert.ok(!tick(rt,near,c).includes("F7 → F11"));
    assert.ok(api.formatFunnelBoardSummary(near.macro.funnel).detail.includes("F9 → F11"));
    assert.ok(tick(rt,settle(rt,s,c,"F7"),c).includes("F7 → F11"));
    const waiting=settle(rt,s,c,"observing");
    assert.ok(tick(rt,waiting,c).includes("别催玩家回头"));
    assert.ok(!tick(rt,merge(rt,waiting,envelope(next),12),c).includes("【这次选择以后】"));
  }
});

test("不从旁白、截断、缺项、重复、越界、导演说明、别档或上次请求中借证据",()=>{
  for(const [,{rt,api}] of pairs){
    const s=start(rt), request=rt.buildSyncPrompt(b,s).reviewedChoice;
    for(const bad of [scene(10,second,change),{...b,recentTurns:[...b.recentTurns,a.recentTurns[0]]},
      {...b,recentTurns:b.recentTurns.map(t=>t.floor===7?{...t,wasTruncated:true}:t)},
      {...b,recentTurns:b.recentTurns.map(t=>t.floor===7?{...t,role:"assistant" as const}:t)}]){
      assert.equal(ids(rt,s,bad),"");
      assert.deepEqual(funnel(settle(rt,s,bad,"F7")),funnel(s));
    }
    for(const opts of [{replyInputFloors:[]},{replyInputFloors:[7,9]},{replyInputFloors:undefined},
      {reviewedChoice:{...request,binding:"another"}},{reviewedChoice:{...request,floor:11}},
      {hasReplyInputText:false},{hasExplicitDirectorNote:true},{reviewedChoice:undefined}]){
      assert.deepEqual(funnel(settle(rt,s,b,"F7",{},opts)),funnel(s));
    }
    const saved=api.saveFloorCheckpoint(s,8);
    const stored=api.saveFloorCheckpoint(settle(rt,saved,b,"F7"),10);
    for(const back of [api.rollbackToFloor(stored,8).state,api.reconcileLoadedChatState(stored,"fork::chat",8).state]){
      assert.deepEqual(funnel(back),funnel(s));
      const alt=scene(10,branch,other,a);
      const pivot=settle(rt,back,alt,"starting");
      assert.equal(pivot.macro.funnel?.mode,"candidate");
      const later=scene(12,"问船夫要几成押金。","他在算账。",alt);
      assert.deepEqual(funnel(settle(rt,pivot,later,"F7",{},{reviewedChoice:request})),funnel(pivot));
      assert.ok(!rt.buildSyncPrompt(later,pivot).userPrompt.includes(second));
    }
  }
});

test("人物行动和玩家可插手的时机同时进建档、重编与工具请求。条件性后手、投入证据不进台前",()=>{
  for(const [,{rt}] of pairs){
    const s=link(rt);
    for(const p of [rt.buildBrainInitPrompt(a,rt.createDefaultState("fixture::test")), rt.buildBrainTickPrompt(b,s)]){
      for(const provider of ["openai","gemini","anthropic"]) for(const useArmor of [false,true]){
        const body=rt.buildProviderRequestBody({profile:{provider,model:"offline"},...p,expectJson:false,useArmor});
        const text=JSON.stringify(body);
        for(const item of ["换个办法","哪一刻","各自喜欢其中哪一段","把仍取决于玩家的事留给现场","眼前的机会错过"])
          assert.ok(text.includes(item),item);
        assert.equal(!!body.tools,useArmor);
      }
    }
    const planned=merge(rt,s,envelope("[L1] "+next),10);
    const out=delivery(rt,planned);
    assert.ok(out.d0Text.includes(next));
    for(const bit of [secret,first,second,"F7","F9","【这次选择以后】",other]) assert.ok(!out.d0Text.includes(bit),bit);
    for(const vote of ["starting","withdrawing"]){
      const changed=settle(rt,planned,c,vote);
      assert.equal(changed.macro.sparks.find(sp=>sp.onstage_spark===next)?.status,vote==="withdrawing"?"expired":"available");
      assert.equal(changed.macro.sparks.find(sp=>sp.onstage_spark===other)?.status,"available");
    }
    const otherPlan=merge(rt,init(rt),envelope(offer,"- [聚焦状态] 收束｜晚会｜台长想好了。"),6);
    assert.equal(otherPlan.macro.funnel.mode,"spread");
  }
});

test("暂时换事保留原机会。回头能重新拿到，真正抽身只退属于它的纵深卡",()=>{
  for(const [,{rt}] of pairs){
    const planned=merge(rt,link(rt),envelope("[L1] "+next),10);
    const firstId=planned.macro.sparks[0].id;
    const held=settle(rt,planned,c,"starting");
    assert.ok(!delivery(rt,held).d0Text.includes(next));
    assert.equal(held.macro.sparks.find(sp=>sp.id===firstId)?.status,"available");
    const reopened=settle(rt,held,d,"F9",{next_stage_mode:"play_picks",d0_pick_ids:["+"+firstId]});
    assert.ok(delivery(rt,reopened).d0Text.includes(next));
    assert.ok(tick(rt,reopened,d).includes("F9 → F13"));
    const close=settle(rt,reopened,e,"withdrawing");
    assert.equal(close.macro.sparks.find(sp=>sp.id===firstId)?.status,"expired");
    assert.equal(close.macro.sparks.find(sp=>sp.onstage_spark===other)?.status,"available");
  }
});

test("圆桌仍照授权翻拍，不把选定的编剧方案算成玩家投入",()=>{
  for(const [,{rt,api}] of pairs){
    const s=api.adoptDirectedDraftState(init(rt),{id:"RADIO",title:"去录音",beats:[
      {goal:"台长借来设备",onstageCue:"借来设备"},{goal:"调音",onstageCue:"阿遥试音"}]},6,"WR");
    const req=rt.buildSyncPrompt(a,s);
    assert.equal(req.reviewedChoice,undefined);
    assert.ok(req.systemPrompt.includes("investing|observing|withdrawing|uninvolved"));
    const t=settle(rt,s,a,"F7",{directed_step:{action:"completed"},scene_shifted:false,next_stage_mode:"play_picks"});
    assert.equal(t.macro.funnel?.directed?.currentBeatIndex,1);
    assert.equal(t.macro.funnel?.mode,"directed");
    assert.equal(delivery(rt,t).stageMode,"directed_beat");
  }
});
test("实际宿主从多条独立玩家楼取材。场记不能伪造楼号、借未来输入、把连续正文变成同意",async()=>{
  for(const [,{api,rt}] of pairs) {
    const u=(mes:string)=>({is_user:true,mes});
    const a=(mes:string)=>({is_user:false,mes});
    const part1="不用替我去敲门。", part2="给我留着院门的钥匙就行。";
    const part3="我把一把伞搭在门上，免得他回来挨淋。";
    const future="未来输入不属这次结算";
    const chat=[a("雨天。"),u(part1),{...a("系统楼"),is_system:true},u(part2),a("守门人把钥匙留下。")];
    const host={chatId:"rain",name1:"苏乐",name2:"旁白",chat,chatMetadata:{},extensionSettings:{}};
    const sent:string[]=[];
    const e=new api.Engine({topWindow:{},getSTContext:()=>host,
      fetchImpl:async(_url:string,opt:RequestInit)=>{
        const req=JSON.parse(String(opt.body));
        assert.equal(req.model,"offline");
        const turn=sent.push(req.messages.find((m:{role:string})=>m.role==="user").content);
        const content=JSON.stringify({
          fact_line:"守门人坐在门房。",replyInputFloors:[999],reviewedChoice:"forged",
          fact_epistemic:"fact",fact_certainty:"confirmed",intensity:"calm",scene_shifted:true,
          player_stance:turn===1?"starting":"F1",next_stage_mode:"live_scene",
          consumed_spark_ids:[],d0_pick_ids:[],
        });
        return Response.json({choices:[{finish_reason:"stop",message:{content}}]});
      },
    });
    e.loadStateFromChat();
    Object.assign(e.apiSettings.sync,{model:"offline",baseUrl:"https://example.invalid",apiKey:"offline",
      provider:"openai",antiRefusalMode:"off",proxyMode:"direct"});
    e.runBrain=async()=>false;
    e.state.macro.initialized=true;
    e.state.macro.lastBrainFloor=0;
    e.state.micro.lastSyncedFloor=0;
    assert.ok(await e.runMicroSync(true),e.statusBanner);
    assert.equal(e.state.macro.funnel.mode,"candidate");
    chat.push(u(part3),a("远处有人招手。"),u(future));
    assert.ok(await e.runMicroSync(true),e.statusBanner);
    assert.equal(e.state.macro.funnel.mode,"converged");
    assert.ok(sent[1].includes(part1)&&sent[1].includes(part2)&&sent[1].includes(part3));
    assert.ok(!sent[1].includes(future)&&!sent[1].includes("系统楼"));
    const cv=e.state.macro.funnel.converged;
    assert.deepEqual(Array.from(cv.choice.origin),[1,3]);
    assert.deepEqual(Array.from(cv.choice.latest),[5]);
    chat.pop();
    chat.push(a("对方收了伞，替苏乐答应留宿。"));
    assert.ok(await e.runMicroSync(true),e.statusBanner);
    assert.equal(e.state.macro.funnel.converged.lastActiveFloor,6);
    assert.equal(sent.length,3);
    assert.ok(!sent[2].includes("【先前玩家输入"));
    const text=JSON.stringify(e.state.macro.funnel)+delivery(rt,e.state).d0Text;
    for(const bit of [part1,part2,part3,future,"forged","999"]) assert.ok(!text.includes(bit));
  }
});
