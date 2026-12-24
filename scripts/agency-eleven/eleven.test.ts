import assert from "node:assert/strict";
import { after, test } from "node:test";
import vm from "node:vm";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { probeBrowserScript } from "../agency-playtest/build-agency-playtest.mjs";
import { replaceExactOnce } from "../composition-playtest/transforms.mjs";
import { context, merge } from "../agency-playtest/test-support";
import { buildEleven, deriveEleven, elevenSpec, elevenAtlasSpec } from "./build.mjs";
import { eleventhTail } from "./arrangement.mjs";
import type { NdeV5State } from "../../nde-v5/types";

const dir = mkdtempSync(join(tmpdir(), "nde-eleven-"));
after(() => rmSync(dir, {recursive: true, force: true}));
const files = await buildEleven(dir);
const read = (file: string) => JSON.parse(readFileSync(file, "utf8"));
const pack = read(files.elevenAtlas), previous = read(files.tenAtlas);
const rt = probeBrowserScript(pack.content), old = probeBrowserScript(previous.content);
const api = vm.runInNewContext(replaceExactOnce(pack.content, "\n})();\n",
  "\n  return { Engine:_NdeV5Orchestrator, saveFloorCheckpoint, rollbackToFloor, adoptDirectedDraftState };\n})();\n",
  "eleven-test"), { console, setTimeout, clearTimeout, AbortController, URL, Headers, Response }, {timeout: 5000});

// Independent, handwritten fixtures. Nothing here tests a model's taste.
const key = "fixture::test";
const bio = "镇上的无声电影和现场伴奏。放映师老徐能用手摇机倒片。";
const secret = "琴师想借这场试出老徐的听力还剩多少。";
const opportunity = "琴师把车站新闻片弹成了一场生离死别。老徐偏把刚开走的火车倒摇回了站台，琴声还没收。";
const stance = "老徐乐意跟琴师斗法，手摇机的快慢也归他管。";
const parallel = "散场后有人来认领一把贴着布花的雨伞。";
const earlier = "当学徒时老徐从不许我把机器倒着摇。";
const choice = "我在末排学了一声汽笛。";
const changed = "老徐放开了摇柄，琴师的和弦悬了一阵，竟在等末排下一声发车。";
const next = "琴师拿末排那声汽笛作了曲子的开头，老徐要跟上她就得听台下的拍子。";
const limit = "乐手和放映师都听到了汽笛，各自想把对方带跑。";
const hand = (main: string, why: string) =>
  `1. ${main}｜适用时机：短片还在放｜角色当下态度：${why}`;
function draft(cards: string, history = "", scene = "一场即兴伴奏。") {
  return `===【导演便签】===
卷名：站台
潮汐：涨潮发酵
当前主调：斗法
===【后台底牌与后手】===
①【题材底色与红线】：街坊消遣。
②【远景主轴与长期关系】：${history || "初次到访。"}
③【当前中观一幕与选定局面】：${scene}
④【各方力场、热账与演化条件】：${secret}
⑤【休眠闲笔仓】：无。
===【当期台前风向与引子】===
场域气压：银幕下有琴声。
关系与分寸：乐手们是熟人。
${cards || "- 暂无新切口"}`;
}
function start(runtime = rt, history = ""): NdeV5State {
  const cards = hand(opportunity, stance) + "\n2. " + parallel + "｜适用时机：散场后｜角色当下态度：等人归还。";
  return merge(runtime, runtime.createDefaultState(key), draft(cards, history), 6);
}
function settle(state: NdeV5State, fields: object, floor = 8, options: object = {replyInputFloors:[floor-1]}, runtime = rt) {
  const checked = runtime.validateAndSanitizeSyncResult({fact_line: changed, ...fields},
    {knownSparkIds: state.macro.sparks.map(sp => sp.id)});
  assert.ok(checked.ok, checked.reason);
  return runtime.applySyncResult(state, checked.value, floor, 0, 4, options).state as NdeV5State;
}
const compile = (s: NdeV5State, runtime = rt) => runtime.compileAdvisoryCompass(s,{d0MaxPlotSparks:2});
const playing = (s: NdeV5State) => ({
  next_stage_mode:"play_picks", d0_pick_ids:[s.macro.sparks[0].id],
  in_progress_spark_ids:[s.macro.sparks[0].id],
});
const ctx = (floor = 8) => context(choice, changed, bio, floor);

