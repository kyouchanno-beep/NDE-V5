import {btn,box,el,icon,para,passage,put,span} from './dom.ts'
import {personPath,storyPath,contactPath} from './errata.ts'
import type {Portrait} from './portrait.ts'
import {thread,allTurns,type Frame,type Turn,type Chapter,type Contact} from './view.ts'

export type Route =
 | {type:'home'}
 | {type:'story';id:number;anchor?:string}
 | {type:'person';name:string;id?:number;via?:string;part?:'together'|'memories'}
 | {type:'pair';pair:number}
 | {type:'cross';cid:number}
export type Visit=(where:Route)=>void
export function currentChapter(f:Frame,r:Route):Chapter|undefined{
 if(r.type==='person'){
   const ids=f.people.find(p=>p.name===r.name)?.threads
   if(!ids?.length)return
   return thread(f,r.id!==undefined&&ids.includes(r.id)?r.id:ids[0])
 }
 if(r.type==='pair')return pairChapters(f,r.pair)[0]
 if(r.type==='cross')return thread(f,f.contacts[r.cid].b)
 return thread(f,r.type==='story'?r.id:f.lead)
}
export const section=(title:string)=>el('h3','section',span('',title),span('wire'))
export const peopleFor=(f:Frame,t:Chapter)=>f.people.filter(p=>p.threads.includes(t.id))
// Only the editor's explicit index can open a shared reading. Neither
// names in (possibly corrected) prose nor sharing a chapter create a path.
export const pairsFor=(f:Frame,n:string)=>(f.pairs??[]).flatMap(({a,b},pair)=>
 a===n||b===n?[{pair,other:a===n?b:a}]:[])
export function pairChapters(f:Frame,pair:number){
 const keys=new Set(f.pairs[pair].turns)
 return f.chapters.filter(t=>t.turns.some(c=>keys.has(c.key)))
}
export const showChapter=(t:Chapter,go:Visit,anchor?:string)=>btn('jump','读《'+t.title+'》',()=>go({type:'story',id:t.id,anchor}),icon('diamond'),span('',t.title),icon('go',15))
export function names(list:string[],go:Visit){
 const group=box('names')
 for(const n of list)put(group,btn('name-link',n,()=>go({type:'person',name:n}),span('seed'),n))
 return group
}
function eyebrow(label:string){return box('brow',icon('diamond',17),label)}
function jumpTo(key:string,root:HTMLElement){
 const target=[...root.querySelectorAll<HTMLElement>('[data-key]')].find(p=>p.dataset.key===key)
 if(target){target.scrollIntoView({block:'start'});target.focus({preventScroll:true})}
}
function prose(t:Turn,f:Frame,r:Route,go:Visit,flags=true) {
 const p=passage(storyPath(t.key))
 p.dataset.key=t.key
 p.tabIndex=-1
 const chars=f.people.filter(x=>x.name&&x.turns.includes(t.key)).map(x=>x.name).sort((a,b)=>b.length-a.length)
 const first=new Set<string>()
 let i=0
 // Format only the names attested for this paragraph. Preserve the edition verbatim.
 while(i<t.text.length){
   const next=chars.map(n=>({n,i:t.text.indexOf(n,i)})).filter(x=>x.i>=0).sort((a,b)=>a.i-b.i)[0]
   if(!next){put(p,t.text.slice(i));break}
   const n=next.n
   put(p,t.text.slice(i,next.i))
   if(first.has(n))put(p,n)
   else if(r.type==='person'&&r.name===n)put(p,el('strong','self',n))
   else put(p,btn('intext',n,()=>go({type:'person',name:n,id:t.line,via:t.key}),n))
   first.add(n);i=next.i+n.length
 }
 const wrap=box('stanza')
 if(flags&&(t.kind==='pending'||t.kind==='revision'))put(wrap,box('rubric',icon(t.kind==='pending'?'clock':'flip',15),t.kind==='pending'?'当时未定':'改口'))
 put(wrap,p)
 return wrap
}

