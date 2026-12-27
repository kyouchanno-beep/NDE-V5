import { test } from 'node:test'
import assert from 'node:assert/strict'
import { normalizeProseForTimelineGuard } from '../nde-v5/harvester'
import { computeBranchSig } from '../nde-v54/ledger'
import { applySyncResult,createDefaultState,createDefaultApiSettings } from '../nde-v54/state'
import type { Session } from '../nde-v54/atlas'
import { contactPath, corrected, personPath, validateCorrections } from './reader/errata'
import { automatic, collect, control, correct, display, forget, hooks, stop } from './runtime'

// Same anonymous story as the older chronicle tests, with a reader-facing
// portrait and chapter in a single response.
const first = "许遥把一支没削的铅笔留在柜台上。"
const last = "到了下午，方琳拿着一幅铅笔画来找许遥。"
const reply = {profiles:[{name:'许遥',intro:[{text:'他曾把铅笔搁在柜台上。',refs:['2.1']}],together:[],memories:[]}],
  stories:[{id:1,title:'画店的早晨',steps:[{text:'许遥搁下铅笔，方琳下午拿画来找他。',people:['许遥','方琳'],refs:['2.1','4.1']}]}]}
function answer(body: unknown) {
  return Response.json({ choices: [{ message: { role: "assistant", content: JSON.stringify(body) }, finish_reason: "stop" }] });
}
function deferred() {
  let done!: (v: Response) => void;
  const received = new Promise<Response>(r => { done = r; });
  return { received, done };
}

