import type {Frame,Chapter,Contact} from '../reader/view'
import {pairKey, type ReadStory} from './stories'

export const storyKey=(id:number,step:number)=>'s'+id+'.'+step

/** A drop-in projection for the fourth reader, with no Node runtime or
 * access to raw evidence. Names are explicit reading routes, never inferred
 * acquaintances. Keep each individual meeting as a separate destination. */
export function storyFrame(book:{floor:number;stories:ReadStory[]}):Frame|undefined {
  if(!book.stories.length)return
  const people=new Map<string,Frame['people'][number]>()
  const pairs=new Map<string,Frame['pairs'][number]>()
  const contacts:Contact[]=[]
  const chapters:Chapter[]=book.stories.map(({id,title,steps,interrupted})=>({
    id,title,interrupted,
    turns:steps.map(({step,text,kind,people:names,meets,pairs:marked})=>{
      const key=storyKey(id,step)
      for(const name of names) {
        const entry=people.get(name)??{name,threads:[],turns:[]}
        if(entry.threads.at(-1)!==id)entry.threads.push(id)
        entry.turns.push(key)
        people.set(name,entry)
      }
      // Keep the first display order. Only explicitly marked passages belong
      // here, even if the same names occur throughout a chapter.
      for(const {a,b} of marked??[]) {
        const id=pairKey(a,b)
        const entry=pairs.get(id)??{a,b,turns:[]}
        entry.turns.push(key)
        pairs.set(id,entry)
      }
      for(const m of meets)if(!m.incoming) {
        const path=[key,storyKey(m.story,m.step)]
        contacts.push({id:contacts.length,a:id,b:m.story,path,across:[...path],note:m.text})
      }
      return {key,line:id,text,kind}
    })
  }))
  // Keep repeated meetings in the order a reader passes them in the
  // chapters, even when the direction of a response has changed.
  const order=new Map(chapters.flatMap(c=>c.turns).map((t,i)=>[t.key,i]))
  const span=(c:Contact)=>c.path.map(k=>order.get(k)!).sort((a,b)=>a-b)
  contacts.sort((a,b)=>{
    const [a1,a2]=span(a),[b1,b2]=span(b)
    return a1-b1 || a2-b2
  })
  contacts.forEach((c,i)=>c.id=i)
  const [first]=chapters
  return {
    chapters,contacts,amended:chapters.some(c=>c.interrupted),
    lead:first.id,opening:first.turns.map(t=>t.key),people:[...people.values()],pairs:[...pairs.values()]
  }
}

import type {Reading} from './receive'
import type {Portrait} from '../reader/portrait'


type Memory = Portrait['memories'][number] & {anchor?:string}
type LinkedPortrait = Omit<Portrait,'memories'> & {memories:Memory[]}

/** For a NEW storyFrame only. The valid ledger and the valid paragraphs /
 * memories come from the same receive() in reading order. No raw packet,
 * older chapter IDs, unaccepted names or withdrawn references are read. */
export function storyPortraits({book,units}:Pick<Reading,'book'|'units'>) {
  const people:LinkedPortrait[]=book.people.map(p=>({
    ...p,memories:p.memories.map(({title,text})=>({title,text}))
  }))
  const result={floor:book.floor,people}
  const rows=book.stories.flatMap(t=>t.steps.map(p=>({
    chapter:t.id,anchor:storyKey(t.id,p.step),names:p.people
  })))
  // A reviewer can sort their ledger independently of the reading copy.
  // Restore numeric indices first, including gaps left by withdrawn entries.
  const inOrder=(pattern:RegExp)=>units.filter(u=>pattern.test(u.path))
    .sort((a,b)=>a.path.localeCompare(b.path,'en',{numeric:true}))
  const steps=inOrder(/^stories\[\d+\]\.steps\[\d+\]$/u)
  const memories=inOrder(/^profiles\[\d+\]\.memories\[\d+\]$/u)
  if(rows.length!==steps.length || memories.length!==people.flatMap(p=>p.memories).length)return result
  let i=0
  for(const p of people)for(const m of p.memories) {
    const refs=new Set(memories[i++].refs)
    const hits=rows.filter((row,j)=>row.names.includes(p.name) && steps[j].refs.some(r=>refs.has(r)))
    if(hits.length!==1)continue
    m.chapter=hits[0].chapter
    m.anchor=hits[0].anchor
  }
  return result
}
