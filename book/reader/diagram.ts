import {type Star,type Design} from './map.ts'
import {currentChapter,peopleFor,pairsFor,pairChapters,type Route,type Visit} from './reader.ts'
import {type Frame,type Chapter,thread} from './view.ts'

export function diagram(f:Frame|undefined,list:string[],r:Route,visit:Visit,portraits=new Set<string>(),current?:string,many?:(ids:number[])=>void):Design{
 const linked=new Set(f?.people.map(p=>p.name))
 const name=(n:string,id?:number):Star=>({
   type:'name',id:'n'+n,name:n,reading:n===current,act:()=>visit({type:'person',name:n,id}),
   entry:portraits.has(n)?'portrait':linked.has(n)?'titles':'listed',
   hint:n+' · '+(portraits.has(n)?'人物小传':linked.has(n)?'收录篇目':'仅见名录')
 })
 const story=(t:Chapter):Star=>({type:'story',id:'s'+t.id,name:t.title,act:()=>visit({type:'story',id:t.id})})
 const first=(a:string,b:string)=>Number(b===current)-Number(a===current)||Number(portraits.has(b))-Number(portraits.has(a))
 const alone=[...list].sort(first).map(n=>name(n))
 const selected=f&&currentChapter(f,r)
 if(!f||!selected){
   const design={story:false,branches:[],alone,hint:list.length?'轻拖名字可调整位置':'等待新的相遇'}
   return r.type==='person'?{...design,focus:name(r.name)}:{...design,overview:true}
 }
 function leaves(t:Chapter){
   return peopleFor(f!,t).sort((a,b)=>first(a.name,b.name)||Number(t.title.includes(b.name))-Number(t.title.includes(a.name))||
     Number(b.threads[0]===t.id)-Number(a.threads[0]===t.id)).map(p=>name(p.name,t.id))
 }
 if(r.type==='person'||r.type==='pair'){
   const focus=r.type==='person'?r.name:f.pairs[r.pair].a
   const p=f.people.find(p=>p.name===focus)!
   const routes=pairsFor(f,focus).filter(x=>r.type==='person'||x.pair===r.pair)
   const direct=routes.map(({pair,other})=>({
     root:{...name(other),line:{tip:'读'+focus+'与'+other+'的往来',act:()=>visit({type:'pair',pair})}},leaves:[]
   }))
   const chapters=r.type==='pair'?pairChapters(f,r.pair):[selected,...p.threads.filter(t=>t!==selected.id).map(id=>thread(f,id))]
   const books=chapters.map(t=>({root:story(t),leaves:r.type==='pair'?[]:
     leaves(t).filter(n=>n.name!==focus&&!routes.some(x=>x.other===n.name))}))
   const hint=r.type==='pair'?'点名字读人物，点篇名看全篇':direct.length?'点两人之间的线读往来':'点名字读往事，点篇名看全篇'
   const branches=direct.length?[direct[0],books[0],...direct.slice(1),...books.slice(1)]:books
   return {story:false,focus:name(focus,selected.id),branches,alone:[],hint}
 }
 if(r.type==='story'||r.type==='cross'){
   const contacts=r.type==='cross'?[f.contacts[r.cid]]:f.contacts.filter(c=>c.a===selected.id||c.b===selected.id)
   const branches=contacts.filter((c,i)=>contacts.findIndex(x=>x.a===c.a&&x.b===c.b||x.a===c.b&&x.b===c.a)===i).map(c=>{
      const t=thread(f,c.a===selected.id?c.b:c.a)
      const group=contacts.filter(x=>x.a===c.a&&x.b===c.b||x.a===c.b&&x.b===c.a)
      const tip=group.length>1?'这两篇有 '+group.length+' 处交汇':'两件事怎样交汇'
      return {root:{...story(t),line:{tip,act:()=>many&&group.length>1?many(group.map(g=>g.id)):visit({type:'cross',cid:c.id})}},leaves:[] as Star[]}
   })
   if(r.type==='cross'){
     const c=f.contacts[r.cid]
     return {story:true,focus:story(selected),branches:branches.filter(b=>b.root.id==='s'+c.a),alone:[],hint:'点篇名读完整的故事'}
   }
   return {story:true,focus:story(selected),branches,alone:f.chapters.filter(t=>!branches.find(b=>b.root.id==='s'+t.id)).map(story),
           hint:branches.length?'点连线读交汇，点篇名读往事':'点篇名读往事'}
 }
 const sorted=[selected,...f.chapters.filter(t=>t.id!==selected.id)]
 return {story:false,overview:true,branches:sorted.map(t=>({root:story(t),leaves:leaves(t)})),alone,
         hint:portraits.size?'实心点读人物，空心点查篇目与名录':'点名字读人物，点篇名读故事'}
}
