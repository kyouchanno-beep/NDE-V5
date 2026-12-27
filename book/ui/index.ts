import {openReader} from '../reader/client.ts'
import {box,btn,el,ib,icon,para,put,span} from '../reader/dom.ts'
import {forget as forgetMark} from '../reader/shelf.ts'
import type {Volume} from '../reader/view.ts'
import type {Corrections,Correct} from '../reader/errata.ts'
import {styles} from './assets.ts'

export type Actions={
 run:()=>void
 stop:()=>void
 auto:(enabled:boolean)=>void
 refresh:()=>void
 forget:()=>void
 review:()=>boolean
 correct?:Correct
}
export type Display={
 volume:Volume|null
 corrections?:Corrections
 recentOnly?:boolean
 budget:number
 auto:boolean
 busy:boolean
 notice:string
 model:string
 ready:boolean
 count:number
}

type Intent='run'|'auto'|'forget'
const placeholder:Volume={uid:'',label:'本次聊天',stages:[],index:[[]]}
const privacy='只发本次聊天的公开剧情，沿用编剧配置，可能另行计费。全文超出预算时只整理近况，保留旧稿，不追加请求。'
const cadence='换卷或一段高潮落幕后，有新进展时史官才会整理。切换聊天、刷新酒馆或停用后需重新开启。'
const controls=(name:string,b:HTMLButtonElement)=>{b.dataset.action=name;return b}