test("两份独立包沿用十稿的宿主与工具封装，模板漂移即停", () => {
  for (const [p, base, spec] of [[pack, previous, elevenAtlasSpec], [read(files.eleven), read(files.ten), elevenSpec]]) {
    const engine = probeBrowserScript(p.content);
    assert.equal(engine.spec.id, spec.id);
    assert.equal(p.enabled, false);
    assert.notEqual(p.id, base.id);
    assert.deepEqual(p.button, base.button);
    assert.equal(p.content.includes("curatorLiveSix.recordAtlas(this);"), p === pack);
    for (const text of [opportunity, secret, parallel, "最新公开进展："]) assert.ok(!p.content.includes(text));
    assert.throws(() => deriveEleven(p));
    assert.throws(() => deriveEleven({...base,content:base.content.replace("const contBody = cleanProgress ?", "const contBody = false ?")}), /漂移/);
    for (const entry of ["buildBrainInitPrompt", "buildBrainTickPrompt"] as const) {
      for (const rejected of [false, true]) {
        const state = entry === "buildBrainInitPrompt" ? engine.createDefaultState(key) : start(engine);
        if (rejected) {
          state.macro.pendingRejectedReplan = true;
          state.macro.rejectedDrafts = [{summary:"散场",reason:"太早",floor:6,timestamp:1}];
        }
        const msg = engine.buildProviderRequestBody({
          profile:{provider:"openai",model:"fixture"}, ...engine[entry](ctx(),state),
          expectJson:false, useArmor:true,
        });
        const text = msg.messages.find((m:{role:string})=>m.role==="tool").content;
        for (const part of [eleventhTail, "若只这么接，会错过什么", "他照自己的意思去办",
          "只收到首选", "实际走到哪儿", "另想", "能放手", "场记、摘要和正文", "⑤【休眠闲笔仓】",
          "[F7 user] 【玩家输入】", "【正文实演·前接F7】"]) assert.ok(text.includes(part),part);
        assert.equal(text.split(choice).length, 2);
        assert.ok(msg.messages.at(-1).content.includes("可独立阅读的互动剧情草稿"));
        assert.equal(msg.tool_choice.function.name, "nde_deliver_result");
        if (rejected) assert.ok(!text.includes(opportunity));
      }
    }
  }
});

test("初遇即可亲历二人斗法，故交能另外看懂，玩家的临场做法可改变他们的下一次合作", () => {
  for (const history of ["", earlier]) {
    const state = start(rt, history);
    const first = compile(state);
    assert.equal(first.selectedSparkIds.length, 1);
    assert.ok(first.d0CuesText.includes(opportunity) && first.d0CuesText.includes(stance));
    for (const part of [secret, earlier, parallel, choice, next]) assert.ok(!first.d0Text.includes(part),part);
    const id = state.macro.sparks[0].id;
    const played = settle(rt.incrementShownSparks(state,[id],8),{
      consumed_spark_ids:[id], next_stage_mode:"live_scene", d0_pick_ids:[], player_stance:"investing",
    });
    const quiet = compile(played);
    assert.equal(quiet.stageMode,"live_scene");
    for (const text of [opportunity, parallel, secret]) assert.ok(!quiet.d0Text.includes(text), text);
    const tick = rt.buildBrainTickPrompt(ctx(),played).userPrompt;
    for (const text of [choice,changed,"旧做法已退场·仅原案",stance]) assert.ok(tick.includes(text),text);
    assert.equal(tick.includes(earlier),Boolean(history));
    const recomposed = merge(rt, played, draft(hand(next,limit), history, changed),8);
    const stage = compile(recomposed);
    assert.ok(stage.d0CuesText.includes(next) && stage.d0CuesText.includes(limit));
    for (const text of [secret, earlier, opportunity, parallel]) assert.ok(!stage.d0Text.includes(text),text);
    const done = merge(rt,played,draft("",history,"散场了。"),8);
    assert.equal(compile(done).selectedSparkIds.length,0);
  }
});