function run(mock: () => Promise<Response> = async () => answer(reply), uncertainOpening = false) {
  const id = { bindingKey: "bound", isReliable: true, chatId: "one", charName: "卡", groupId: "" };
  const chat: ReturnType<Session["host"]["getSTContext"]>["chat"] = [{mes: "画店刚开门。"}];
  const calls: RequestInit[] = [];
  const o: Session = {
    state: createDefaultState(id.bindingKey), apiSettings: createDefaultApiSettings(),
    resolveLiveChatIdentity() { return id; }, isDisposed: false,
    host: {
      getSTContext: () => ({ chat, name1: "玩家" }),
      fetchImpl: async (_url, init) => { calls.push(init!); return mock(); },
    },
    emit() {}, persistState() {},
  };
  o.state.enabled = true;
  o.state.macro.backstageVault = "一个从未上场的秘密";
  Object.assign(o.apiSettings.brain, {
    provider: "openai", baseUrl: "https://example.invalid/v1", model: "example", apiKey: "mock",
    antiRefusalMode: "tool_armor", proxyMode: "direct",
  });
  function add(text: string, names: string[]) {
    chat.push({is_user: true, mes: "场外打算留到下次。"}, {mes: "<game>" + text + "</game>", swipe_id: 0});
    const floor = chat.length - 1;
    o.state = applySyncResult(o.state, {
      fact_line: "场记内部记录", fact_involved: names, fact_holders: [],
      fact_epistemic: "fact", fact_certainty: uncertainOpening && floor === 2 ? "uncertain" : "confirmed",
      consumed_spark_ids: [], expired_spark_ids: [], intensity: "calm",
    }, floor, 0, 5, { branchSig: computeBranchSig({
      floor, swipeId: 0, chatBindingKey: id.bindingKey, proseAnchor: normalizeProseForTimelineGuard(text),
    }) }).state;
    hooks.settled?.(o, floor);
  }
  add(first, ["许遥"]);
  add(last, ["许遥", "方琳"]);
  o.state.macro.initialized = true;
  o.state.macro.lastBrainFloor = 2;
  o.state.macro.arcWave.tidalPhase = "peak";
  const before = structuredClone(o.state);
  o.state.macro.lastBrainFloor = 4;
  o.state.macro.arcWave.tidalPhase = "aftermath";
  return { o, id, chat, add, calls, before };
}
const pulse=()=>new Promise<void>(r=>setImmediate(r))
test('打开名录无费用，一次明确请求得到人物与故事，重开不重发',async()=>{
 const {o,before,calls}=run()
 hooks.load?.(o);hooks.accepted?.(o,before)
 await pulse()
 assert.equal(calls.length,0)
 assert.ok(display(o).volume!.index.flat().includes('方琳'))
 const world=structuredClone([o.state.macro,o.state.micro,o.state.checkpoints])
 await collect(o)
 assert.equal(calls.length,1)
 const body=String(calls[0].body)
 for(const word of [first,last])assert.ok(body.includes(word))
 for(const word of ['场外打算','从未上场','场记内部','tool_choice'])assert.ok(!body.includes(word))
 assert.deepEqual([o.state.macro,o.state.micro,o.state.checkpoints],world)
 assert.equal(display(o).count,1)
 o.state=JSON.parse(JSON.stringify(o.state))
 hooks.load?.(o)
 const latest=display(o).volume!.stages.at(-1)
 assert.equal(latest?.profiles[0]?.name,'许遥',display(o).notice)
 assert.equal(latest?.frame?.chapters[0].title,'画店的早晨')
 await collect(o)
 assert.equal(calls.length,1)
 forget(o)
 assert.equal(display(o).volume!.stages.length,0)
 assert.equal(display(o).count,1)
})
test('正常继续游戏，晚到的整理仍可看，不退进度或编剧版本',async()=>{
 const {received,done}=deferred()
 const {o,add}=run(()=>received)
 const ready=collect(o)
 await pulse()
 add('方琳把画卷了起来。',['方琳'])
 const keep=structuredClone([o.state.macro,o.state.micro])
 done(answer(reply));await ready
 assert.equal(display(o).volume!.stages.length,1,display(o).notice)
 assert.equal(o.state.playerBook![0].floor,4)
 assert.deepEqual([o.state.macro,o.state.micro],keep)
})
test('自动授权只对本次单聊的本模型有效，只在采纳新阶段后发一次',async()=>{
 const {o,before,calls}=run()
 automatic(o,true)
 o.state.macro.arcWave.tidalPhase='rising'
 hooks.accepted?.(o,before)
 await pulse()
 assert.equal(calls.length,0)
 o.state.macro.arcWave.tidalPhase='aftermath'
 hooks.accepted?.(o,before);hooks.accepted?.(o,before)
 await pulse()
 assert.equal(calls.length,1)
 assert.equal(display(o).volume!.stages.length,1)
 o.apiSettings.brain.model='new'
 assert.equal(display(o).auto,false)
 hooks.accepted?.(o,before)
 await pulse()
 assert.equal(calls.length,1)
})
test('更正、换页、切档、改服务、终止与清除不能收下旧稿',async()=>{
 for (const reason of ['edit','swipe','chat','route','stop','forget']){
   const {received,done}=deferred()
   const {o,chat,id,calls}=run(()=>received)
   const ready=collect(o)
   await pulse()
   if(reason==='edit')chat[2].mes='<game>柜台上没有东西了。</game>'
   if(reason==='swipe')chat[2].swipe_id=1
   if(reason==='chat')id.bindingKey='other'
   if(reason==='route')o.apiSettings.brain.baseUrl='https://elsewhere.invalid'
   if(reason==='stop')stop(o)
   if(reason==='forget')forget(o)
   done(answer(reply))
   await ready
   assert.equal(o.state.playerBook,undefined,reason)
   assert.equal(calls.length,1)
 }
})
test('拒绝密钥回显、落空和不支持的通道，不重试，不回灌',async()=>{
 for (const res of [()=>answer({ ...reply,private:'mock'}),()=>new Response('busy',{status:503})]){
   const {o,calls}=run(async()=>res())
   await collect(o)
   assert.equal(calls.length,1)
   assert.equal(o.state.playerBook,undefined)
   assert.ok(!control(o).message.includes('mock'))
 }
 const {o,calls}=run()
 o.apiSettings.brain.provider='st_fallback'
 await collect(o)
 assert.equal(calls.length,0)
})
test('自动许可和已同意的单次整理分开，关闭自动不会中断这笔手动',async()=>{
 const {received,done}=deferred()
 const {o}=run(()=>received)
 automatic(o,true)
 const ready=collect(o)
 await pulse()
 automatic(o,false)
 done(answer(reply));await ready
 assert.equal(display(o).auto,false)
 assert.equal(display(o).volume!.stages.length,1)
})
test('编剧更正同一笔事实，旧读本不能等到短账滚出后重新出现',async()=>{
 const {o}=run()
 await collect(o)
 const before=structuredClone(o.state)
 o.state.micro.recentFacts[0].fact='场记改判'
 hooks.accepted?.(o,before)
 assert.equal(o.state.playerBook,undefined)
 o.state.micro.recentFacts=o.state.micro.recentFacts.slice(1)
 assert.equal(display(o).volume!.stages.length,0)
})
test('只收完整的对象，通用修复器找出来的残稿不算正式回信',async()=>{
 const {o}=run(async()=>Response.json({choices:[{message:{role:'assistant',content:'前面还有别的消息。'+JSON.stringify(reply)},finish_reason:'stop'}]}))
 await collect(o)
 assert.equal(o.state.playerBook,undefined)
 const q=run()
 q.o.apiSettings.brain.apiKey=first
 await collect(q.o)
 assert.equal(q.calls.length,0)
})

