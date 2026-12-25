import assert from "node:assert/strict";
import { after, test } from "node:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import vm from "node:vm";
import { context, merge } from "../agency-playtest/test-support";
import { probeBrowserScript } from "../agency-playtest/build-agency-playtest.mjs";
import { replaceExactOnce } from "../composition-playtest/transforms.mjs";
import { buildThirteen, deriveThirteen } from "./build.mjs";
import type { HarvestedContext, NdeV5State } from "../../nde-v5/types";

const out = mkdtempSync(join(tmpdir(), "nde-thirteen-"));
after(() => rmSync(out, { recursive: true, force: true }));
const files = await buildThirteen(out);
function load(path: string) {
  const pack = JSON.parse(readFileSync(path, "utf8"));
  const src = replaceExactOnce(pack.content, "\n})();\n",
    "\nreturn {Engine:_NdeV5Orchestrator,saveFloorCheckpoint,rollbackToFloor,reconcileLoadedChatState,adoptDirectedDraftState,formatFunnelBoardSummary};\n})();\n", "test");
  const api = vm.runInNewContext(src, { console, setTimeout, clearTimeout, AbortController, URL, Response, Headers },
    {timeout:5000});
  return { pack, rt: probeBrowserScript(pack.content), api };
}
const pairs = [[load(files.integrated),load(files.thirteen)], [load(files.integratedAtlas),load(files.thirteenAtlas)]];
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
const observe = (rt:Runtime,s=init(rt)) => settle(rt,s,a,"starting",{
  consumed_spark_ids:[s.macro.sparks[0].id],improv_seed:"台长准备给晚会请赞助。"
});
const follow = (rt:Runtime,s=observe(rt)) => settle(rt,s,b,"investing");

test("固守十二稿整合对照，普通与绘卷脚本独立、默认关闭、无试写素材",()=>{
  for(const [base,trial] of pairs) {
    assert.notEqual(base.pack.id,trial.pack.id);
    assert.equal(trial.pack.enabled,false);
    assert.deepEqual(base.pack.button,trial.pack.button);
    assert.equal(trial.pack.content.includes("curatorLiveSix.recordAtlas(this);"),trial===pairs[1][1]);
    for(const m of [offer,first,next,secret]) assert.ok(!trial.pack.content.includes(m));
    assert.throws(()=>deriveThirteen(trial.pack),/十二稿/);
    assert.throws(()=>deriveThirteen({...base.pack,content:base.pack.content.replace("const syncStaleBoxHint =","const other =")}),/漂移/);
  }
});

test("前提变了照撤风向。已核销的表演和新冒出的赞助都不能盖过本人另选的玩法",()=>{
  for(const [{rt:old},{rt,api}] of pairs) {
    const s=init(rt);
    const before=observe(old,s), chosen=observe(rt,s);
    assert.equal(before.macro.funnel?.mode,"spread");
    assert.equal(chosen.macro.funnel?.mode,"candidate");
    assert.deepEqual(Array.from(chosen.macro.funnel!.candidate!.sourceSparkIds),[]);
    assert.equal(chosen.micro.topologyDriftFloor,8);
    // From ten onward a stale location and a withdrawn box are independent.
    assert.equal(chosen.micro.staleOnstageDirection,false);
    assert.ok(!delivery(rt,chosen).d0Text.includes("码头人多"));
    assert.equal(chosen.macro.sparks.find(sp=>sp.id===s.macro.sparks[0].id)?.status,"consumed");
    assert.equal(JSON.stringify(delivery(rt,chosen)),JSON.stringify(delivery(old,before)));
    assert.ok(!JSON.stringify(chosen.macro.funnel).includes(first));
    const tick=rt.buildBrainTickPrompt(a,chosen).userPrompt;
    assert.ok(tick.includes("只见这一次选择") && !tick.includes("【这次选择以后】"));
    const q=rt.buildSyncPrompt(b,chosen);
    assert.ok(q.userPrompt.includes("先前玩家输入") && q.userPrompt.includes(first));
    assert.ok(q.userPrompt.indexOf(first)<q.userPrompt.indexOf("【本轮正文原文】"));
    assert.ok(q.userPrompt.endsWith("请仅返回严格合法 JSON："));
    assert.ok(!q.userPrompt.includes(secret));
    const linked=follow(rt,chosen);
    assert.equal(linked.macro.funnel?.mode,"converged");
    assert.equal(linked.micro.topologyDriftFloor,10);
    assert.equal(linked.micro.pendingConvergePierce,false);
    assert.equal(delivery(rt,linked).stageMode,"live_scene");
    assert.ok(!api.formatFunnelBoardSummary(linked.macro.funnel).detail.includes("2 盒"));
    const req=rt.buildBrainTickPrompt(b,linked);
    assert.ok(req.systemPrompt.includes("顺着玩家接起的事") && req.systemPrompt.includes("比设想中更早出手"));
    assert.ok(req.userPrompt.includes("F7 → F9") && req.userPrompt.includes("【这次选择以后】"));
    for(const t of [first,second]) assert.equal(req.userPrompt.split(t).length,2);
    // A hand-authored Brain reply exercises real tool parsing and stage selection.
    const planned=merge(rt,linked,envelope("[L1] "+next),10);
    const stage=delivery(rt,planned);
    assert.ok(stage.d0Text.includes(next));
    for(const text of [first,second,secret,other,"F7","先前玩家输入","【这次选择以后】"]) assert.ok(!stage.d0Text.includes(text),text);
    assert.equal(planned.macro.funnel.mode,"converged");
    assert.ok(rt.buildSyncPrompt(scene(12,branch,"去茶楼。",b),planned).userPrompt.includes(first));
  }
});