test("故意喂错重大承诺，十稿可随整句事实复读，十一稿续演保留公开分寸，不转发场记和旧卡副本", () => {
  const fact = "琴师把车站新闻片弹成生离死别，老徐把火车倒摇回站台，苏乐答应抵押自己的钢琴给戏院。";
  const hidden = "个人备忘只供核查。";
  const prior = start(old);
  const after = settle(prior,{...playing(prior),fact_line:fact,fact_involved:["老徐","琴师"]},
    8,{replyInputFloors:[7]},old);
  assert.ok(compile(after,old).d0Text.includes(fact));
  const initial = start();
  const updated = settle(initial,{...playing(initial),fact_line:fact,fact_evidence:hidden,fact_involved:["老徐","琴师"]});
  assert.equal(updated.macro.sparks[0].inProgressSummary,undefined);
  for (const state of [after, updated]) {
    const row=state.micro.recentFacts.at(-1)!;
    assert.equal(row.fact,fact);
    const stage = compile(state);
    assert.ok(stage.d0CuesText.includes(stance));
    for (const text of [fact, hidden, opportunity, secret, "抵押"]) assert.ok(!stage.d0Text.includes(text),text);
    const tick=rt.buildBrainTickPrompt(ctx(),state).userPrompt;
    assert.ok(tick.includes("玩家输入另见F7·不作授权") && tick.includes(fact));
    assert.ok(!tick.includes("场记进展："+fact));
    const sync=rt.buildSyncPrompt(ctx(10),state).userPrompt;
    assert.ok(sync.includes(fact) && !sync.includes('"lastProgress"'));
    const rows:{content:string;should_scan:boolean}[]=[];
    const engine=new api.Engine({
      getSTContext:()=>({chat:[],name1:"甲",chatMetadata:{},extensionSettings:{}}),
      injectPrompts:(p:typeof rows)=>rows.push(...p),
    });
    engine.state=state;
    engine.apiSettings.d0WorldbookScan=true;
    engine.syncBridgeToTavern(false,{latestUserInput:"我还在听。"});
    assert.deepEqual(rows.map(r=>r.should_scan),[false,true]);
    assert.ok(rows[1].content.includes(stance));
    for(const r of rows) for(const text of [hidden,"抵押",secret,"玩家输入另见"]) assert.ok(!r.content.includes(text),text);
  }
});