function local(root:HTMLElement,n:string|undefined,list:string[],go:Visit){
 put(root,eyebrow(n?'卷中人':'卷首'),el('h1','',n??'卷中人'),
   para('lucid',n?'这份名录只记下了称呼，尚无此人的小传。':list.length?'名录记下了这些称呼。请史官整理后，就能从名字读到往事。':'新遇见的人会陆续出现在这里。'))
 const others=list.filter(x=>x!==n)
 if(others.length)put(root,section(n?'同卷名录':'已见称呼'),names(others,go))
}
function subhead(title:string){return el('h2','section',span('',title),span('wire'))}
function sectionAt(title:string,key:string){const h=subhead(title);h.dataset.part=key;h.tabIndex=-1;return h}
function pairLinks(f:Frame|undefined,name:string,go:Visit){
 const links=f&&pairsFor(f,name)
 if(!links?.length)return null
 const row=box('names exchanges')
 for(const {pair,other} of links){
   const label='与'+other+'的往来'
   put(row,btn('text-link',label,()=>go({type:'pair',pair}),
     links.length===1?icon('people',16):null,links.length===1?label:other,icon('go',13)))
 }
 if(links.length===1)return row
 return el('details','exchange-index',el('summary','',icon('people',16),'两人往来',
   span('partners',links.map(x=>x.other).join('、')),icon('down',14)),row)
}
function portraitText(root:HTMLElement,person:Portrait,f:Frame|undefined,go:Visit,related?:HTMLElement){
 const brow=eyebrow('卷中人')
 put(root,brow,el('h1','',person.name),...person.intro.map((text,i)=>passage(personPath(person.name,'intro',i),'portrait-intro',text)))
 put(root,pairLinks(f,person.name,go))
 if(person.together.length)put(root,sectionAt('与你相处','together'),...person.together.map((text,i)=>passage(personPath(person.name,'together',i),'portrait-together',text)))
 if(related)put(root,related)
 if(!person.memories.length)return
 put(root,sectionAt('往事小记','memories'))
 for(const [i,m] of person.memories.entries()){
   const note=el('section','memory',box('memory-title',el('h3','',m.title)),passage(personPath(person.name,'memories',i),'',m.text))
   const t=f?.chapters.find(c=>c.id===m.chapter&&c.turns.some(x=>x.key===m.anchor))
   if(t)put(note,btn('text-link memory-chapter','读《'+t.title+'》',()=>go({type:'story',id:t.id,anchor:m.anchor}),
      icon('book',16),span('',t.title),icon('go',13)))
   put(root,note)
 }
}

function personPage(root:HTMLElement,f:Frame|undefined,r:Extract<Route,{type:'person'}>,list:string[],go:Visit,person?:Portrait){
 const who=f?.people.find(p=>p.name===r.name)
 const selected=f&&currentChapter(f,r)
 const chapters=selected&&who&&f?[selected,...who.threads.filter(id=>id!==selected.id).map(id=>thread(f,id))]:[]
 const profile=person?.name===r.name&&person.intro.length?person:undefined
 if(!profile&&!chapters.length)return local(root,r.name,list,go)
 root.classList.add('portrait')
 // Read the very same paragraph whether arriving from a person,
 // a pair or the story. A marker belongs to that passage. It says
 // nothing about who spoke, witnessed or accepted the change.
 const entries=chapters.map(t=>{
   const here=t.turns.filter(turn=>who?.turns.includes(turn.key))
   const first=here[0]
   const chapter=showChapter(t,go,first===t.turns[0]?undefined:first?.key)
   const changes=here.filter(turn=>turn.kind==='revision'||turn.kind==='pending')
   if(!changes.length)return chapter
   const jumps=changes.map(turn=>{
     const label=turn.kind==='revision'?'改口处':'当时未定'
     const pos=changes.filter(other=>other.kind===turn.kind)
     const title=pos.length>1?label+' '+(pos.indexOf(turn)+1):label
     const link=btn('text-link','读《'+t.title+'》的'+title,()=>go({type:'story',id:t.id,anchor:turn.key}),
       icon(turn.kind==='revision'?'flip':'clock',15),title,icon('right',14))
     link.dataset.turn=turn.key
     return link
   })
   return box('passage-entry',chapter,box('names passage-jumps',...jumps))
 })
 const related=entries.length?el('details','portrait-index',
     el('summary','',icon('unroll',16),'相关篇目',icon('down',14)),...entries):undefined
 if(profile)portraitText(root,profile,f,go,related)
 else put(root,eyebrow('收录篇目'),el('h1','',r.name),pairLinks(f,r.name,go))

 // Keep the exact passage the reader came from, without repeating the chapter.
 const via=selected?.turns.find(t=>t.key===r.via&&who?.turns.includes(t.key))
 if(via&&selected&&f){
   put(root,el('details','reprise',
     el('summary','',icon('book',16),'刚才读到的那一段',icon('down',14)),
     prose(via,f,r,go),
     btn('text-link','从这段读起',()=>go({type:'story',id:selected.id,anchor:via.key}),'从这段读起',icon('right',15))))
 }
 if(!profile&&entries.length)put(root,box('portrait-index',...entries))
 const similar=list.filter(n=>n!==r.name&&(r.name.includes(n)||n.includes(r.name)))
 if(similar.length){
   put(root,el('details','similar',el('summary','',icon('search',15),'相近的称呼',icon('down',14)),
     para('hint','名字有重叠，身份尚未合并。'),names(similar,go)))
 }
 const nearby=chapters.length&&f?[...new Set(chapters.flatMap(t=>peopleFor(f,t).map(p=>p.name)))]:list
 const others=nearby.filter(n=>n!==r.name&&!similar.includes(n))
 if(others.length){
   const title=chapters.length?'同篇人物':'同卷名录'
   put(root,el('details','more-names',el('summary','',icon('people',16),title,icon('down',14)),names(others,go)))
 }
 put(root,box('colophon',icon('diamond',17)))
}
function nav(root:HTMLElement,items:Turn[]){
 const bar=box('jumps')
 for(const t of items){
    if(t.kind!=='revision'&&t.kind!=='pending')continue
    if(items.find(x=>x.kind===t.kind)!==t)continue
    const label=t.kind==='pending'?'未竟之事':'改口处'
    put(bar,btn('text-link',label,()=>jumpTo(t.key,root),icon(t.kind==='pending'?'clock':'flip',15),label))
 }
 return bar
}

