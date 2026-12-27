import { digest, type Source } from './source'

type Prose = {text:string; refs:string[]}
type Meeting = Prose & {story:number; step:number}
type Pair = {a:string; b:string}
type Step = Prose & {people:string[]; kind?:'revision'|'pending'; meets?:Meeting[]; pairs?:(Pair & {refs:string[]})[]}
export type Story = {id:number; title:string; steps:Step[]}

// Positions are 1-based within the submitted story. Removing the middle of
// a story must never silently move a link to the next paragraph.
type ReadMeeting = {story:number; step:number; text:string; incoming:boolean}
export type ReadStep = {
  step:number
  text:string
  people:string[]
  kind:'event'|'revision'|'pending'
  meets:ReadMeeting[]
  pairs?:Pair[]
}
export type ReadStory = {id:number; title:string; steps:ReadStep[]; interrupted:boolean}
type Unit = {id:string; path:string; refs:string[]}
type Endpoint = {id:number; row:ReadStep; unit:Unit}

const shape = (o:unknown, keys:string[]):o is Record<string,unknown> =>
  !!o && typeof o==='object' && !Array.isArray(o) && Object.keys(o).every(k=>keys.includes(k))
const written = (x:unknown):x is string => typeof x==='string' && !!x.trim()
const number = (x:unknown):x is number => Number.isSafeInteger(x) && Number(x)>=0
export const pairKey = (a:string,b:string)=>JSON.stringify([a,b].sort())

/** Receive only after the parent packet has passed the edition check.
 * This validates cited addresses and editing boundaries, never interpretation. */