test("同一现场，普通合演、明确委托和只问另一件事的依据保持独立，宿主用当前玩家楼，不认模型自报楼号", async () => {
  const u = (mes:string) => ({is_user:true,mes});
  const a = (mes:string) => ({is_user:false,mes});
  const side = "我想知道哪一场人少。";
  const ask = "明天几点开门？";
  const go = "你替我订明晚的票，别的先不定。";
  const line = "苏乐坐下。售票员给苏乐留了票。";
  const future = "未来楼才改口。";
  for (const [dialog, floors, expected] of [
    [[u("我先坐坐。"),a("苏乐坐下。")],[1],"我先坐坐。"],
    [[u(go),a(line)],[1],go],
    [[u(ask),a(line),u(future)],[1],ask],
    [[u(ask),{...a("系统消息"),is_system:true},u(side),a(line)],[1,3],ask+"\n"+side],
    [[u(go),a("等我查一查。"),a(line)],[],""],
    [[u("   "),a(line)],[1],""],
  ] as const) {
    const chat=[a("开场。"),...dialog];
    const live={chatId:"eleven-live",name1:"苏乐",name2:"旁白",chat,chatMetadata:{},extensionSettings:{}};
    const prompts:string[]=[];
    const engine=new api.Engine({
      topWindow:{},getSTContext:()=>live,eventOn:()=>{},
      fetchImpl: async (_url:string, init:RequestInit) => {
        const {messages}=JSON.parse(String(init.body));
        prompts.push(messages.find((m:{role:string})=>m.role==="user").content);
        const content=JSON.stringify({fact_line:line, fact_epistemic:"fact",fact_certainty:"confirmed",
          replyInputFloors:[888],player_stance:"investing",intensity:"calm",next_stage_mode:"live_scene",
          d0_pick_ids:[],consumed_spark_ids:[]});
        return Response.json({choices:[{finish_reason:"stop",message:{content}}]});
      },
    });
    engine.loadStateFromChat();
    engine.updateApiSettings({...engine.apiSettings,sync:{...engine.apiSettings.sync,apiKey:"fixture",model:"offline"}});
    engine.state.macro.initialized=true;
    engine.state.macro.lastBrainFloor=0;
    engine.state.micro.lastSyncedFloor=0;
    engine.runBrain=async()=>false;
    assert.ok(await engine.runMicroSync(true),engine.statusBanner);
    assert.equal(prompts.length,1);
    const prompt=prompts[0];
    const pos=prompt.lastIndexOf("【本轮玩家输入】");
    assert.ok(pos > prompt.lastIndexOf("【本轮正文原文】"));
    const end=prompt.slice(pos);
    assert.ok(end.includes(expected || "未见可用的新输入"));
    if (expected !== go) assert.ok(!end.includes(go));
    for (const text of [future,"系统消息"]) assert.ok(!prompt.includes(text));
    const row=engine.state.micro.recentFacts.at(-1);
    assert.deepEqual(Array.from(row.replyInputFloors),floors);
    assert.equal(row.fact,line);
    for (const text of [ask,go,side,future]) {
      assert.ok(!JSON.stringify(row).includes(text));
      assert.ok(!compile(engine.state).d0Text.includes(text));
    }
    const captured=await engine.harvestCurrentContext(false,false,"",{skipTagDetection:true});
    const body=rt.buildBrainTickPrompt(captured,engine.state).userPrompt;
    const label=floors.length ? "玩家输入另见"+floors.map(n=>"F"+n).join("、") : "无本轮玩家输入";
    assert.ok(body.includes(label+"·不作授权"));
    for (const f of floors) {
      assert.ok(body.includes("[F"+f+" user] 【玩家输入】\n"+chat[f].mes.trim()));
    }
    if (!floors.length) assert.ok(body.includes("[F3 assistant] 【正文实演·近轮未见本次的新输入】"));
    if (expected===ask) assert.ok(body.includes("[F2 assistant] 【正文实演·前接F1】"));
    if (expected===go) assert.ok(body.includes(go));
    if (expected.includes(side)) assert.ok(body.includes("【正文实演·前接F1、F3】"));
  }
});

test("无人新增输入时，不靠正文自创的投入升焦或撤回既有授权。仍结算进展、换场和明确圆桌委托", () => {
  const state=start();
  const active = {...playing(state),player_stance:"investing",fact_line:opportunity, fact_involved:["老徐","琴师"]};
  const a=settle(state,active);
  assert.equal(a.macro.funnel?.mode,"candidate");
  for (const opts of [{replyInputFloors:[]},{replyInputFloors:[9],hasReplyInputText:false}]) {
    const no=settle(state,active,10,opts);
    assert.equal(no.macro.funnel?.mode,"spread");
    assert.equal(no.macro.sparks[0].inProgress,true);
    for (const player_stance of ["investing","withdrawing"]) {
      const b=settle(a,{...active,player_stance},10,opts);
      assert.equal(b.macro.funnel?.mode,"candidate");
      assert.equal(b.macro.funnel?.candidate?.engagedTurns,a.macro.funnel?.candidate?.engagedTurns);
      assert.equal(b.micro.recentFacts.at(-1)?.floor,10);
    }
    const left=settle(a,{scene_shifted:true,expired_spark_ids:[a.macro.sparks[0].id]},10,opts);
    assert.equal(left.macro.funnel?.mode,"spread");
    assert.equal(left.macro.sparks.find(sp=>sp.id===a.macro.sparks[0].id)?.status,"expired");
    assert.equal(left.macro.sparks.find(sp=>sp.onstage_spark===parallel)?.status,"available");
  }
  const real=settle(a,active,10,{replyInputFloors:[9],hasReplyInputText:true});
  assert.equal(real.macro.funnel?.mode,"converged");
  const legacy=settle(a,active,10,{});
  assert.equal(legacy.macro.funnel?.mode,real.macro.funnel?.mode);
  const directed=api.adoptDirectedDraftState(state,{
    id:"MOVIE",title:"代订票",beats:[
      {goal:"售票员核对场次",onstageCue:"核对晚场时间"},
      {goal:"代订晚场",onstageCue:"替客人留一张晚场票"},
    ],
  },6,"WR_1");
  const result=settle(directed,{fact_line:"场次已核对。",directed_step:{action:"completed"},
    player_stance:"withdrawing",next_stage_mode:"play_picks"},8,{replyInputFloors:[]});
  assert.equal(result.macro.funnel?.directed?.currentBeatIndex,1);
  assert.equal(compile(result).stageMode,"directed_beat");
  assert.ok(compile(result).d0Text.includes("替客人留一张晚场票"));
  const withdrawn=settle(directed,{player_stance:"withdrawing",directed_step:{action:"completed"}});
  assert.notEqual(compile(withdrawn).stageMode,"directed_beat");
});