test("让路或旁观不表决，换人换场仍可接续。同一人另起一件事则重新观察，保留平行机会",()=>{
  for(const [,{rt}] of pairs){
    const focused=follow(rt);
    const ride=merge(rt,focused,envelope("[L1] "+next),10);
    const c=scene(12,branch,"阿遥和修船工去拿价目表。",b);
    const d=scene(14,"我不看铜牌，先把自己猜的写在她手心。","两人各有答案。",c);
    for(const stance of ["observing","uninvolved",undefined,"bad_value"]){
      const paused=settle(rt,ride,c,stance,{consumed_spark_ids:[ride.macro.sparks[0].id],improv_seed:branch});
      assert.equal(paused.macro.funnel?.converged?.lastActiveFloor,10);
      const tick=rt.buildBrainTickPrompt(c,paused).userPrompt;
      assert.ok(tick.includes("别催玩家回头") && !tick.includes("【这次选择以后】"));
      const again=settle(rt,paused,d,"investing");
      assert.equal(again.macro.funnel?.converged?.lastActiveFloor,14);
      assert.ok(rt.buildBrainTickPrompt(d,again).userPrompt.includes("F7 → F13"));
    }
    const changed=settle(rt,ride,c,"starting");
    assert.equal(changed.macro.funnel?.candidate?.originFloor,12);
    assert.equal(changed.macro.funnel?.converged,null);
    const pending=rt.buildBrainTickPrompt(c,changed).userPrompt;
    assert.ok(pending.includes("上次接续见 F9") && pending.includes("不算拒绝"));
    const withdrawn=settle(rt,ride,scene(12,"不玩了，回家。","阿遥收起铜牌。",b),"withdrawing");
    assert.equal(withdrawn.macro.funnel?.mode,"spread");
    assert.ok(rt.buildBrainTickPrompt(c,withdrawn).userPrompt.includes("核准拒绝范围"));
    for(const end of [changed,withdrawn]){
      assert.equal(end.macro.sparks.find(s=>s.onstage_spark.includes(next))?.status,"expired");
      assert.equal(end.macro.sparks.find(s=>s.onstage_spark.includes(other))?.status,"available");
      assert.ok(!delivery(rt,end).d0Text.includes(next));
    }
  }
});

test("地点不变也要独立证据。合演、无本人输入、导演说明、未核旧档或缺失的来源不产生新投入",()=>{
  for(const [,{rt}] of pairs){
    const s=init(rt), cand=observe(rt,s);
    const npc={scene_shifted:false,consumed_spark_ids:[s.macro.sparks[0].id],improv_seed:turn};
    for(const stance of [undefined,"investing","observing","uninvolved","withdrawing"]){
      assert.equal(settle(rt,s,a,stance,npc).macro.funnel?.mode,"spread");
    }
    for(const opts of [{replyInputFloors:[]},{replyInputFloors:undefined},{replyInputFloors:[50]},
      {replyInputFloors:[7,7]},{hasReplyInputText:false},{hasExplicitDirectorNote:true}]){
      assert.equal(settle(rt,s,a,"starting",npc,opts).macro.funnel?.mode,"spread");
      assert.equal(settle(rt,cand,b,"investing",npc,opts).macro.funnel?.mode,"candidate");
    }
    const same=settle(rt,cand,a,"investing");
    assert.equal(same.macro.funnel?.mode,"candidate");
    for(const bad of [scene(10,second,change), {...b,recentTurns:b.recentTurns.map(t=>t.floor===7?{...t,wasTruncated:true}:t)},
      {...b,recentTurns:b.recentTurns.map(t=>t.floor===7?{...t,role:"assistant" as const}:t)}]){
      const req=rt.buildSyncPrompt(bad,cand);
      assert.ok(!req.userPrompt.includes("【先前玩家输入"));
      assert.equal(settle(rt,cand,bad,"investing").macro.funnel?.mode,"candidate");
    }
    const again=settle(rt,cand,b,"investing",{scene_shifted:false,next_stage_mode:"climax_blank"});
    assert.equal(again.macro.funnel?.mode,"converged");
    assert.equal(again.micro.pendingConvergePierce,false);
    assert.equal(delivery(rt,again).selectedSparkIds.length,0);
    const muted=settle(rt,s,a,"starting",{fact_epistemic:"belief",fact_certainty:"uncertain",fact_line:"旁人猜她想登台。"});
    assert.ok(!JSON.stringify(muted.macro.funnel).includes("登台"));
  }
});