test('私校随本期保存、撤回，不改原稿或下次取材，换页后不借同名段落',async()=>{
 const {o,chat,add,calls}=run()
 await collect(o)
 const volume=display(o).volume!
 const {at,profiles}=volume.stages[0]
 const before=profiles[0].intro[0]
 const path=personPath(profiles[0].name,'intro',0)
 const mark='我还记得他留下那支没削的铅笔。'
 const rows=[{path,before,after:mark}]
 const draft=JSON.stringify(o.state.playerBook![0].draft)
 const world=JSON.parse(JSON.stringify([o.state.macro,o.state.micro,o.state.checkpoints]))
 assert.equal(correct(o,volume.uid,at+1,rows),false)
 assert.equal(correct(o,volume.uid,at,[{...rows[0],before:'另一份原稿'}]),false)
 assert.equal(correct(o,volume.uid,at,rows),true)
 rows[0].after='这句没确认'
 o.state=JSON.parse(JSON.stringify(o.state))
 hooks.load?.(o)
 assert.equal(display(o).corrections[0].rows[0].after,mark)
 assert.equal(display(o).volume!.uid,volume.uid)
 assert.equal(JSON.stringify(o.state.playerBook![0].draft),draft)
 assert.equal(correct(o,volume.uid,at,[]),true)
 assert.deepEqual(display(o).corrections,[])
 assert.equal(correct(o,volume.uid,at,[{path,before,after:mark}]),true)
 assert.equal(calls.length,1)
 assert.deepEqual([o.state.macro,o.state.micro,o.state.checkpoints],world)
 add('两人换了画框。',['方琳','许遥'])
 assert.equal(display(o).corrections[0]?.at,at)
 assert.equal(correct(o,volume.uid,at,[]),false)
 await collect(o)
 assert.equal(calls.length,2)
 assert.ok(!String(calls[1].body).includes(mark))
 const current=display(o)
 assert.equal(current.corrections.length,1)
 chat[2].mes='<game>这天没有开门。</game>'
 assert.deepEqual(display(o).corrections,[])
 assert.equal(correct(o,current.volume!.uid,at,rows),false)
 forget(o)
 assert.equal(o.state.playerBook,undefined)
})

function advance(o:Session) {
 const before=structuredClone(o.state)
 const m=o.state.macro
 m.arcWave.volumeNumber++
 m.arcWave.tidalPhase='seeding'
 m.volumeStartFloor=m.lastBrainFloor=o.state.micro.lastSyncedFloor
 return before
}

test('读本能在换卷时整理这一卷，既有场记不必早于上一版编排',async()=>{
 for(const on of [false,true]){
   const {o,calls}=run(undefined,true)
   o.state.macro.lastBrainFloor=2
   const before=advance(o)
   assert.equal(before.micro.recentFacts.filter(f=>f.certainty==='confirmed').every(f=>f.floor>2),true)
   if(on)automatic(o,true)
   hooks.accepted?.(o,before);await pulse()
   assert.equal(calls.length,on?1:0)
   assert.equal(display(o).volume!.stages.length,on?1:0)
   assert(display(o).volume!.index.flat().length)
   hooks.accepted?.(o,before);await pulse()
   assert.equal(calls.length,on?1:0)
 }
})