function contactLink(f:Frame,c:Contact,id:number,go:Visit){
 const other=thread(f,c.a===id?c.b:c.a)
 const repeated=f.contacts.filter(x=>(x.a===id&&x.b===other.id)||(x.b===id&&x.a===other.id)).length>1
 const text=repeated&&c.note?other.title+' · '+c.note:other.title
 return btn('jump crossing',text+' · 交汇',()=>go({type:'cross',cid:c.id}),icon('weave'),span('',text),icon('go',15))
}
function pairRead(root:HTMLElement,f:Frame,r:Extract<Route,{type:'pair'}>,go:Visit,info:()=>void){
 const {a,b,turns}=f.pairs[r.pair]
 const linked=new Set(turns),chapters=pairChapters(f,r.pair)
 const person=(name:string)=>btn('intext','读'+name+'的人物页',()=>go({type:'person',name}),name)
 put(root,eyebrow('两人往来'),el('h1','exchange-title',person(a),' 与 ',person(b)))
 // Use the edition's order, not a conjectured chronology. Keep the whole
 // paragraph and its original address. Let the reader unfold gaps in place.
 for(const t of chapters){
   const first=t.turns.findIndex(c=>linked.has(c.key))
   const part=box('junction')
   put(part,btn('from','读《'+t.title+'》',()=>go({type:'story',id:t.id,anchor:first?t.turns[first].key:undefined}),
     icon('diamond',16),t.title,icon('go',14)))
   let next=first
   for(const [i,c] of t.turns.entries()){
     if(!linked.has(c.key))continue
     if(i>next)put(part,el('details','alongside',el('summary','',icon('book',16),'其间的事',icon('down',14)),
       ...t.turns.slice(next,i).map(x=>prose(x,f,r,go))))
     put(part,prose(c,f,r,go))
     next=i+1
   }
   put(root,part)
 }
 if(chapters.some(t=>t.interrupted))put(root,btn('notice','整理说明',info,icon('notes',15),'部分说法暂未收录',icon('go',13)))
 put(root,box('colophon',icon('diamond',17)))
}
type StoryOrigin={id:number;back:()=>void}
function crossSource(t:Chapter,turn:Turn,c:Contact,go:Visit,origin?:StoryOrigin){
 const link=(action:string,visit:()=>void)=>{
   const label=action+' · '+t.title
   return btn('from',label,visit,icon('diamond',16),span('',label),icon('go',14))
 }
 const open=(anchor?:string)=>()=>go({type:'story',id:t.id,anchor})
 // Only a direct trip from one of these chapters has an original place
 // to restore. An independently opened crossing still points at its sources.
 if(origin&&(origin.id===c.a||origin.id===c.b)){
   if(origin.id===t.id)return link('回到原处',origin.back)
   const here=t.turns.indexOf(turn)
   const outside=(p:Turn)=>!c.across.includes(p.key)
   const after=t.turns.slice(here+1).find(outside)
   if(after)return link('读下文',open(after.key))
   const before=t.turns.slice(0,here).find(outside)
   if(before)return link('读上文',open(before===t.turns[0]?undefined:before.key))
 }
 return link('看原段',open(turn===t.turns[0]?undefined:turn.key))
}
function crossRead(root:HTMLElement,f:Frame,r:Extract<Route,{type:'cross'}>,go:Visit,origin?:StoryOrigin){
 const c=f.contacts[r.cid]
 const a=thread(f,c.a),b=thread(f,c.b)
 put(root,eyebrow('故事交汇'),el('h1','dual',a.title,icon('weave',22),b.title))
 if(c.note){
   const note=para('intro',c.note)
   note.dataset.passage=contactPath(c.path)
   put(root,note)
 }
 const all=allTurns(f)
 let last:number|undefined
 // Read the two lines in the original order. Related surrounding chapters
 // stay available without turning temporal proximity into causality.
 for(const k of c.across){
    const turn=all.get(k)!,t=thread(f,turn.line)
    const item=box('junction'+(t.id===b.id?' b':''))
    if(last!==t.id)put(item,crossSource(t,turn,c,go,origin))
    item.dataset.anchor=String(c.path.includes(k))
    put(item,prose(turn,f,r,go,turn.kind==='revision'))
    last=t.id;put(root,item)
 }
 put(root,section('完整读这两件事'),showChapter(a,go),showChapter(b,go))
}
export function read(f:Frame|undefined,r:Route,list:string[],go:Visit,info:()=>void,person?:Portrait,profiles:Portrait[]=[],findNames?:()=>void,origin?:StoryOrigin){
 const root=el('article','leaf')
 if(r.type==='person'){personPage(root,f,r,list,go,person);return root}
 if(!f?.chapters.length){local(root,undefined,list,go);return root}
 if(r.type==='cross'){crossRead(root,f,r,go,origin);return root}
 if(r.type==='pair'){pairRead(root,f,r,go,info);return root}
 const ch=currentChapter(f,r)
 if(!ch){local(root,undefined,list,go);return root}
 const all=allTurns(f)
 const joint=r.type==='home'&&f.opening.length>ch.turns.length
 const scene=joint?f.opening.map(k=>all.get(k)!):ch.turns
 put(root,eyebrow(r.type==='home'?'卷首':'往事'),el('h1','',ch.title))
 if(f.echo&&r.type==='home')put(root,para('intro',f.echo))
 const bar=nav(root,joint?ch.turns:scene)
 if(joint)bar.prepend(btn('text-link','只读本篇',()=>go({type:'story',id:ch.id}),icon('book',16),'只读本篇'))
 const links=f.contacts.filter(c=>c.a===ch.id||c.b===ch.id)
 if(links.length)put(bar,btn('text-link','读交汇',()=>{
   if(links.length===1)go({type:'cross',cid:links[0].id})
   else root.querySelector('.more-connections')?.scrollIntoView({block:'start'})
 },icon('weave',16),'读交汇'))
 if(bar.childElementCount>0)put(root,bar)
 const chapter=box('chapter')
 for(const t of scene){
   const paragraph=prose(t,f,r,go,!joint||t.line===ch.id)
   for(const c of links.filter(k=>k.path.includes(t.key))){
     const other=thread(f,c.a===t.line?c.b:c.a)
     const paired=links.filter(z=>z.a===c.a&&z.b===c.b||z.a===c.b&&z.b===c.a)
     const place=paired.length>1?' · '+(paired.indexOf(c)+1)+' / '+paired.length:''
     const label='交汇 · '+other.title+place
     const row=btn('inline-cross',label,()=>go({type:'cross',cid:c.id}),icon('weave',16),span('',label),icon('go',13))
     if(c.note)row.title=c.note
     put(paragraph,row)
   }
   // Only invert verified, unique links made by storyPortraits. A name
   // in text is insufficient and unlinked memories remain on the person page.
   if(r.type==='story')for(const p of profiles)for(const [i,m] of p.memories.entries()){
     if(m.chapter!==ch.id||m.anchor!==t.key)continue
     const more=el('details','alongside',
       el('summary','',icon('star',15),span('',p.name+'的小记 · '+m.title),icon('down',14)),
       passage(personPath(p.name,'memories',i),'',m.text),
       btn('text-link','读'+p.name+'的人物页',()=>go({type:'person',name:p.name,id:ch.id,via:t.key}),
         icon('people',16),p.name+'的人物页',icon('go',13)))
     put(paragraph,more)
   }
   put(chapter,paragraph)
 }
 put(root,chapter)
 if(ch.interrupted||joint&&scene.some(t=>thread(f,t.line).interrupted))put(root,btn('notice','整理说明',info,icon('notes',15),'部分说法暂未收录',icon('go',13)))
 if(links.length){
   const also=box('more-connections',section('和这段往事交汇'))
   for(const c of links)put(also,contactLink(f,c,ch.id,go))
   put(root,also)
 }
 const participants=peopleFor(f,ch).map(p=>p.name)
 if(participants.length||findNames){
   const heading=section(participants.length?'故事里的人':'卷中人')
   if(findNames&&participants.length<list.length)put(heading,
      btn('text-link more-people','全卷找人',findNames,icon('search',15),'全卷找人'))
   if(participants.length||heading.querySelector('button'))put(root,heading)
   if(participants.length)put(root,names(participants,go))
 }
 if(f.chapters.length>1){
   put(root,section('卷中其他往事'))
   for(const t of f.chapters)if(t.id!==ch.id)put(root,showChapter(t,go))
 }
 put(root,box('colophon',icon('diamond',17)))
 return root
}
