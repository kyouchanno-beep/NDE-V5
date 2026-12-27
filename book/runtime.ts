// Independent review edition. Only the reader sees these drafts. Do not put
// them on a checkpoint, a macro board, or in a prompt for the game.
import { needsRecent } from './data/source'
import { fromBranch } from './data/branch'
import type { AtlasHooks, Session, LiveReceipt } from '../nde-v54/atlas'
import { callLlmApi, estimateTokens, parseCustomHeaders, resolveHostFetch } from '../nde-v54/llm'
import type { ApiProfile, NdeV5State } from '../nde-v54/types'
import { checkCircuitBreaker } from '../nde-v54/state'
import { recordAtlas } from '../scripts/world-atlas/entry'
import { confirmed, type Survey } from '../scripts/curator-world/period'
import { capture, consume, makeJob, notice, valid, readEdition, type Entry } from './data'
import { contactPath, validateCorrections, type Correction, type Corrections } from './reader/errata'

declare module '../nde-v54/types' {
  interface SessionExtras {
    playerBook?: Entry[]
    bookRequests?: number
  }
}

type Control = {
  binding: string
  session: string
  route: ApiProfile
  auto: boolean
  message: string
  last?: Survey
  pending?: AbortController
  background?: boolean
}
type Change = 'refresh' | 'close'
const controls = new WeakMap<Session, Control>()
const observers = new WeakMap<Session, (reason: Change) => void>()
function notify(o:Session, reason:Change='refresh') {
  try { observers.get(o)?.(reason) } catch { /* A view must not break settlement. */ }
}
export function watch(o:Session, listener:(reason:Change)=>void) {
  observers.set(o,listener)
  return () => { if (observers.get(o)===listener) observers.delete(o) }
}
function sameProfile(a: ApiProfile, b: ApiProfile) {
  return a.provider === b.provider && a.proxyMode === b.proxyMode && a.baseUrl === b.baseUrl &&
    a.model === b.model && a.apiKey === b.apiKey && a.customHeaders === b.customHeaders
}
function bound(o: Session) {
  if(o.isDisposed || !o.state.chatSessionId || !o.state.chatBindingKey) return false
  const id = o.resolveLiveChatIdentity()
  return !!id.isReliable && !!id.bindingKey && !id.groupId && id.bindingKey === o.state.chatBindingKey
}
function active(o:Session, c:Control) {
  return controls.get(o)===c && c.session===o.state.chatSessionId && c.binding===o.state.chatBindingKey &&
    sameProfile(c.route,o.apiSettings.brain) && bound(o)
}
function cancel(c:Control) {
  const job = c.pending
  if(!job) return
  delete c.pending
  delete c.background
  job.abort()
  c.message = '整理已停止。已经发出的请求可能计费。'
}
export function control(o:Session) {
  let c = controls.get(o)
  if(!c || !active(o,c)) {
    if(c) cancel(c)
    c = { binding:o.state.chatBindingKey, session:o.state.chatSessionId, route:{...o.apiSettings.brain}, auto:false, message:'' }
    controls.set(o,c)
  }
  return c
}
function available(o:Session,c:Control) {
  if(!active(o,c)) return '请在当前单人聊天中打开绘卷。'
  if(!o.state.enabled) return '请先启用这次聊天的 NDE。'
  const p=c.route
  if(p.provider==='st_fallback') return '史官需要使用单独配置的编剧接口。'
  if(!p.model?.trim() || !(p.apiKey?.trim() || p.customHeaders?.trim()) || !resolveHostFetch(o.host.fetchImpl))
    return '请先在 NDE 设置中配置编剧接口。'
  return ''
}
const entries = (o:Session) => Array.isArray(o.state.playerBook) ? o.state.playerBook : []
function openEdition(o:Session,c:Control){
  const cap=active(o,c)?capture(o):undefined
  if(!cap)return
  return { cap, ...readEdition(cap,entries(o),o.resolveLiveChatIdentity().charName?.trim() || '我的故事') }
}
export function display(o:Session,c=control(o)) {
  const off=available(o,c)
  const edition=openEdition(o,c)
  const v=edition?.volume
  const corrections:Corrections=[]
  if(edition)for(const stage of edition.volume.stages) {
    const entry=edition.source.get(stage.at)
    const base=entry?.corrections
    const notes=entry?.contactNotes
    const ordinary=validateCorrections(stage,base)?base:[]
    const combined=notes?.length&&validateCorrections(stage,notes)?[...ordinary,...notes]:ordinary
    const rows=validateCorrections(stage,combined)?combined:ordinary
    if(rows.length)corrections.push({ at:stage.at, rows:structuredClone(rows) })
  }
  const recentOnly=!!edition && needsRecent(edition.cap,o.apiSettings.brainContextTokenBudget)
  return {volume:v??null,corrections,recentOnly,budget:o.apiSettings.brainContextTokenBudget,auto:c.auto,busy:!!c.pending,model:c.route.model||'',count:o.state.bookRequests||0,ready:!off,
    notice:off || c.message || (!v?'还没有可核对的已结算场景。':!v.index.some(p=>p.length)?
      '还没有可核对的称呼，暂时不能手动整理。继续游玩，名录里有人后就可以试了。':
      !v.stages.length?'本地名录随故事更新。整理后可以读人物和往事。':'')}
}
// Replace the private annotations for this edition as a single change.
// The original, its seal, game state, and the next job never read these rows.
export function correct(o:Session,uid:string,at:number,rows:Correction[],c=control(o)):boolean {
  const edition=openEdition(o,c)
  if(!edition || uid!==edition.volume.uid)return false
  const entry=edition.source.get(at)
  const stage=edition.volume.stages.find(s=>s.at===at)
  if(!entry || !stage || !validateCorrections(stage,rows))return false
  const revised={...entry}
  // Older readers reject a whole set if even one path is unknown. Keep
  // their compatible edits separate; they copy the other entry members.
  const notes=new Set(stage.frame?.contacts.map(c=>contactPath(c.path)))
  const ordinary=rows.filter(r=>!notes.has(r.path))
  const contacts=rows.filter(r=>notes.has(r.path))
  if(ordinary.length)revised.corrections=structuredClone(ordinary)
  else delete revised.corrections
  if(contacts.length)revised.contactNotes=structuredClone(contacts)
  else delete revised.contactNotes
  o.state.playerBook=entries(o).map(item=>item===entry?revised:item)
  o.persistState()
  queueMicrotask(()=>{if(active(o,c))notify(o)})
  return true
}
export function stop(o:Session,c=control(o)){
  if(!active(o,c)) return
  cancel(c)
  notify(o)
}
export function automatic(o:Session, enabled:boolean,c=control(o)){
  if(!active(o,c) || enabled && available(o,c)) return
  c.auto=enabled
  if (!enabled && c.background) cancel(c)
  if (!c.pending) c.message=enabled?'本次聊天已开启自动整理。等故事告一段落才动笔。':'自动整理已关闭。'
  notify(o)
}
export function forget(o:Session,c=control(o)){
  if(!active(o,c)) return
  cancel(c)
  c.auto=false
  delete o.state.playerBook
  c.message='已清除本聊天的整理稿并关闭自动整理。原聊天和名录还在。'
  o.persistState()
  notify(o)
}
function carriedSecret(profile:ApiProfile, result:unknown) {
  const content=JSON.stringify(result) || ''
  const secrets=[profile.apiKey,...Object.values(parseCustomHeaders(profile.customHeaders).headers??{})]
  return secrets.some(k=>!!k && content.includes(JSON.stringify(k).slice(1,-1)))
}
// A reader needs a genuine ending and confirmed play since the previous
// plan. Only the distant-world simulation requires facts on both sides of it.
function readingPeriod(before:NdeV5State, next:NdeV5State['macro'], floor:number, last?:Survey):Survey|undefined {
  const { initialized, lastBrainFloor, arcWave, dormantFacts }=before.macro
  if(!initialized || lastBrainFloor<0 || lastBrainFloor>=floor || next.lastBrainFloor!==floor)return
  const { volumeNumber:volume, tidalPhase:phase }=arcWave
  const turned=next.arcWave.volumeNumber===volume+1 && next.volumeStartFloor===floor
  const settled=next.arcWave.volumeNumber===volume && next.arcWave.tidalPhase==='aftermath' &&
    (phase==='rising'||phase==='peak')
  if(!turned && !settled)return
  if(turned && phase==='aftermath' && last?.end==='aftermath' && last.volume===volume)return
  const start=Math.max(lastBrainFloor,last?.floor??-1)
  const facts=[...(dormantFacts??[]),...before.micro.recentFacts]
  if(facts.some(f=>f.source==='sync' && f.floor>start && f.floor<=floor && confirmed(f)))
    return { floor, volume, end:turned?'volume':'aftermath' }
}
// Exactly one deliberate POST, using the already configured Brain route.
// Authorization, headers, request material and in-flight jobs stay in memory.
export async function collect(o:Session,c=control(o),before?:NdeV5State) {
  if(!active(o,c) || c.pending || (before&&!c.auto))return
  const controller=new AbortController()
  const ok=()=>c.pending===controller&&!controller.signal.aborted&&o.state.enabled&&active(o,c)
  let sent=false
  try{
    const floor=o.state.micro.lastSyncedFloor
    const period=before && readingPeriod(before,o.state.macro,floor,c.last)
    if(before && (!period || before.chatBindingKey!==c.binding || before.chatSessionId!==c.session ||
        c.last && c.last.floor>=floor))return
    const off=available(o,c)
    if(off){c.message=off;return}
    const cap=capture(o)
    if(!cap){c.message='请等本轮结算后再整理。';return}
    if(entries(o).some(p=>p?.floor===floor && valid(cap,p))){
      c.message='这段故事已经整理过，等有新经历再来。'
      return
    }
    const limit=o.apiSettings.brainContextTokenBudget
    const {system,user,recent}=makeJob(cap,limit)
    if (carriedSecret(c.route, JSON.parse(user))) {
      c.message='材料中可能含有接口凭据，本次没有发送。'
      return
    }
    const size=estimateTokens(system)+estimateTokens(user)
    if(limit>0 && size>limit){c.message='材料超出当前编剧的上下文预算，本次没有发送。';return}
    const transport=resolveHostFetch(o.host.fetchImpl)
    if(!transport || !checkCircuitBreaker(o.state,o.apiSettings.maxCallsPerMinute).allowed){
      c.message='暂时无法提交整理，请稍后再试。';return
    }
    c.pending=controller
    c.background=!!before
    c.message=recent?'全文超出编剧预算，史官正在整理近况。可以继续聊天。':'史官正在整理，收起绘卷后可以继续聊天。'
    notify(o)
    const result=await callLlmApi({profile:{...c.route,antiRefusalMode:'off'},systemPrompt:system,userPrompt:user,
      expectJson:true,signal:controller.signal,chatSessionId:c.session,
      fetchImpl:async (url,init)=>{
        if(!ok())throw Error()
        if(init?.method?.toUpperCase()==='POST'){
          if(sent || capture(o)?.key!==cap.key || !checkCircuitBreaker(o.state,o.apiSettings.maxCallsPerMinute).allowed)throw Error()
          sent=true
          if(period)c.last=period
          const usage=o.state.usage,now=Date.now()
          usage.recentCallTimestamps=[...(usage.recentCallTimestamps||[]).filter(t=>now-t<60000),now]
          usage.estimatedPromptTokens+=size
          o.state.bookRequests=(o.state.bookRequests||0)+1
          o.persistState()
          if(!ok())throw Error()
        }
        return transport(url,{...init,redirect:'error'})
      }})
    if(!ok())return
    if(!sent||!result.ok||result.aborted||!result.parsedJson||carriedSecret(c.route,result.parsedJson)){
      c.message=sent?'这次未收到可用的整理稿。已有记录仍保留。':'未发出请求，请核对当前聊天和编剧配置。'
      return
    }
    // Appending a few replies while reading is normal. Verify the prefix of
    // the *new* selection, never restore the old engine state after awaiting.
    const next=capture(o)
    const entry=consume(cap,result.cleanText)
    if(!next || !valid(next,entry)){c.message='整理所用的经历有了变化，本次没有收稿。';return}
    const past=entries(o).filter(e=>valid(next,e)&&e.key!==entry.key)
    o.state.playerBook=[...past,entry]
    o.state.usage.estimatedCompletionTokens+=result.estCompletionTokens||0
    c.message=recent?'本期只整理了近期的经历。':next.floor===floor?'人物与往事已整理。':'已整理至上次动笔时，之后的经历还在名录里。'
    o.persistState()
  }catch(error){
    if(!controller.signal.aborted)c.message=notice(error)
  }finally{
    if(c.pending===controller){delete c.pending; delete c.background}
    if(!controller.signal.aborted && controls.get(o)===c)notify(o)
  }
}