test('已有同楼手动稿不重复，卷名变化、落空的换卷、未确认或没有新进展都不发',async()=>{
 for(const reason of ['manual','title','failed','uncertain','stale']){
   const {o,calls}=run()
   o.state.macro.lastBrainFloor=2
   if(reason==='uncertain')o.state.micro.recentFacts.at(-1)!.certainty='uncertain'
   if(reason==='stale')o.state.micro.recentFacts=o.state.micro.recentFacts.filter(f=>f.floor<4)
   const before=advance(o)
   if(reason==='manual')await collect(o)
   if(reason==='title')o.state.macro.volumeStartFloor=2
   if(reason==='failed')o.state.macro.lastBrainFloor=2
   automatic(o,true);hooks.accepted?.(o,before);await pulse()
   assert.equal(calls.length,reason==='manual'?1:0,reason)
 }
})

test('高潮后紧接换卷不重复，另一卷有新经历可以整理，失败不自动重发',async()=>{
 const {o,calls,before,add}=run(async()=>calls.length===1?answer(reply):new Response('busy',{status:503}))
 automatic(o,true);hooks.accepted?.(o,before);await pulse()
 assert.equal(calls.length,1)
 add('两人挂起了画。',['许遥','方琳'])
 const justEnded=advance(o)
 hooks.accepted?.(o,justEnded);await pulse()
 assert.equal(calls.length,1)
 add('另一名顾客买走了画。',['方琳'])
 const fresh=advance(o)
 hooks.accepted?.(o,fresh);await pulse()
 assert.equal(calls.length,2)
 assert.equal(display(o).volume!.stages.length,1)
 hooks.accepted?.(o,fresh);await pulse()
 assert.equal(calls.length,2)
 assert.equal(o.state.playerBook?.[0].floor,4)
})

test('长局保留早期小传与更正，只读得下近况时也能续写，旧稿和新判断隔开',async()=>{
 const later={profiles:[{name:'关梅',intro:[{text:'买到了想送人的颜料。',refs:['8.1']}],together:[],memories:[]}],stories:[]}
 let next=reply as unknown
 const {o,add,calls,chat}=run(async()=>answer(next))
 await collect(o)
 const old=display(o).volume!
 const former=JSON.stringify(o.state.playerBook![0].draft)
 const profile={before:reply.profiles[0].intro[0].text,after:'我改过的一笔',path:personPath('许遥','intro',0)}
 assert.equal(correct(o,old.uid,old.stages[0].at,[profile]),true)
 add('张简沿着长堤寻访旧友。'+'夏天的风吹过。'.repeat(1350),['张简'])
 add('关梅买了盒颜料，准备送给姐姐。',['关梅'])
 o.apiSettings.brainContextTokenBudget=4000
 assert.equal(display(o).recentOnly,true)
 assert.equal(calls.length,1)
 next=later
 await collect(o)
 assert.equal(calls.length,2)
 const packet=String(calls[1].body)
 for(const privateLine of [first,last,'张简',profile.before,profile.after,'场外打算','场记内部记录'])
   assert.equal(packet.includes(privateLine),false)
 assert.ok(packet.includes('关梅买了盒颜料')&&packet.includes('中途开始'))
 const read=display(o)
 assert.equal(read.volume!.stages.length,2)
 assert.equal(read.volume!.stages[1].recent,true)
 assert.equal(read.volume!.stages[0].recent,undefined)
 assert.equal(JSON.stringify(o.state.playerBook![0].draft),former)
 assert.deepEqual(read.corrections[0].rows,[profile])
 assert.deepEqual(read.volume!.stages[1].profiles.map(p=>p.name),['关梅'])
 await collect(o)
 assert.equal(calls.length,2)
 chat[6].mes='<game>张简改道而行。</game>'
 assert.equal(display(o).volume!.stages.length,1)
 assert.equal(display(o).volume!.stages[0].recent,undefined)
})

