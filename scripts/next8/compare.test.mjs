// Tests run against the emitted script. Fixed answers show what the engine
// carries, suppresses and asks for. They say nothing about a writer's taste.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {test} from 'node:test';
import vm from 'node:vm';
import {buildPackage} from '../../nde-v54/build.mjs';

const production = await buildPackage('playtest2');
const experiment = await buildPackage('next8');
function open(bundle) {
  const suffix = '\n})();\n';
  const source = bundle.script.content;
  assert.ok(source.endsWith(suffix));
  const expose = 'return {Engine:_NdeV5Orchestrator,createDefaultState,harvest:harvestContext2,' +
    'buildSyncPrompt,buildBrainInitPrompt,buildBrainTickPrompt,buildProviderRequestBody,' +
    'applySyncResult,validateAndSanitizeSyncResult,parseBrainProseOutput,mergeBrainPayload,compileAdvisoryCompass}';
  const clock = class extends Date { static now(){ return 1790000000000; } };
  return vm.runInNewContext(source.slice(0,-suffix.length)+expose+suffix, {
    Date:clock, Math:Object.assign(Object.create(Math),{random:()=>0.5}),
    console, setTimeout, clearTimeout, URL, AbortController, Response, Headers,
  });
}
const old = open(production), next = open(experiment);
const key = 'review::now';
const wire = x => JSON.parse(JSON.stringify(x));
const versions = [old,next];
const concealed = '海关有另一把印模';
const unused = '可以用压纹纸比对旧签';
const entrance = '刊工摊开一张试印的票样。';
const alternate = '货主在打听昨天的船期。';
const answer = [
  '===【导演便签】===','卷名：两岸','潮汐：蓄水铺垫','当前主调：渡口试航',
  '===【后台底牌与后手】===','①【题材底色与红线】：沿江人家。',
  '②【远景主轴与长期关系】：渡运。','③【当前中观一幕与选定局面】：两岸改用通票。',
  '④【各方力场、热账与演化条件】：'+concealed+'。未演构思，若旧签还在，'+unused+'。',
  '⑤【休眠闲笔仓】：无。','===【当期台前风向与引子】===',
  '场域气压：试航日。','关系与分寸：同乡。','世界重力：过江验票。',
  '1. '+entrance+'｜适用时机：票房营业｜角色当下态度：她会辨认纸质。',
  '2. '+alternate+'｜适用时机：货主来问',
].join('\n');
function setup(rt) {
  const parsed=rt.parseBrainProseOutput(answer);
  assert.ok(parsed);
  const merged=rt.mergeBrainPayload(rt.createDefaultState(key),parsed,0,true);
  assert.ok(merged.accepted,merged.reason);
  return merged.state;
}
function history(rt,lines,bio='') {
  return rt.harvest({chatId:'now',chatBindingKey:key,userName:'林初',charName:'旁白',charCardBio:bio,
    chat:lines.map((mes,i)=>({mes,is_user:i%2===1,swipe_id:0})), contextTokenBudget:64000});
}
function request(rt,pack,sync=false){
  return wire(rt.buildProviderRequestBody({...pack,expectJson:sync,useArmor:true,
    profile:{model:sync?'gemini-helium':'gemini-4-neon',provider:'openai'}}));
}
function play(rt,lines,stance='F1'){
  let state=setup(rt);
  const turns=[];
  for (let floor=2;floor<lines.length;floor+=2){
    const ctx=history(rt,lines.slice(0,floor+1));
    // Each fixture response follows exactly one player row. The full host exercise below also tests collection.
    ctx.replyInputFloors=[floor-1];
    const offeredPremises=new Map();
    const req=rt.buildSyncPrompt(ctx,state,{offeredPremises});
    const raw={fact_line:lines[floor],intensity:'calm',scene_shifted:false,
      player_stance:floor===2?'starting':stance,next_stage_mode:'live_scene',d0_pick_ids:[]};
    const accepted=rt.validateAndSanitizeSyncResult(raw,{knownSparkIds:state.macro.sparks.map(s=>s.id)});
    assert.ok(accepted.ok,accepted.reason);
    state=rt.applySyncResult(state,accepted.value,floor,0,2,{offeredPremises,reviewedChoice:req.reviewedChoice,
      replyInputFloors:ctx.replyInputFloors,hasReplyInputText:true,d0MaxPlotSparks:2}).state;
    turns.push({sync:request(rt,req,true),compass:wire(rt.compileAdvisoryCompass(state)),mode:state.macro.funnel.mode});
  }
  const ctx=history(rt,lines);
  return {state,ctx,turns,tick:()=>rt.buildBrainTickPrompt(ctx,state)};
}