test("重编不能自选玩家兴趣。分支回档只引用本分支看得到的选择，前一次的场记答复不能升级新方向",()=>{
  for(const [,{rt,api}] of pairs){
    const s=init(rt);
    const old=merge(rt,s,envelope(offer,"- [聚焦状态] 收束｜晚会｜台长想好了。"),6);
    assert.equal(old.macro.funnel.mode,"spread");
    const saved=api.saveFloorCheckpoint(observe(rt,s),8);
    const stored=api.saveFloorCheckpoint(follow(rt,saved),10);
    const again=api.reconcileLoadedChatState(stored,stored.chatBindingKey,10).state;
    assert.ok(rt.buildBrainTickPrompt(b,again).userPrompt.includes("F7 → F9"));
    for(const back of [api.rollbackToFloor(stored,8).state,api.reconcileLoadedChatState(stored,"fork::chat",8).state]){
      assert.equal(back.macro.funnel.mode,"candidate");
      assert.ok(!JSON.stringify(back.macro.funnel).includes("F9"));
      const alt=scene(10,branch,"阿遥正在修船。",a);
      const changed=settle(rt,back,alt,"starting");
      const other=scene(12,"我问押金。","她摇摇头。",alt);
      const req=rt.buildSyncPrompt(other,changed);
      assert.ok(req.userPrompt.includes(branch) && !req.userPrompt.includes(second));
      const stale={reviewedChoice:rt.buildSyncPrompt(b,saved).reviewedChoice};
      assert.equal(settle(rt,changed,other,"investing",{},stale).macro.funnel?.mode,"candidate");
      const early={reviewedChoice:rt.buildSyncPrompt(a,s).reviewedChoice};
      assert.equal(settle(rt,changed,other,"starting",{},early).macro.funnel?.candidate?.originFloor,10);
      assert.equal(settle(rt,changed,other,"investing").macro.funnel?.mode,"converged");
    }
  }
});

test("圆桌照旧按授权翻拍，临时兴趣不改其范围",()=>{
  for(const [{rt:old},{rt,api}] of pairs){
    const s=api.adoptDirectedDraftState(init(rt),{id:"RADIO",title:"去录音",beats:[
      {goal:"台长借来设备",onstageCue:"借来设备"},{goal:"调音",onstageCue:"阿遥试音"}]},6,"WR");
    assert.equal(s.macro.funnel.mode,"directed");
    assert.ok(!rt.buildSyncPrompt(a,s).systemPrompt.includes("starting"));
    for (const mode of ["live_scene", "play_picks"]) for(const scene_shifted of [true,false]) {
      const raw={directed_step:{action:"completed"},next_stage_mode:mode,scene_shifted};
      const after=settle(rt,s,a,"starting",raw);
      const prior=settle(old,s,a,undefined,raw);
      assert.equal(after.macro.funnel?.directed?.currentBeatIndex,1);
      assert.equal(after.macro.funnel?.mode,"directed");
      assert.equal(JSON.stringify(delivery(rt,after)),JSON.stringify(delivery(old,prior)));
      if(!scene_shifted && mode==="play_picks") assert.equal(delivery(rt,after).stageMode,"directed_beat");
    }
  }
});

test("有些乐趣就在等人赴约。接续后短暂停一下，下一次自然重编仍能考虑已经挣得的后果",()=>{
  for(const [,{rt}] of pairs){
    const c=scene(12,"我坐下来听雨。","阿遥自己去找铜牌。",b);
    const watching=settle(rt,follow(rt),c,"observing");
    assert.equal(watching.macro.funnel?.converged?.lastActiveFloor,10);
    const prompt=rt.buildBrainTickPrompt(c,watching);
    assert.ok(prompt.userPrompt.includes("F7 → F9") && !prompt.userPrompt.includes("→ F11"));
    assert.ok(prompt.userPrompt.includes("【这次选择以后】") && prompt.userPrompt.includes("别催玩家回头"));
    for(const provider of ["openai","gemini","anthropic"]){
      for(const useArmor of [false,true]){
        const wire=rt.buildProviderRequestBody({profile:{provider,model:"offline"},...prompt,expectJson:false,useArmor});
        const request=JSON.stringify(wire);
        for(const bit of ["F7 → F9","若玩家当初没这样做",first,second]) assert.ok(request.includes(bit),bit);
        assert.equal(!!wire.tools,useArmor);
      }
    }
    const refreshed=merge(rt,watching,envelope(next),12);
    assert.ok(!rt.buildBrainTickPrompt(c,refreshed).userPrompt.includes("【这次选择以后】"));
    const unknown=settle(rt,init(rt),a);
    assert.equal(unknown.macro.funnel?.mode,"spread");
    const nudge=rt.buildBrainTickPrompt(a,unknown).userPrompt;
    assert.ok(nudge.includes("未确认持续方向。回看玩家输入 F7"));
    assert.ok(!nudge.includes("【这次选择以后】"));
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
          player_stance:turn===1?"starting":"investing",next_stage_mode:"live_scene",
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