test('预算装不下最近一楼时不截断、不发请求，保留上次成稿',async()=>{
 const {o,add,calls}=run()
 await collect(o)
 o.apiSettings.brainContextTokenBudget=4000
 add('张简没能遇到故人。'+'后来还去了好些地方。'.repeat(1200),['张简'])
 await collect(o)
 assert.equal(calls.length,1)
 assert.equal(display(o).volume!.stages.length,1)
 assert.match(display(o).notice,/未发出请求/)
})

test('近稿不接受窗外引文，不替编剧回读未提交的材料',async()=>{
 const {o,add,calls}=run()
 add('一阵风吹皱了河面。'.repeat(950),[])
 add('许遥递来一罐颜料。',['许遥'])
 o.apiSettings.brainContextTokenBudget=4000
 await collect(o)
 assert.equal(calls.length,1)
 assert.ok(!String(calls[0].body).includes(first))
 assert.equal(display(o).volume!.stages.length,0)
 assert.match(display(o).notice,/没有能核对出处/)
})

test('私下改交汇说明只改这一处，与原版支持的更正分存，重开可分别还原',async()=>{
 const names=['许遥','方琳']
 const text='许遥留下铅笔，方琳送了画。'
 const pack={profiles:reply.profiles,stories:[
   {id:1,title:'早晨',steps:[{people:names,text:'早晨留了铅笔。',refs:['2.1'],
     meets:[{story:2,step:1,text,refs:['2.1','4.1']}]}]},
   {id:2,title:'后来',steps:[{people:names,text:'方琳来找他。',refs:['4.1']}]}
 ]}
 const {o,calls}=run(async()=>answer(pack))
 hooks.load?.(o)
 await collect(o)
 const {volume}=display(o)
 assert.ok(volume)
 const st=volume.stages[0]
 const frame=st.frame!
 const link=frame.contacts[0]
 assert.equal(link.note,text)
 const path=contactPath(link.path)
 const hand={path,before:text,after:'画送来了，铅笔是不是那一支还不知道。'}
 const intro={path:personPath('许遥','intro',0),before:st.profiles[0].intro[0],after:'早晨，他来过画店。'}
 assert.ok(!validateCorrections(st,[hand,hand]))
 assert.ok(!validateCorrections(st,[{...hand,path:contactPath(link.path.slice().reverse())}]))
 assert.ok(!validateCorrections(st,[{...hand,before:'另一段'}]))
 const retained=()=>[o.state.macro,o.state.micro,o.state.checkpoints,o.state.playerBook?.[0].draft]
 const snapshot=structuredClone(retained())
 assert.ok(correct(o,volume.uid,st.at,[hand,intro]))
 assert.deepEqual(o.state.playerBook?.[0].corrections,[intro])
 assert.deepEqual(o.state.playerBook?.[0].contactNotes,[hand])
 assert.deepEqual(retained(),snapshot)
 o.state=JSON.parse(JSON.stringify(o.state))
 hooks.load?.(o)
 const next=display(o)
 const rows=next.corrections[0].rows
 assert.deepEqual(rows,[intro,hand])
 const changed=corrected(st,rows)!
 assert.deepEqual(changed.frame?.contacts,[{...link,note:hand.after}])
 assert.deepEqual(changed.frame?.chapters,frame.chapters)
 assert.equal(changed.profiles[0].intro[0],intro.after)
 assert.equal(next.volume!.stages[0].frame!.contacts[0].note,text)
 assert.equal(st.frame!.contacts[0].note,text)
 assert.ok(correct(o,next.volume!.uid,st.at,[intro]))
 assert.equal(o.state.playerBook?.[0].contactNotes,undefined)
 assert.deepEqual(display(o).corrections[0].rows,[intro])
 assert.ok(correct(o,volume.uid,st.at,[]))
 assert.deepEqual(display(o).corrections,[])
 assert.equal(calls.length,1)
 // 酒馆存盘会略去未设置的可选字段。
 assert.deepEqual(retained(),JSON.parse(JSON.stringify(snapshot)))
})
