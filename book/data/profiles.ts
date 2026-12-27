import { digest, type Source } from './source'
import type {Portraits,Portrait} from '../reader/portrait'

// This checks addressability, never the truth of a paraphrase. Each independent
// unit can be retracted without deleting other memories from the same day.
type Part={text:string;refs:string[]}
type Moment=Part & {title:string;chapter?:number}
type Entry={name:string;intro:Part[];together:Part[];memories:Moment[]}
type Packet={edition:string;profiles:Entry[]}
type Field='intro'|'together'|'memories'
function address(edition:string,name:string,field:Field,entry:Part|Moment){
 const m=entry as Moment
 return digest([edition,name,field,m.title,m.chapter,entry.text,entry.refs])
}
const shape=(x:unknown,keys:string[])=>typeof x==='object'&&x!==null&&!Array.isArray(x)&&Object.keys(x).every(k=>keys.includes(k))
const written=(t:unknown):t is string=>typeof t==='string'&&!!t.trim()
const list=(x:unknown)=>Array.isArray(x)
function check(s:Source,raw:unknown,withdrawn:ReadonlySet<string>=new Set()):Portraits{
 const input=raw as Packet
 if(!shape(raw,['edition','profiles'])||input.edition!==s.edition||!list(input.profiles))throw Error('人物稿与本次存档材料不相符')
 const seen=new Set<string>(), people:Portrait[]=[]
 for(const [i,p] of input.profiles.entries()){
   if(!shape(p,['name','intro','together','memories'])||!s.people.includes(p.name)||seen.has(p.name)||
    !list(p.intro)||!p.intro.length||!list(p.together)||!list(p.memories))throw Error('称呼或结构无法核对 #'+i)
   seen.add(p.name)
   const accept=(t:Part,j:number,field:Field)=>{
     const isMemo=field==='memories', m=t as Moment
     const bad=()=>new Error('复查文字和依据 #'+i+' '+field+' '+j)
     if(!shape(t,isMemo?['text','refs','title','chapter']:['text','refs'])||!written(t.text)||!list(t.refs)||!t.refs.length||
       !t.refs.every(q=>written(q)&&Object.hasOwn(s.lines,q)))throw bad()
     if(isMemo&&(!written(m.title)||m.chapter!==undefined&&!s.chapters.some(c=>c.id===m.chapter)))throw bad()
     return !withdrawn.has(address(s.edition,p.name,field,t))
   }
   const intro=p.intro.filter((t,k)=>accept(t,k,'intro')).map(t=>t.text)
   const together=p.together.filter((t,k)=>accept(t,k,'together')).map(t=>t.text)
   const memories=p.memories.filter((t,k)=>accept(t,k,'memories')).map(({title,text,chapter})=>({title,text,...(chapter===undefined?{}:{chapter})}))
   // If the identity cannot be backed up, no dependent portrait.
   if(intro.length)people.push({name:p.name,intro,together,memories})
 }
 return {floor:s.through,people}
}


export type Unit = {id:string, path:string, refs:string[]}
export function record(x:unknown): x is Record<string,unknown> {
  return typeof x==='object' && x!==null && !Array.isArray(x)
}
export function exact(x:unknown, keys:string[]): x is Record<string,unknown> {
  return record(x) && Object.keys(x).length===keys.length && keys.every(k=>Object.hasOwn(x,k))
}

const fields = ['intro','together','memories'] as const

// Probe individual parts with the existing validator so that a bad citation
// loses only that part. A surviving introduction is required for the page.
export function checkProfiles(s:Source, profiles:unknown, withdrawn:ReadonlySet<string>){
  const issues:string[] = [], units:Unit[] = [], accepted:Entry[] = []
  const {edition} = s
  const used = new Set<string>()
  if(!Array.isArray(profiles)) {
    return {people:[],issues:['profiles 应为人物数组'],units}
  }
  const counts = new Map<string,number>()
  for(const p of profiles) {
    if(record(p) && typeof p.name==='string') counts.set(p.name,(counts.get(p.name)??0)+1)
  }
  for(const [i,p] of profiles.entries()){
    const root = 'profiles['+i+']'
    if(!exact(p,['name',...fields]) || typeof p.name!=='string' ||
       !s.people.includes(p.name) || counts.get(p.name)!==1 ||
       !fields.every(field=>Array.isArray(p[field])) || !(p.intro as unknown[]).length){
      issues.push(root+' 称呼、重名或结构无法核对')
      continue
    }
    const entry:Entry = {name:p.name,intro:[],together:[],memories:[]}
    for(const field of fields){
      if(field!=='intro' && entry.intro.length===0) break
      for(const [j,part] of (p[field] as unknown[]).entries()){
        const path=root+'.'+field+'['+j+']'
        // For a non-introduction part the validator needs a checked identity.
        const probe = {name:p.name, intro:[entry.intro[0]], together:[], memories:[], [field]:[part]}
        try { check(s,{edition,profiles:[probe]}) }
        catch { issues.push(path+' 文字、篇号或依据无法核对'); continue }
        const item = part as Entry['memories'][number]
        const id = address(edition,p.name,field,item)
        if(withdrawn.has(id)) continue
        if(used.has(id)) { issues.push(path+' 与同页另一笔重复'); continue }
        used.add(id)
        units.push({path,id,refs:[...item.refs]})
        entry[field].push(item)
      }
    }
    if(entry.intro.length) accepted.push(entry)
  }
  const {people} = check(s,{edition,profiles:accepted})
  return {people,issues,units}
}