test("近期正文与玩家输入分源，节选或缺楼不借历史记录补成授权，回滚撤去新分支", () => {
  const state = start();
  const saved=api.saveFloorCheckpoint(state,6);
  const s=settle(state,{...playing(state),fact_line:changed});
  const source=ctx();
  const [u,reply]=source.recentTurns;
  source.recentTurns=[
    {...reply,floor:3,proseExcerpt:"新闻片开映。"},
    {...u,floor:4,proseExcerpt:"我在后排。",wasTruncated:true},
    {...u,floor:6,proseExcerpt:choice},
    {...reply,floor:7,wasTruncated:true},
    {...reply,floor:8,proseExcerpt:"胶片卡住了。"},
  ];
  for (const entry of ["buildBrainInitPrompt","buildBrainTickPrompt"] as const) {
    const text=rt[entry](source,s).userPrompt;
    assert.ok(text.includes("[F7 assistant] 【正文实演·节选·前接F4·节选、F6】"));
    assert.ok(text.includes("[F8 assistant] 【正文实演·近轮未见本次的新输入】"));
    assert.equal(text.split(choice).length,2);
  }
  const stored=api.saveFloorCheckpoint({...s,checkpoints:saved.checkpoints,cpVaults:saved.cpVaults},8);
  const restored=api.rollbackToFloor(stored,6).state;
  assert.ok(!restored.micro.recentFacts.some((r:{floor:number})=>r.floor===8));
  assert.ok(!compile(restored).d0Text.includes("进行中承接"));
});


test("普通切口、微痕和留白均不读取预设文字判权限，沿用宿主原有分寸和场记调度", () => {
  const initial = start();
  const trace = "放映窗上那道儿时刻下的记号。";
  const id = "TR_6_1";
  initial.macro.sparks.push({...initial.macro.sparks[0],sourceType:"trace",id,shownCount:0,
    onstage_spark:trace,characterStance:"",lastShownFloor:0});
  const a=settle(initial,{next_stage_mode:"play_picks",d0_pick_ids:[initial.macro.sparks[0].id,id]});
  const b=settle(initial,{next_stage_mode:"live_scene",d0_pick_ids:[]});
  const c=settle(initial,{next_stage_mode:"climax_blank",d0_pick_ids:[]});
  assert.equal(compile(a).stagedTraceId,id);
  assert.ok(compile(a).d0Text.includes(trace));
  assert.equal(compile(b).stageMode,"live_scene");
  assert.equal(compile(c).selectedSparkIds.length,0);
  for(const state of [initial,a,b,c]) {
    const guide=compile(state).d0Text;
    for(const pre of ["允许普通合演。","主角的一切言行都由玩家写。",""]) {
      // Compare the exact NDE contribution beside the host's own instruction.
      // The host preset never enters this compiler. No simulated model verdict.
      const host={chat:[],name1:"甲",chatMetadata:{},extensionSettings:{},preset:pre};
      const rows:{content:string;should_scan:boolean}[]=[];
      const engine=new api.Engine({getSTContext:()=>host,injectPrompts:(p:typeof rows)=>rows.push(...p)});
      engine.state=structuredClone(state);
      engine.apiSettings.d0WorldbookScan=true;
      engine.syncBridgeToTavern(false,{latestUserInput:"我坐下来。"});
      const text=rows.map(r=>r.content).join("\n");
      if(pre) assert.ok(!text.includes(pre));
      for(const value of [secret,choice, "绝不替玩家做决定或代写台词","玩家同意代演"]) {
        assert.ok(!guide.includes(value) && !text.includes(value),value);
      }
      if (state!==c) assert.ok(text.includes("合演依原有授权"));
      if (state===b || state===c) assert.ok(!text.includes(opportunity) && !text.includes(trace));
    }
  }
});