test('根目录对照包未改，两个 sync1 候选可单独复建，默认关闭',async()=>{
  const hash = x => createHash('sha256').update(x).digest('hex');
  const original = name => hash(readFileSync(new URL('../../NDE-V5.4.0-'+name+'.json',import.meta.url),'utf8').replace(/\r\n/g,'\n'));
  assert.equal(original('playtest2'),'993f3a225c0fc9926cc5072aa45c0325b5af943147885445c92fba4b4d3c6115');
  assert.equal(original('next.8'),'4344187bcab0a6a718434d471e0dc72d4ae7d577fab740665f6eeaf0cb9e0626');
  assert.equal(production.filename,'NDE-V5.4.0-playtest2-sync1.json');
  assert.equal(hash(production.json),'3e6beec1def2688bf557425e00aef876150c498e39b6a20ec1db120e9fc261c8');
  assert.equal(hash(experiment.json),'0c4af1c755b66bb18f0e6d396bdf22d7538227faa78c746606019949a12adbc7');
  assert.equal((await buildPackage('playtest2')).json,production.json);
  assert.equal((await buildPackage('next8')).json,experiment.json);
  assert.deepEqual(experiment.inputs,production.inputs);
  assert.equal(experiment.script.enabled,false);
  assert.deepEqual(experiment.script.data,{});
  assert.notEqual(production.script.id,experiment.script.id);
  assert.equal(experiment.filename,'NDE-V5.4.0-next.8-sync1.json');
  const o=new next.Engine({topWindow:{},getSTContext:()=>null,fetchImpl:assert.fail});
  try {assert.match(o.exportDiagnosticMarkdown().split('\n')[0],/5\.4\.0-next\.8-sync1/);}finally{o.destroy();}
});
for (const [subject,story,background] of [
  ['安静相处',['她把最后一只碗擦干。','今天先不谈店里的事。','她关了店门，挨着我坐下来。'],'同住多年，两人合开一间饭馆。'],
  ['多方利益',['试航只认新印。','现在过江能不能用旧票？','刊工说可以。货主却把签收单折了回去。'],'两岸尚未统一票样。'],
  ['极简开场',['我醒在一片雪地里。'],''],
])test(subject+' · Init 同材料，草稿先选戏，三段协议与工具壳保留',()=>{
  const [a,b]=versions.map(rt=>rt.buildBrainInitPrompt(history(rt,story,background),rt.createDefaultState(key)));
  assert.equal(a.userPrompt,b.userPrompt);
  assert.ok(b.userPrompt.includes(story.at(-1)));
  assert.ok(!a.systemPrompt.includes('先选值得亲历的这一段'));
  assert.ok(b.systemPrompt.includes('先选值得亲历的这一段'));
  assert.ok(b.systemPrompt.includes('先拿出他自己愿意给的那一半'));
  assert.ok(b.systemPrompt.includes('安静待着'));
  const q=request(next,b);
  assert.equal(q.tool_choice.function.name,'nde_deliver_result');
  assert.match(q.tools[0].function.description,/值得亲历的戏/);
  assert.ok(JSON.stringify(q).includes('先选值得亲历的这一段'));
});
const travel=['刊工叫住了我。','今天你还得亲自验票吗？','她说向来要守到闭市。','我在对岸等你一起走。','她问末班船能不能等她。'];
test('持续投入由实际场记结算建成，写手原文与楼号还在，Sync / 台前 / 状态不因换稿改变',()=>{
  const [a,b]=versions.map(rt=>play(rt,travel));
  assert.deepEqual(b.turns.map(x=>x.mode),['candidate','converged']);
  assert.deepEqual(b.turns,a.turns);
  assert.deepEqual(wire(b.state),wire(a.state));
  const tick=b.tick();
  assert.match(tick.userPrompt,/F1 → F3/);
  assert.match(tick.userPrompt,/途中变了的相处/);
  for(const line of [...travel.slice(1),unused,concealed])assert.ok(tick.userPrompt.includes(line),line);
  assert.ok(!a.tick().userPrompt.includes('途中变了的相处'));
  assert.ok(JSON.stringify(request(next,tick)).includes('途中变了的相处'));
  assert.ok(!JSON.stringify(b.turns).includes(concealed));
});
for(const [stance,expected] of [['observing','candidate'],['starting','candidate'],['withdrawing','spread']]){
  test('同样输入，交接为 '+stance+'，没有配对仍能重排，不能假装已有接续',()=>{
    const b=play(next,travel,stance);
    assert.equal(b.turns.at(-1).mode,expected);
    assert.match(b.tick().systemPrompt,/从本人一路的选择/);
    assert.doesNotMatch(b.tick().userPrompt,/途中变了的相处|F1 → F3/);
    if(stance==='withdrawing')assert.match(b.tick().userPrompt,/抽身/);
  });
}
test('不从缺失或截断的原话推断连续偏好，保留当下原话',()=>{
  const b=play(next,travel);
  b.ctx.recentTurns.find(t=>t.floor===1).wasTruncated=true;
  assert.doesNotMatch(b.tick().userPrompt,/途中变了的相处|F1 → F3/);
  assert.ok(b.tick().userPrompt.includes(travel[3]));
});
test('中盘打回与开卷打回优先遵循退稿，旧案不得重扮成玩家选择',()=>{
  for(const phase of ['buildBrainInitPrompt','buildBrainTickPrompt']){
    const s=next.createDefaultState(key);
    s.macro.pendingRejectedReplan=true;
    s.macro.rejectedDrafts=[{floor:2,summary:'改雇船工',reason:'不代我雇人'}];
    const pack=next[phase](history(next,travel),s);
    assert.ok(pack.systemPrompt.includes('改道重编'));
    assert.ok(pack.userPrompt.includes('不代我雇人'));
    assert.doesNotMatch(pack.systemPrompt,/从本人一路的选择/);
  }
});
test('相同回包留住没演的好主意，不把它或后台身份送给正文，初次仍只推首选',()=>{
  const fronts=versions.map(rt=>rt.compileAdvisoryCompass(setup(rt),{observedAssistantFloor:0,d0MaxPlotSparks:2}).d0Text);
  assert.equal(fronts[0],fronts[1]);
  assert.ok(fronts[1].includes(entrance));
  for(const s of [alternate,unused,concealed,'先选值得亲历'])assert.ok(!fronts[1].includes(s));
});

