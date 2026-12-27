import { test } from 'node:test'
import assert from 'node:assert/strict'
import { NdeV5Orchestrator } from '../nde-v54/orchestrator'
import { normalizeProseForTimelineGuard } from '../nde-v54/harvester'
import { computeBranchSig } from '../nde-v54/ledger'
import { applySyncResult, createDefaultState, createDefaultApiSettings, reconcileLoadedChatState, saveFloorCheckpoint } from '../nde-v54/state'
import { hooks } from './runtime'
import { capture, consume, makeJob, valid } from './data'
import { snapshot } from './data/source'

const chosen = '掌柜把车票放进袋子。' + '有人进了门。'.repeat(24) + '船工把帆布收好。'
const skipped = '木匠拿走了琴。'
function copy() {
  const main = '甲'
  const ctx = {
    chatMetadata: { main_chat: main },
    chat: [{ mes:'雨停了。' }, {is_user:true,mes:'天放晴了吗？'}, {mes:chosen, swipe_id:1, swipes:[skipped,chosen]}]
  }
  const bindingKey = '乙::avatar'
  const r: object = Object.create(NdeV5Orchestrator.prototype)
  const o = Object.assign(r, {
    host:{getSTContext:()=>ctx}, apiSettings:createDefaultApiSettings(), state:createDefaultState(main+'::avatar'),
    resolveLiveChatIdentity:()=>({bindingKey,chatId:'乙',charName:'海边',groupId:'',isReliable:true}),
  }) as unknown as NdeV5Orchestrator
  const receipt=(floor:number,id:number)=>o['pageReceipt'](floor,id)
  o.state.macro.initialized=true
  o.state=applySyncResult(o.state,{
    fact_line:'收帆。',fact_epistemic:'fact',fact_certainty:'confirmed',fact_holders:[],fact_involved:['掌柜','船工','未出场的后台称呼'],
    consumed_spark_ids:[], expired_spark_ids:[], intensity:'calm'
  },2,1,5,{branchSig:computeBranchSig({
    floor:2,swipeId:1,chatBindingKey:o.state.chatBindingKey,proseAnchor:normalizeProseForTimelineGuard(chosen),
  })}).state
  o.state.micro.settledPage=receipt(2,1)
  o.state=saveFloorCheckpoint(o.state,2,1)
  const branch=reconcileLoadedChatState(o.state,bindingKey,2,1,2)
  assert.ok(branch.branchDetected)
  o.state=branch.state
  const open=()=>hooks.load!(o.session,receipt)
  const current=()=>capture(o.session)
  const people=()=>snapshot(current()!).source.people
  return {ctx,o,open,current,people}
}
test('the copy can be read before another turn without inheriting a story or changing a fact',()=>{
  const {o,open,current,people}=copy()
  const before=JSON.stringify(o.state)
  assert.deepEqual(people(),[])
  open()
  assert.deepEqual(people(),['掌柜','船工'])
  const {worldAtlas,...rest}=o.state
  assert.equal(JSON.stringify(rest),before)
  assert.ok(worldAtlas && !JSON.stringify(worldAtlas).includes('船工'))
  assert.equal(o.state.playerBook,undefined)
  const job=makeJob(current()!)
  assert.ok(job.user.includes('掌柜')&&!job.user.includes('木匠')&&!job.user.includes('未出场的后台称呼')&&!job.user.includes('天放晴'))
})
test('a different parent, absent receipt, uncertain record or amended reply bars inheritance',()=>{
  for(const change of ['wrong-parent','no-receipt','uncertain','changed-tail','swiped','changed-question']){
    const {ctx,o,open,current,people}=copy()
    if(change==='wrong-parent')ctx.chatMetadata.main_chat='丙'
    if(change==='no-receipt')delete o.state.checkpoints[0].micro.settledPage
    if(change==='uncertain')o.state.micro.recentFacts[0].certainty='uncertain'
    if(change==='changed-tail')ctx.chat[2].mes=ctx.chat[2].swipes![1]=chosen+'又开门了。'
    if(change==='swiped')Object.assign(ctx.chat[2],{mes:skipped,swipe_id:0})
    if(change==='changed-question')ctx.chat[1].mes='把票退了吧。'
    open()
    if (change === 'swiped') assert.equal(current(), undefined)
    else assert.deepEqual(people(),[],change)
  }
})
test('hidden player input is never read for a receipt, before or after opening the book',()=>{
  for (const opened of [false,true]) {
    const {open,ctx,people}=copy()
    if(opened)open()
    let reads=0
    Object.defineProperties(ctx.chat[1],{hidden:{value:true},mes:{get(){reads++;return '隐藏的输入'}}})
    open()
    assert.deepEqual(people(),[])
    assert.equal(reads,0)
  }
})
test('editing the question invalidates the copied names and the book even after ledger rotation',()=>{
  for(const rotate of [false,true]) {
    const {o,open,ctx,current,people}=copy()
    open()
    const cap=current()!
    makeJob(cap)
    const book=consume(cap,JSON.stringify({profiles:[{name:'掌柜',intro:[{text:'他收好了车票。',refs:['2.1']}],together:[],memories:[]}],stories:[]}))
    assert.equal(valid(current()!,book),true)
    if(rotate) {
      o.state.checkpoints=[]
      o.state.micro.recentFacts=[]
      open()
      assert.deepEqual(people(),['掌柜','船工'])
    }
    ctx.chat[1].mes='把票退了吧。'
    assert.deepEqual(people(),[])
    assert.equal(valid(current()!,book),false)
    open()
    assert.deepEqual(people(),[])
  }
})