test("工具壳最后的提醒、工具说明与字段分工一致，普通输出与其他任务不挪用草稿协议", () => {
  for (const provider of ["openai","gemini","anthropic"]) {
    const profile={provider,model:"fixture"};
    const prompt=rt.buildBrainTickPrompt(ctx(),start());
    const opts={profile,...prompt,expectJson:false,useArmor:true};
    const req=rt.buildProviderRequestBody(opts);
    const raw=JSON.stringify(req);
    const tool=req.tools[0].functionDeclarations?.[0] ?? req.tools[0].function ?? req.tools[0];
    const schema=tool.parameters ?? tool.input_schema;
    assert.equal(tool.name,"nde_deliver_result");
    assert.deepEqual([...schema.required],["analysis","result"]);
    assert.ok(tool.description.includes("可独立阅读的互动剧情草稿"));
    assert.ok(schema.properties.analysis.description.includes("写人物如何行动"));
    assert.ok(schema.properties.result.description.includes("===【导演便签】==="));
    for (const part of ["compositionDraft","简明推演","幕后推演手记","手记》的自由构思"]) assert.ok(!raw.includes(part));
    const plain=rt.buildProviderRequestBody({...opts,useArmor:false});
    assert.ok(!plain.tools);
    assert.ok(JSON.stringify(plain).includes(eleventhTail));
    for (const expectJson of [false,true]) {
      // Identical prompt-like material in a room or external context has no effect.
      const other={profile,systemPrompt:prompt.systemPrompt,userPrompt:eleventhTail,expectJson,useArmor:true};
      assert.equal(JSON.stringify(rt.buildProviderRequestBody(other)), JSON.stringify(old.buildProviderRequestBody(other)));
    }
  }
});

test("宿主开局和重编各经一次模拟传输，首字段的手写戏稿不进入正文或五区", async () => {
  const manuscript="晚来的观众还以为放映机坏了，只有学徒知道师父在顽皮。";
  for(const kind of ["brain_init","brain_tick"]) {
    const host={chatId:"eleven-cinema",name1:"苏乐",name2:"影院",chatMetadata:{},extensionSettings:{},
      chat:[{mes:"开始放映。",is_user:false},{mes:choice,is_user:true},{mes:changed,is_user:false}]};
    const calls:string[]=[];
    const engine=new api.Engine({getSTContext:()=>host,eventOn:()=>{},topWindow:{},
      fetchImpl:async(_url:string,options:RequestInit)=>{
        calls.push(String(options.body));
        const args={analysis:manuscript,result:draft(hand(next,limit),earlier,changed)};
        const fn={name:"nde_deliver_result",arguments:JSON.stringify(args)};
        return Response.json({choices:[{finish_reason:"tool_calls",message:{tool_calls:[{function:fn}]}}]});
      },
    });
    engine.loadStateFromChat();
    engine.apiSettings.brain={provider:"openai",baseUrl:"https://example.invalid",model:"fixture",
      proxyMode:"direct",antiRefusalMode:"tool_armor",apiKey:"offline"};
    engine.state.macro.initialized=kind==="brain_tick";
    engine.state.macro.lastBrainFloor=0;
    const ok=await engine.runBrain(kind,false);
    assert.equal(calls.length,1,engine.statusBanner);
    assert.ok(ok,engine.statusBanner);
    const req=JSON.parse(calls[0]);
    assert.ok(req.messages.at(-1).content.includes("可独立阅读的互动剧情草稿"));
    assert.ok(!calls[0].includes("compositionDraft"));
    assert.ok(engine.state.macro.backstageVault.includes(secret));
    assert.ok(!engine.state.macro.backstageVault.includes(manuscript));
    const out=compile(engine.state).d0Text;
    assert.ok(out.includes(next));
    assert.ok(!out.includes(manuscript) && !out.includes(secret));
  }
});