test('真实编排器在本地固定工具回包下走完开卷、两次结算和重编，交接依据来自宿主',async t=>{
  const chat=[{mes:travel[0],is_user:false}];
  const data={chatId:'now',name1:'林初',name2:'旁白',chat,chatMetadata:{},extensionSettings:{},chatCompletionSettings:{}};
  const sent=[], bridge=new Map();
  const engine=new next.Engine({
    topWindow:{},getSTContext:()=>({...data,saveMetadataDebounced(){}}),
    injectPrompts:rows=>rows.forEach(row=>bridge.set(row.id,row.content)),
    uninjectPrompts:ids=>ids.forEach(id=>bridge.delete(id)),
    fetchImpl:async (url,init)=>{
      assert.equal(new URL(url).hostname,'example.invalid');
      const request=JSON.parse(init.body);
      sent.push(request);
      const brain=request.model==='gemini-4-neon';
      const result=brain ? answer : JSON.stringify({fact_line:chat.at(-1).mes, fact_epistemic:'fact',
        fact_certainty:'confirmed',player_stance:chat.length===3?'starting':'F1',
        intensity:'calm',scene_shifted:false,next_stage_mode:'live_scene',d0_pick_ids:[]});
      const message={role:'assistant',content:null,tool_calls:[{id:'fixture',type:'function',
        function:{name:'nde_deliver_result',arguments:JSON.stringify({analysis:'离线固定测试稿',result})}}]};
      return Response.json({choices:[{message,finish_reason:'tool_calls'}]});
    },
  });
  t.after(()=>engine.destroy());
  engine.loadStateFromChat();
  engine.apiSettings.brainTriggerMode='manual';
  for(const [part,model] of [['brain','gemini-4-neon'],['sync','gemini-helium']]){
    Object.assign(engine.apiSettings[part],{baseUrl:'https://example.invalid/v1',provider:'openai',apiKey:'offline',
      model,antiRefusalMode:'tool_armor',proxyMode:'direct'});
  }
  assert.ok(await engine.runBrain('brain_init',true),engine.statusBanner);
  engine.syncBridgeToTavern(false,{observedAssistantFloor:0});
  const visible=[...bridge.values()].join('');
  assert.ok(visible.includes(entrance));
  for(const phrase of [unused,concealed,alternate])assert.ok(!visible.includes(phrase));
  for(const i of [1,3]){
    chat.push({is_user:true,mes:travel[i]},{is_user:false,mes:travel[i+1]});
    assert.ok(await engine.runMicroSync(true),engine.statusBanner);
    assert.equal(engine.state.micro.lastSyncedFloor,i+1);
  }
  assert.equal(engine.state.macro.funnel.mode,'converged');
  assert.ok(await engine.runBrain('brain_tick',true),engine.statusBanner);
  assert.deepEqual(sent.map(x=>x.model),['gemini-4-neon','gemini-helium','gemini-helium','gemini-4-neon']);
  assert.ok(sent.every(x=>x.tool_choice?.function.name==='nde_deliver_result'));
  const tick=JSON.stringify(sent.at(-1));
  for(const value of [unused,concealed,travel[1],travel[3],'途中变了的相处','F1 → F3'])assert.ok(tick.includes(value),value);
  for(const draft of sent.slice(1,3))assert.doesNotMatch(JSON.stringify(draft),/先选值得亲历的这一段|海关有另一把印模/);
});