// Do not wait until an amended record rolls off the short ledger. The
// original chapter may otherwise look current again. Never remove a reading
// solely because the new tail is pending or the host is switching chats.
const edited=new WeakSet<Session>()
function onChange(o:Session,floor?:number,recheck=false,receipt?:LiveReceipt){
  recordAtlas(o,floor,receipt && fromBranch(o,receipt))
  if((recheck || edited.has(o)) && entries(o).length && bound(o)){
    const current=capture(o)
    if(current){
      edited.delete(o)
      const keep=entries(o).filter(e=>valid(current,e))
      if(!keep.length) delete o.state.playerBook
      else if(keep.length!==entries(o).length)o.state.playerBook=keep
    }
  }
  notify(o)
}
export const hooks: AtlasHooks={
  load:(o,receipt)=>onChange(o,undefined,true,receipt),
  settled:(o,floor)=>onChange(o,floor),
  accepted(o,before){
    onChange(o,undefined,!!entries(o).length && JSON.stringify(o.state.micro.recentFacts)!==JSON.stringify(before.micro.recentFacts))
    const c=controls.get(o)
    if(!c?.auto)return
    // Let the existing commit complete before starting optional work.
    const accepted=o.state.macro.lastBrainFloor
    queueMicrotask(()=>{
      if(controls.get(o)===c && o.state.macro.lastBrainFloor===accepted)
        void collect(o,c,before).catch(()=>{})
    })
  },
  invalidate(o,reason){
    const c=controls.get(o)
    if(c)cancel(c)
    if(reason!=='history_mutated')controls.delete(o)
    else edited.add(o)
    notify(o,'close')
  }
}