export function checkStories(s:Source, raw:unknown, withdrawn:ReadonlySet<string>=new Set()) {
  const stories:ReadStory[] = [], units:Unit[] = [], issues:string[] = []
  const result = {stories,units,issues}
  if(!Array.isArray(raw)) {
    issues.push('stories 需要篇目数组')
    return result
  }
  const names = new Set(s.people)
  function references(x:unknown):x is string[] {
    return Array.isArray(x) && x.length>0 && [...x].every(k=>written(k) &&
      Object.hasOwn(s.lines,k) && written(s.lines[k]) && Number(k.split('.')[0])<=s.through)
  }
  function unit(scope:unknown[], path:string, text:string, refs:string[]):Unit {
    // Independent of array position, key order, line order and unrelated edits.
    const sources=[...new Set(refs)]
    const id=digest([
      s.edition,'story',scope,text.trim(),sources.slice().sort()
    ])
    return {id,path,refs:sources}
  }
  // A separate reading route, never an amendment to the paragraph.
  // Withdrawing it also covers a duplicate with the names reversed.
  function readPairs(row:ReadStep, parent:Unit, raw:unknown) {
    if(raw===undefined)return
    if(!Array.isArray(raw)) {
      issues.push(parent.path+'.pairs 需要对读数组')
      return
    }
    const sources=new Set(parent.refs), seen=new Set<string>()
    for(const [i,p] of raw.entries()) {
      const path=parent.path+'.pairs['+i+']'
      if(!shape(p,['a','b','refs']) || !written(p.a) || !written(p.b) || p.a===p.b ||
         !row.people.includes(p.a) || !row.people.includes(p.b) ||
         !references(p.refs) || !p.refs.every(k=>sources.has(k))) {
        issues.push(path+' 请核对本段对读的两人和依据')
        continue
      }
      const key=pairKey(p.a,p.b)
      if(seen.has(key))continue
      seen.add(key)
      const id=digest([parent.id,'pair',key])
      if(withdrawn.has(id))continue
      units.push({id,path,refs:[...new Set(p.refs)]})
      row.pairs??=[]
      row.pairs.push({a:p.a,b:p.b})
    }
  }
  const counts=new Map<number,number>()
  for(const t of raw)if(number(t?.id))counts.set(t.id,(counts.get(t.id)??0)+1)
  const endpoint = (id:number,step:number)=>id+'.'+step
  const points=new Map<string,Endpoint>()
  const removed=new Set<string>()
  const used=new Set<string>()
  const links:{from:Endpoint; item:unknown; path:string}[]=[]
  for(const [i,t] of raw.entries()) {
    const base='stories['+i+']'
    if(!shape(t,['id','title','steps','pairs']) || !number(t.id) || counts.get(t.id)!==1 ||
       !written(t.title) || !Array.isArray(t.steps) || !t.steps.length) {
      issues.push(base+' 请核对篇号、题名和正文结构')
      continue
    }
    if(t.pairs!==undefined)issues.push(base+'.pairs 只能标在对应段落')
    const steps:ReadStep[]=[]
    for(const [j,p] of t.steps.entries()) {
      const path=base+'.steps['+j+']'
      if(!shape(p,['text','refs','people','kind','meets','pairs']) || !written(p.text) ||
         !references(p.refs) || !Array.isArray(p.people) ||
         ![...p.people].every(n=>written(n) && names.has(n)) ||
         p.kind!==undefined && p.kind!=='revision' && p.kind!=='pending') {
        issues.push(path+' 请核对段落、称呼和行号')
        continue
      }
      const people=[...new Set<string>(p.people)]
      const u=unit(['paragraph',t.id,people.slice().sort()],path,p.text,p.refs)
      const key=endpoint(t.id,j+1)
      if(withdrawn.has(u.id)) {
        removed.add(key)
        continue
      }
      if(used.has(u.id)) {
        issues.push(path+' 与同篇另一段重复')
        continue
      }
      used.add(u.id)
      units.push(u)
      const row:ReadStep={step:j+1,text:p.text,kind:p.kind??'event',people,meets:[]}
      steps.push(row)
      readPairs(row,u,p.pairs)
      const from={id:t.id,row,unit:u}
      points.set(key,from)
      if(p.meets===undefined)continue
      if(!Array.isArray(p.meets))issues.push(path+'.meets 需要交汇数组')
      else for(const [k,item] of p.meets.entries())links.push({from,item,path:path+'.meets['+k+']'})
    }
    if(!steps.length)continue
    // The caption has no independent sources. Do not leave a contested
    // reading in the index just because another paragraph survived.
    const interrupted=steps.length!==t.steps.length
    stories.push({id:t.id,title:interrupted?'第'+(i+1)+'篇往事':t.title,steps,interrupted})
  }

  // Resolve explicit endpoints after withdrawals, never by name, proximity,
  // shared citations or matching topics. A pair of stories can meet again.
  const joins=new Map<string,{from:Endpoint;to:Endpoint;text:string;unit:Unit}[]>()
  for(const {from,item:m,path} of links) {
    if(!shape(m,['story','step','text','refs']) || !number(m.story) || m.story===from.id ||
       !number(m.step) || !m.step || !written(m.text) || !references(m.refs)) {
      issues.push(path+' 请核对交汇及其指向')
      continue
    }
    const target=endpoint(m.story,m.step)
    if(removed.has(target))continue
    const to=points.get(target)
    const refs=new Set(m.refs)
    if(!to || !from.unit.refs.some(k=>refs.has(k)) || !to.unit.refs.some(k=>refs.has(k))) {
      issues.push(path+' 未能对应两篇的具体段落及双方依据')
      continue
    }
    const key=[endpoint(from.id,from.row.step),target].sort().join('/')
    const pair=joins.get(key)??[]
    pair.push({from,to,text:m.text,unit:unit(['meeting',from.unit.id,to.unit.id],path,m.text,m.refs)})
    joins.set(key,pair)
  }
  for(const entries of joins.values()) {
    if(entries.length>1) {
      for(const e of entries)issues.push(e.unit.path+' 同一对段落重复交汇，请核对方向')
      continue
    }
    const {from,to,text,unit:u}=entries[0]
    if(withdrawn.has(u.id))continue
    units.push(u)
    from.row.meets.push({story:to.id,step:to.row.step,text,incoming:false})
    to.row.meets.push({story:from.id,step:from.row.step,text,incoming:true})
  }
  return result
}
