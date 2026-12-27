import type {Stage} from './view.ts'

export type Correction={path:string;before:string;after:string}
export type Corrections={at:number;rows:Correction[]}[]
export type Correct=(uid:string,at:number,rows:Correction[])=>boolean
export const personPath=(name:string,part:'intro'|'together'|'memories',index:number)=>JSON.stringify(['person',name,part,index])
export const storyPath=(key:string)=>JSON.stringify(['story',key])
// The archived endpoints stay fixed. A personal reading may change the
// explanation of this one meeting without changing either story or its path.
export const contactPath=(path:readonly string[])=>JSON.stringify(['contact',...path])

// The caller has already verified the edition. Enumerate only reader prose.
// Addresses are opaque keys, never property accessors or selectors.
function passages(stage:Stage){
 const lines=new Map<string,{text:string;replace:(s:string)=>void}>()
 for(const p of stage.profiles){
   for(const part of ['intro','together'] as const)
     p[part].forEach((text,i)=>lines.set(personPath(p.name,part,i),{text,replace:s=>p[part][i]=s}))
   p.memories.forEach((m,i)=>lines.set(personPath(p.name,'memories',i),{text:m.text,replace:s=>m.text=s}))
 }
 for(const chapter of stage.frame?.chapters??[])for(const turn of chapter.turns)
   lines.set(storyPath(turn.key),{text:turn.text,replace:s=>turn.text=s})
 for(const link of stage.frame?.contacts??[])if(link.note)
   lines.set(contactPath(link.path),{text:link.note,replace:s=>link.note=s})
 return lines
}

export function validateCorrections(stage:Stage,rows:unknown):rows is Correction[]{
 if(!Array.isArray(rows))return false
 const lines=passages(stage)
 for(const row of rows){
   if(!row||typeof row!=='object'||Array.isArray(row)||Object.keys(row).length!==3||
      !['path','before','after'].every(k=>Object.hasOwn(row,k))||
      typeof row.before!=='string'||typeof row.after!=='string'||!row.after.trim()||
      row.before.trim()===row.after.trim()||lines.get(row.path)?.text!==row.before)return false
   lines.delete(row.path)
 }
 return true
}

// Never modify a Stage, including a previous private reading of the same Stage.
export function corrected(stage:Stage,rows:unknown){
 if(!validateCorrections(stage,rows)||!rows.length)return
 const copy=structuredClone(stage)
 const lines=passages(copy)
 for(const row of rows)lines.get(row.path)!.replace(row.after)
 return {profiles:copy.profiles,frame:copy.frame,rows}
}
