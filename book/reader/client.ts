import {front} from './welcome.ts'
import * as shelf from './shelf.ts'
import {btn,box,el,ib,icon,para,put,span} from './dom.ts'
import {at,type Volume} from './view.ts'
import {corrected,type Correction,type Corrections,type Correct} from './errata.ts'
import {pencil} from './pencil.ts'
import {read,section,currentChapter,names,showChapter,type Route} from './reader.ts'
import {diagram} from './diagram.ts'
import {background,constellation,type Places} from './map.ts'

type Tools={
 author:HTMLButtonElement
 prompt:()=>void
 corrections?:Corrections
 correct?:Correct
}
export function openReader(host:HTMLElement,app:HTMLElement,v:Volume,tools:Tools){
const win=host.ownerDocument.defaultView!
const active=()=>(host.getRootNode() as ShadowRoot).activeElement as HTMLElement|null
const mobile=win.matchMedia('(max-width:810px)')
const calm=win.matchMedia('(prefers-reduced-motion: reduce)')
const preferences=shelf.preferences(host.dataset.theme)
const newest=v.index.length-1
let time=newest,corrections=tools.corrections??[]
let pen:ReturnType<typeof pencil>|undefined
let move=preferences.move&&!calm.matches,large=preferences.large,closed=false,wide=false
host.style.setProperty('--scale',large?'1.17':'1')
let route:Route={type:'home'}
type Held={open:boolean[];route:Route;top:number;places:Places;closed:boolean;wide:boolean;focus:number}
let trail:Held[]=[]
let chart:ReturnType<typeof constellation>|undefined
let reader:HTMLElement
let dialog:HTMLDialogElement|undefined
let lastFocus:HTMLElement|undefined
const latest=()=>time===newest
// Use only editions already admitted by this chat's compiler. Later corrections
// at the same position take precedence. An empty latest draft stays empty.
const unique=new Map(v.stages.filter(s=>s.at>=0&&s.at<=newest).map(s=>[s.at,s]))
function page(){
 const original=at(v,time)
 const stage=original.asOf===undefined?undefined:unique.get(original.asOf)
 const rows=corrections.find(entry=>entry.at===stage?.at)?.rows
 return {...original,rows:[] as Correction[],...stage&&rows?.length?corrected(stage,rows):undefined}
}
let now=page()
const editions=[...unique.values()].filter(s=>s.profiles.some(p=>p.intro.length)||
  s.frame?.chapters.some(c=>c.turns.length)).sort((a,b)=>a.at-b.at)
const canCompare=editions.length>1&&editions[editions.length-1].at===now.asOf
const label=()=>route.type==='home'?'卷首':route.type==='person'?'人物':route.type==='cross'?'两线交汇':route.type==='pair'?'两人往来':'往事'
function close(){
 pen?.cancel()
 if(!dialog)return
 const d=dialog
 d.close();d.remove();dialog=undefined
 lastFocus?.focus({preventScroll:true})
}
function popup(title:string){
 const prev=dialog?lastFocus:active()??undefined
 close();lastFocus=prev
 const sheet=box('popup-body')
 const d=el('dialog','popup',box('dialog-head',el('h2','',title),ib('close','关闭',close)),sheet)
 dialog=d;d.setAttribute('aria-label',title)
 d.addEventListener('cancel',e=>{e.stopPropagation();e.preventDefault();close()})
 d.addEventListener('click',e=>{if(e.target===d)close()})
 d.addEventListener('close',event=>event.stopPropagation())
 put(host,d);d.showModal()
 return sheet
}
function choice(title:string,act:()=>void,active=false){
 const b=btn('choice',title,act,title,active?icon('check'):icon('go',15))
 b.setAttribute('aria-pressed',String(active));return b
}
function index(tab:'people'|'stories'|'all'='all'){
 const f=now.frame
 const sheet=popup(tab==='people'?'人物图谱':tab==='stories'?'故事脉络':'书中查找')
 const q=el('input')
 q.type='search';q.autocomplete='off';q.spellcheck=false;q.placeholder=tab==='people'?'查找称呼':tab==='stories'?'查找篇名':'查找人物、篇名或往事'
 q.setAttribute('aria-label',q.placeholder)
 const hits=box('results')
 put(sheet,box('searchbar',icon('search',19),q),hits)
 const draw=()=>{
    const s=q.value.trim().toLowerCase(), match=(x:string)=>x.toLowerCase().includes(s)
    hits.replaceChildren()
    if(tab!=='stories'){
      const portraits=now.profiles.filter(p=>match(p.name)||tab==='all'&&
        [...p.intro,...p.together,...p.memories.flatMap(m=>[m.title,m.text])].some(match))
      const plain=now.people.filter(match).filter(n=>!now.profiles.some(p=>p.name===n))
      const found=plain.filter(n=>f?.people.some(p=>p.name===n))
      const rest=plain.filter(n=>!f?.people.some(p=>p.name===n))
      if(portraits.length)put(hits,section('卷中人'),names(portraits.map(p=>p.name),visit))
      if(found.length)put(hits,section('相关篇目'),names(found,visit))
      if(rest.length)put(hits,section('名录中的其他称呼'),names(rest,visit))
    }
    if(f&&tab!=='people'){
      const titles=f.chapters.filter(t=>match(t.title)||tab==='all'&&t.turns.some(c=>match(c.text)))
      if(titles.length)put(hits,section('卷中往事'))
      for(const t of titles)put(hits,showChapter(t,visit,match(t.title)?undefined:t.turns.find(c=>match(c.text))?.key))
      const intersections=f.contacts.filter(c=>[c.a,c.b].some(i=>match(f.chapters.find(t=>t.id===i)!.title))||!!c.note&&match(c.note))
      if(intersections.length)put(hits,section('故事交汇'))
      for(const c of intersections){
        const title=(id:number)=>f.chapters.find(t=>t.id===id)!.title
        const pair=[title(c.a),title(c.b)]
        const hint=c.note&&f.contacts.some(x=>x!==c&&[c.a,c.b].includes(x.a)&&[c.a,c.b].includes(x.b))?c.note:''
        put(hits,btn('jump duo',hint||pair.join(' 与 '),()=>visit({type:'cross',cid:c.id}),icon('weave'),box('',pair[0],el('br'),pair[1],hint?para('hint',hint):null),icon('go',15)))
      }
    }
    if(!hits.childElementCount)put(hits,para('hint',s?'没找到相关的记录。':'这个时候还没有相应的记录。'))
 }
 q.oninput=draw;draw()
 if(tab==='all'&&!mobile.matches)q.focus()
}
const kindName=()=>now.kind==='edited'?'人工编校':now.kind==='direct'?(now.recent?'史官近稿':'史官原稿'):now.kind==='withdrawn'?'部分撤回':'本地名录'
function info(){
 const sheet=popup('关于这卷故事')
 const message=now.kind==='edited'?'这份读本另有人工编校。史官最初的文字保留在原稿中。':
   now.kind==='direct'?'史官一次整理了人物和往事。这里保留史官原稿，转述可能有误。':
   now.kind==='withdrawn'?'有几笔文字已经撤回。原有稿件单独存放。':'名录只记下公开剧情里出现的称呼，尚未整理成文。'
 put(sheet,para('detail',message),
   now.missingReply?para('detail','整理这期时，史官没能读到部分回复。若有前后接不上的地方，可以回原聊天翻看当时的经过。'):null,
   now.recent?para('detail','全篇超出了这次编剧的上下文预算，史官只读了最近一段。更早的人和事可能没有写到。'+(canCompare?'可以在往期整理里翻看旧稿。':'')):null,
   section('星图读法'),
   para('detail','实心圆点是人物小传，空心圆点可查篇目或名录。菱形是篇名。两人出现在同一篇，未必相识。点开故事间的连线，可以对读交汇的两段。'),
   now.frame?.pairs?.length?para('detail','选中一个人，点两人之间的线，能按篇目顺序读到史官写下的往来。'):null,
   section('本地阅读'),
   para('detail','打开和翻阅绘卷不会调用模型。只有请史官整理或开启自动整理，才会把公开剧情发给编剧模型。读本中的文字只供回顾。'))
 if(now.rows.length)put(sheet,para('detail subdued','这期有你的更正。点「我改过」可以查看原文或还原。'))
 if(now.frame?.amended)put(sheet,para('detail subdued','部分段落已暂时撤下。'))
}
function changeEdition(next:number){
 if(next===time)return close()
 saveCurrent()
 const person=route.type==='person'?route.name:undefined
 close()
 time=next;now=page()
 // A chapter number or link in one draft has no meaning in another.
 route=person&&now.people.includes(person)?{type:'person',name:person}:{type:'home'}
 trail=[];wide=false;closed=route.type==='person'&&mobile.matches
 paint()
 reader.focus({preventScroll:true})
}
function moment(){
 if(!canCompare)return
 const sheet=popup('往期整理')
 put(sheet,para('detail','各期只收录当时的整理和称呼。翻阅旧稿不会改变聊天。'))
 for(let i=editions.length-1;i>=0;i--){
   const stage=editions[i]
   const current=i===editions.length-1
   const chapter=stage.frame?.chapters[0]?.title
   const hint=chapter?'《'+chapter+'》':stage.profiles[0]?.name
   const person=route.type==='person'?route.name:undefined
   const portrait=person&&stage.profiles.some(p=>p.name===person)
   const title=(current?'最近一期':'第 '+(i+1)+' 期')+(stage.recent?' · 近况':'')+(portrait?' · 有'+person+'的小传':hint?' · '+hint:'')
   put(sheet,choice(title,()=>changeEdition(current?newest:stage.at),stage.at===now.asOf))
 }
}
function crossings(ids?:number[]){
 const sheet=popup('故事交汇'),f=now.frame!
 const list=ids?ids.map(id=>f.contacts[id]):f.contacts
 for(const c of list){
   const pair=[c.a,c.b].map(id=>f.chapters.find(t=>t.id===id)!.title)
   put(sheet,btn('jump duo',c.note??pair.join(' 与 '),()=>visit({type:'cross',cid:c.id}),icon('weave',17),
     box('duo-text',span('pair-title',pair.join('　·　')),c.note?para('duo-note',c.note):null),icon('go',15)))
 }
}
function storeSettings(){
 shelf.settings({...preferences,theme:host.dataset.theme!,move,large})
}
function saveCurrent(){
 if(!preferences.keep||route.type==='home'||!reader||wide||!reader.isConnected)return
 const opened=[...reader.querySelectorAll('details')].map(d=>d.open)
 shelf.remember(v,time,{route,offset:reader.scrollTop,closed,opened})
}
function settings(){
 const sheet=popup('阅读设置')
 put(sheet,section('字号与动效'),choice('放大阅读文字',()=>{
    large=!large;host.style.setProperty('--scale',large?'1.17':'1');storeSettings();settings()
 },large),choice('星图轻动',()=>{motion();settings()},move),
 section('续读'),choice('记住阅读位置',()=>{
   preferences.keep=!preferences.keep
   if(!preferences.keep)shelf.forget(v)
   else saveCurrent()
   storeSettings();close()
   if(route.type==='home')paint()
   settings()
 },preferences.keep),
 para('hint',!preferences.keep?'关闭后不保留书签。':'只在本次使用期间保留书签，刷新酒馆后清除。'),
 section('读本'),choice('查看说明',info))
 if(!wide)pen?.menu(sheet)
}
// Do not replace the active button. Losing focus to the chat after a click
// makes the next shortcut bypass the modal and Escape close the entire book.
function updateTool(selector:string,next:HTMLButtonElement){
 const tool=app.querySelector<HTMLButtonElement>(selector)
 if(!tool)return
 tool.title=next.title
 tool.setAttribute('aria-label',next.getAttribute('aria-label')!)
 tool.replaceChildren(...next.childNodes)
}
function motion(){
 move=!move;chart?.setMotion(move);storeSettings()
 updateTool('.movement',motionBtn())
}
function motionBtn(){return ib(move?'pause':'select',move?'暂停轻动':'开启轻动',motion,'movement')}
const reduceMotion=()=>{if(calm.matches&&move)motion()}
calm.addEventListener('change',reduceMotion)
function home(){close();route={type:'home'};trail=[];closed=wide=false;paint()}
function toHome(){saveCurrent();home()}
function hold():Held{
 return {open:[...reader.querySelectorAll('details')].map(d=>d.open),route,closed,wide,top:reader.scrollTop,places:chart?.capture()??new Map(),focus:Array.from(app.querySelectorAll('button')).findIndex(b=>b===active())}
}
function updateCorrections(next:Corrections){
 if(JSON.stringify(corrections)===JSON.stringify(next))return
 close()
 const rec=hold()
 corrections=next;now=page()
 paint({...rec,focus:-1})
 reader.focus({preventScroll:true})
}
function visit(to:Route,showMap=false){
 close()
 if(to.type==='home')return toHome()
 if(JSON.stringify(route)===JSON.stringify(to)){
   if(showMap){closed=false;resize();return}
   if(wide||mobile.matches&&!closed){closed=mobile.matches;wide=false;resize()}
   reader.scrollTop=0;return
 }
 saveCurrent()
 trail.push(hold())
 // Keep the reader's folded view as they follow a link. Home resets it.
 route=to;closed=!showMap&&(closed||mobile.matches);wide=showMap&&wide;paint()
}
function resume(mark:shelf.Bookmark){
 trail=[{route:{type:'home'},open:[],top:0,closed:false,wide:false,focus:-1,places:new Map()}]
 route=mark.route;closed=mark.closed;wide=false
 paint({route,closed,open:mark.opened,top:mark.offset,wide:false,places:new Map(),focus:-1})
 reader.focus({preventScroll:true})
}
function retreat(){
 saveCurrent()
 const rec=trail.pop()
 if(!rec)return home()
 route=rec.route;closed=rec.closed;wide=rec.wide
 paint(rec)
}
function resize(){
 app.classList.toggle('folded',closed)
 app.classList.toggle('wide',wide)
 const home=app.querySelector<HTMLElement>('.home')
 if(home)home.hidden=route.type==='home'&&!closed
 updateTool('.fold',foldButton())
 updateTool('.zoom',zoomButton())
}
function foldButton(){
 const word=closed?'展开图谱':'收起图谱'
 return btn('fold',word,()=>{closed=!closed;wide=false;resize();saveCurrent()},icon(closed?'down':'up',16),word)
}
function zoomButton(){
 return ib('fit',wide?'退出大图':'放大图谱',()=>{saveCurrent();wide=!wide;closed=false;resize()},'zoom')
}
function paint(rec?:Held){
 pen?.cancel()
 chart?.destroy();chart=undefined
 const {frame:f,people}=now
 const tabs=box('graph-tabs'),stage=box('canvas'),hint=box('graph-legend')
 const lead=f?.chapters.find(t=>t.id===f.lead)
 const mentioned=new Set(f?.people.filter(p=>lead&&p.threads.includes(lead.id)).map(p=>p.name))
 const chosen=now.profiles.find(p=>p.together.length&&mentioned.has(p.name)&&lead?.title.includes(p.name))??
   now.profiles.find(p=>p.together.length&&mentioned.has(p.name)&&p.memories.length)??now.profiles.find(p=>p.together.length)??now.profiles[0]
 const selected=route.type==='person'?route.name:undefined
 const current=route.type==='home'?chosen:now.profiles.find(p=>p.name===selected)
 const design=diagram(f,people,route,visit,new Set(now.profiles.map(p=>p.name)),current?.name,ids=>crossings(ids))
 const explain=(t:string)=>hint.textContent=t
 explain(design.hint)
 const {type}=route
 const inStory=type==='story'||type==='cross'
 // Switch the drawing and the page in place. Prefer the person or story
 // currently being read. The full directory remains available for lookup.
 const inPeople=type==='person'||type==='pair'
 const chapter=f&&(currentChapter(f,route)??f.chapters.find(t=>t.id===f.lead))
 const characters=chapter?f?.people.filter(p=>p.threads.includes(chapter.id))??[]:[]
 const person=(inStory?characters.find(p=>now.profiles.some(q=>q.name===p.name))??characters[0]:undefined)
   ??chosen??now.profiles[0]
 const who=person?.name??people[0]
 function tab(t:string,act:()=>void,on:boolean,enabled=true){
   const b=btn('tab'+(on?' selected':''),t,act,t)
   if(on)b.setAttribute('aria-current','page')
   b.disabled=!enabled
   return b
 }
 put(tabs,tab('总览',toHome,type==='home'),
   tab('人物图谱',()=>visit(inPeople?route:{type:'person',name:who,id:chapter?.id},true),inPeople,!!who),
   tab('故事脉络',()=>visit(inStory?route:{type:'story',id:chapter!.id},true),inStory,!!chapter))
 const bottom=box('graph-base',btn('all-index','全卷目录',()=>index(),icon('list',18),'目录'),hint,box('canvas-tools',inStory?null:motionBtn(),inStory?null:ib('orbit','复位图谱',()=>chart?.home()),zoomButton()))
 const graph=box('graph',stage,bottom);background(graph)
 const badge=kindName()+(now.rows.length?' · 有更正':'')
 host.dataset.state=now.kind
 const book=span('book-name',span('',v.label))
 const issue=latest()?'往期整理':'旧稿 · 第 '+(editions.findIndex(e=>e.at===time)+1)+' 期'
 const historic=canCompare?btn('time-top'+(latest()?'':' historic'),issue,moment,icon('time',17),span('',issue)):null
 if(historic)historic.title=issue
 const header=el('header','',tabs,book,
   box('head-tools',btn('editor-chip','关于这卷故事',info,span('led'),badge),historic,
    ib('search','查找人物与往事',()=>index()),ib('settings','阅读设置',settings),tools.author))
 const back=trail.length?btn('back','返回',retreat,icon('back',17),'返回'):btn('back','翻阅目录',()=>index(),icon('unroll',17),'卷中目录')
 const where=span('where',type==='story'&&f?currentChapter(f,route)?.title:type==='home'?badge:label())
 const mark=type==='home'&&preferences.keep?shelf.readMark(v,time):undefined
 const feature=mark?btn('resume','接着读',()=>resume(mark),icon('pin',16),'接着读'):type==='home'?null:where
 const top=box('reading-nav',back,feature,span('grow'),foldButton(),
   btn('home','回到总览',toHome,icon('orbit',17),'回到总览'))
 const previous=trail[trail.length-1]?.route
 const origin=previous?.type==='story'?{id:previous.id,back:retreat}:undefined
 const leaf=type==='home'&&(chosen||f?.chapters.length)?front(f,chosen,visit,()=>crossings()):
   read(f,route,people,visit,info,current,now.profiles,()=>index('people'),origin)
 const smallBadge=btn('edition-stamp',badge,info,badge)
 leaf.querySelector('.brow')?.appendChild(smallBadge)
 if(type==='home'&&now.missingReply){
   const label='有一段回复，史官没读到'
   leaf.prepend(btn('notice dated',label,info,icon('book',16),label,icon('go',14)))
 }
 if(type==='home'&&!chosen&&!f?.chapters.length){
   const invitation=btn('invite','请史官整理',tools.prompt,icon('unroll',18),'请史官整理',icon('go',14))
   leaf.querySelector('.lucid')?.after(invitation)
 }
 if(!latest()){
   const note=btn('notice dated','回到最近一期',()=>changeEdition(newest),icon('time',16),issue,' · 回到最近一期',icon('go',14))
   leaf.prepend(note)
 }else if(now.asOf!==undefined&&now.n>now.asOf){
   leaf.prepend(btn('notice dated','查看史官整理',tools.prompt,icon('time',16),'上次整理后，仅名录有更新',icon('go',14)))
 }
 // One tap from an older name to the most recent earlier profile.
 // A different edition stays separate, even for identical names.
 if(canCompare && latest() && type==='person' && !current) {
   const earlier=editions.slice(0,-1).reverse().find(s=>s.profiles.some(p=>p.name===selected))
   if(earlier) {
     const lead=leaf.querySelector('.lucid')
     if(lead)lead.textContent='本期没有收录这位人物的小传。'
     const link=btn('notice dated','读往期小传',()=>changeEdition(earlier.at),icon('time',16),'读往期小传',icon('go',14))
     const start=lead??leaf.querySelector('h1')
     if(start)start.after(link)
     else leaf.prepend(link)
   }
 }
 const position=now.asOf
 pen=pencil(leaf,top,kindName(),now.rows,popup,close,position!==undefined&&tools.correct?
   rows=>tools.correct!(v.uid,position,rows):undefined)
 reader=box('reader',leaf);reader.tabIndex=0
 const progress=box('progress')
 const whereRead=reader
 reader.onscroll=()=>{
   if(reader!==whereRead)return
   progress.style.transform='scaleX('+(reader.scrollTop/Math.max(reader.scrollHeight-reader.clientHeight,1))+')'
   saveCurrent()
 }
 reader.addEventListener('toggle',saveCurrent,true)
 app.replaceChildren(header,box('spread',graph,el('main','reading',top,progress,reader)))
 resize()
 if(!people.length&&!f?.chapters.length)put(stage,box('blank-graph',icon('star',32),'卷中尚无人名'))
 else chart=constellation(stage,design,rec?.places??new Map(),move,explain)
 if(rec){
   reader.querySelectorAll('details').forEach((d,i)=>d.open=rec.open[i]??false)
   reader.scrollTop=rec.top
   app.querySelectorAll('button')[rec.focus]?.focus({preventScroll:true})
 }else{
   const anchor=route.type==='story'?route.anchor:null,part=route.type==='person'?route.part:null
   const target=anchor?[...reader.querySelectorAll<HTMLElement>('[data-key]')].find(el=>el.dataset.key===anchor):
     part?reader.querySelector<HTMLElement>('[data-part="'+part+'"]'):null
   if(target){target.scrollIntoView({block:'start'});target.focus({preventScroll:true})}
   else if(trail.length){const h=reader.querySelector('h1')!;h.tabIndex=-1;h.focus({preventScroll:true})}
 }
 if(host.isConnected&&trail.length&&!active()&&!host.querySelector('.scribe[open]')){
   const target=wide?app.querySelector<HTMLButtonElement>('.zoom'):reader
   target?.focus({preventScroll:true})
 }
 saveCurrent()
}
function unwind(e:Event){
 if(dialog||host.querySelector('.scribe[open]'))return
 if(pen?.cancel()){e.preventDefault();return}
 if(wide){wide=false;resize()}else if(trail.length)retreat();else if(closed)toHome();else return
 e.preventDefault()
}
function keydown(e:KeyboardEvent){if(e.key==='Escape'&&!e.isComposing)unwind(e)}
host.addEventListener('keydown',keydown)
host.addEventListener('cancel',unwind)
paint()
return {
 updateCorrections,
 destroy(){
    saveCurrent()
    chart?.destroy()
    close()
    host.removeEventListener('keydown',keydown)
    host.removeEventListener('cancel',unwind)
    calm.removeEventListener('change',reduceMotion)
    app.replaceChildren()
 }
}
}