// The NDE panel owns this tab and its lifetime. Nothing here reads the chat,
// contacts a model or interprets returned prose as HTML.
export function mount(dialog:HTMLElement,actions:Actions){
 const doc=dialog.ownerDocument
 const app=doc.createElement('div')
 app.id='app'
 const style=doc.createElement('style')
 style.textContent=styles
 dialog.classList.add('nde-book')
 dialog.setAttribute('aria-label','世界绘卷')
 dialog.lang='zh-CN'
 dialog.dir='ltr'
 let disposed=false
 let reading:ReturnType<typeof openReader>|undefined
 let identity:string|undefined
 let state:Display={volume:null,budget:0,auto:false,busy:false,notice:'',model:'',ready:false,count:0}
 let intent:Intent|undefined
 let launch:HTMLElement|null=null

 const badge=span('author-status')
 const author=btn('author','史官',openPanel,icon('unroll',17),span('','史官'),badge)
 author.setAttribute('aria-haspopup','dialog')
 const status=para('scribe-status')
 status.setAttribute('role','status')
 status.setAttribute('aria-live','polite')
 const model=span('model')
 const provenance=para('scribe-source',model)
 const begin=controls('run',btn('solid','手动整理',()=>confirm('run'),icon('unroll',17),'手动整理'))
 const stop=controls('stop',btn('solid stop','停止整理',()=>actions.stop(),icon('pause',16),'停止整理'))
 const toggle=controls('auto',btn('switch','开启自动整理',()=>{
   if(state.auto)actions.auto(false)
   else confirm('auto')
 },span('','本次聊天自动整理'),span('toggle')))
 toggle.setAttribute('role','switch')
 const refresh=controls('refresh',btn('quiet','更新名录',()=>actions.refresh(),icon('flip',16),'更新名录'))
 const forget=controls('forget',btn('quiet erase','清除此档整理',()=>confirm('forget')))
 const tally=span('tally')
 const tips=para('hint','关闭自动整理后，仍可在本地翻阅。史官的转述可能有误。')
 const menus=box('menus',
   para('detail','把走过的故事整理成人物小传和往事。'),
   para('scribe-privacy',privacy),provenance,
   box('scribe-line',begin,stop,tally),
   box('automatic',toggle,para('hint',cadence),tips),
   box('scribe-line lower',refresh,forget))
 const verify=box('verify')
 const body=box('popup-body',status,menus,verify)
 const heading=el('h2','','史官')
 const panel=el('dialog','popup scribe',
   box('dialog-head',heading,ib('close','关闭史官',closePanel)),body)
 panel.setAttribute('aria-label','史官')
 panel.addEventListener('cancel',e=>{
   e.preventDefault();e.stopPropagation()
   if(intent)cancel();else closePanel()
 })
 panel.addEventListener('click',e=>{if(e.target===panel)closePanel()})
 panel.addEventListener('close',event=>event.stopPropagation())
 dialog.replaceChildren(style,app,panel)
 const stopKeys=(event:KeyboardEvent)=>event.stopPropagation()
 dialog.addEventListener('keydown',stopKeys)
 dialog.addEventListener('keyup',stopKeys)

 function openPanel(){
   if(disposed||panel.open)return
   launch=(dialog.getRootNode() as ShadowRoot).activeElement as HTMLElement|null
   reset()
   panel.showModal()
   body.scrollTop=0
 }
 function closePanel(){
   if(!panel.open)return
   panel.close()
   reset()
   if(!disposed)(launch?.isConnected?launch:author).focus({preventScroll:true})
 }
 function reset(){
   if(intent&&panel.open)panel.querySelector('button')?.focus({preventScroll:true})
   intent=undefined
   heading.textContent='史官'
   menus.hidden=false;verify.hidden=true
   verify.replaceChildren()
 }
 function cancel(){
   const control=intent==='auto'?toggle:intent==='forget'?forget:begin
   reset();control.focus({preventScroll:true})
 }
 function valid(kind:Intent){
   // A new chat may authorize future automatic work before its first scene.
   if(kind==='auto')return state.ready&&!state.auto
   if(!state.volume||state.busy)return false
   return kind==='forget'||(state.ready&&state.volume.index.some(names=>names.length))
 }
 function confirm(kind:Intent){
   if(disposed||!valid(kind)||!panel.open||intent)return
   intent=kind
   const danger=kind==='forget'
   const manual=kind==='run'
   const title=danger?'清除此档整理？':manual?'请史官整理一次？':'开启自动整理？'
   const label=danger?'确认清除':manual?'确认整理':'确认开启'
   const back=controls('cancel',btn('quiet','取消',cancel))
   const submit=controls('confirm',btn('solid'+(danger?' danger':''),label,()=>{
     if(disposed||intent!==kind||!valid(kind)||!panel.open||!verify.contains(submit))return
     // update() dismisses obsolete confirmations on a change of selected
     // reply, reading, budget, model, or available actions.
     if(!actions.review() || disposed || intent!==kind || !valid(kind))return
     submit.disabled=true
     reset()
     if(danger){
       const previous=state.volume
       actions.forget()
       if(previous)forgetMark(previous)
     }else if(manual)actions.run()
     else actions.auto(true)
   }))
   heading.textContent=title
   const note=danger?'会清除本档的整理、往期稿件和个人更正，并关闭自动整理。清除后无法撤销，聊天正文和名录会保留。':
     manual?(state.recentOnly?'这次装不下全文。只从最近的完整回复整理近况，不能据此回看全部经历。只请求一次。':'本次只整理一次，不会因此开启自动整理。'):cadence+'仅本次会话生效，可随时关闭。'
   verify.replaceChildren(para('detail',note))
   if(!danger)put(verify,para('scribe-privacy',privacy),para('scribe-source',state.model||'编剧模型'))
   put(verify,box('actions',back,submit))
   menus.hidden=true;verify.hidden=false
   body.scrollTop=0
   back.focus({preventScroll:true})
 }
 function update(next:Display){
   if(disposed)return
   // A fresh but identical projection is a status update, not a new page.
   // A changed projection must drop every stale page, popup and history link.
   const key=JSON.stringify(next.volume)
   const changed=key!==identity
   if(intent&&(changed||state.budget!==next.budget||state.recentOnly!==next.recentOnly||state.model!==next.model||state.ready!==next.ready||
     state.auto!==next.auto||state.busy!==next.busy))reset()
   state=next
   if(changed){
     identity=key
     reading?.destroy()
     reading=openReader(dialog,app,state.volume??placeholder,
       {author,prompt:openPanel,correct:actions.correct,corrections:state.corrections})
   }else reading?.updateCorrections(state.corrections??[])
   const {auto,busy,ready,notice,count}=state
   const message=notice||(busy?'史官正在整理，可以先合上绘卷。':
     !state.volume?'当前聊天暂时没有可读的名录。':!ready?'请先启用 NDE，在单人聊天中配置编剧模型。':'')
   if(status.textContent!==message)status.textContent=message
   status.hidden=!message
   model.textContent=state.model?'编剧模型 · '+state.model:'尚未配置编剧模型'
   tally.textContent=count?'本档已请求 '+count+' 次，含失败':''
   badge.textContent=busy?'整理中':auto?'自动':''
   author.dataset.active=String(busy||auto)
   author.title=message||'史官'
   begin.hidden=busy;stop.hidden=!busy
   begin.disabled=!valid('run')
   toggle.disabled=!auto&&!valid('auto')
   toggle.setAttribute('aria-checked',String(auto))
   toggle.setAttribute('aria-label',auto?'关闭自动整理':'开启自动整理')
   refresh.disabled=busy
   forget.disabled=!valid('forget')
   forget.hidden=!state.volume?.stages.length&&!count
 }
 return {
   update,
   destroy(){
     if(disposed)return
     disposed=true
     closePanel()
     reading?.destroy()
     dialog.removeEventListener('keydown',stopKeys)
     dialog.removeEventListener('keyup',stopKeys)
     dialog.replaceChildren()
     dialog.classList.remove('nde-book')
     identity=undefined;reading=undefined;launch=null
   }
 }
}
