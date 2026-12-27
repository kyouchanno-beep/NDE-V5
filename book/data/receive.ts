import type {Source} from './source'
import {checkStories} from './stories'
import {checkProfiles, exact, record, type Unit} from './profiles'

function decode(raw:unknown):unknown {
  if(typeof raw!=='string') return raw
  try { return JSON.parse(raw) }
  catch { return null }
}

// Use ONLY the locally retained request edition. A writer cannot choose
// a different edition, even when the expected public line keys coincide.
export function bind(edition:string, raw:unknown):unknown {
  const reply = decode(raw)
  if(!record(reply) || Object.hasOwn(reply,'edition')) return null
  return {...reply,edition}
}

export type Reading = {
  mode:'current'|'local'
  book:{
    floor:number
    names:string[]
    chapters:Source['chapters']
    people:ReturnType<typeof checkProfiles>['people']
    stories:ReturnType<typeof checkStories>['stories']
  }
  issues:string[]
  units:Unit[]
}

function local(s:Source,issues:string[]):Reading {
  const chapters = s.chapters.map(({id,title})=>({id,title}))
  return {mode:'local',book:{floor:s.through,names:[...s.people],chapters,people:[],stories:[]},issues,units:[]}
}

// Quarantine old or malformed envelopes. Do not mix two editions, even if
// profile names or floor numbers coincide. The previous reader remains intact.
export function receive(s:Source, raw?:unknown, withdrawn:ReadonlySet<string>=new Set()):Reading {
  if(raw===undefined) return local(s,[])
  const packet = decode(raw)
  const fields=['edition','profiles','stories']
  if(!exact(packet,fields) && !exact(packet,[...fields,'pairs'])) return local(s,['回包不是完整的本次整理'])
  if(packet.edition!==s.edition) return local(s,['档案时点或分支已改变'])
  const profiles = checkProfiles(s, packet.profiles, withdrawn)
  const stories = checkStories(s, packet.stories, withdrawn)
  const output = local(s,[...profiles.issues,...stories.issues])
  if(packet.pairs!==undefined)output.issues.push('pairs 只能标在对应段落')
  output.book.people = profiles.people
  output.book.stories = stories.stories
  output.units = [...profiles.units,...stories.units]
  if(profiles.people.length || stories.stories.length) output.mode='current'
  return output
}