test('R01/R02 五份旧的真实回包，用当前案例副本做同答回放，解析、合并与前台取舍一致',async()=>{
  // Only import the dataset, never the eval runner or its network transport.
  const {build}=await import('esbuild');
  const {fileURLToPath}=await import('node:url');
  const dataset=await build({entryPoints:[fileURLToPath(new URL('../../eval/datasets/l1-brain-snapshots.ts',import.meta.url))],
    write:false,platform:'node',format:'esm',bundle:true});
  const {L1_BRAIN_EVAL_CASES:cases}=await import('data:text/javascript;base64,'+Buffer.from(dataset.outputFiles[0].contents).toString('base64'));
  const records=[
    ['R01','20261218132022_fmnx','BRAIN-01'],['R01','20261218134214_e8m9','BRAIN-02'],
    ['R02','20261218163420_6t0n','BRAIN-01'],['R02','20261218163614_9ce9','BRAIN-02'],
    ['R02','20261218163746_88tc','BRAIN-07'],
  ];
  for(const [ref,receipt,id] of records){
    const snap=cases.find(c=>c.id===id).snapshot;
    const text=readFileSync(new URL('../../REF/'+ref+'/nde-single-brain-SB_'+receipt+'-full.md', import.meta.url),'utf8').replaceAll('\r\n','\n');
    const output=text.split('### 原始可见返回\n```text\n')[1]?.split('\n```')[0];
    assert.ok(output?.includes('导演便签'),receipt);
    const results=versions.map(rt=>{
      const {ctx,state}=structuredClone(snap);
      const prompt=rt.buildBrainTickPrompt(ctx,state);
      assert.equal(prompt.systemPrompt.includes('先选值得亲历的这一段'),rt===next);
      const result=rt.parseBrainProseOutput(output);
      assert.ok(result,receipt);
      const accepted=rt.mergeBrainPayload(state,result,ctx.lastFloor,false);
      assert.ok(accepted.accepted,receipt+': '+accepted.reason);
      const front=rt.compileAdvisoryCompass(accepted.state,{observedAssistantFloor:ctx.lastFloor});
      return wire({result,board:accepted.state.macro,front});
    });
    assert.deepEqual(results[1],results[0],receipt);
  }
});
