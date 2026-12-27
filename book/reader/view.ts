import type {Portrait} from './portrait.ts'
import type {Change} from './contract.ts'
import type {Cast} from './cast.ts'

// The standalone file uses ordinal positions, never source floor keys.
export type Turn={key:string;line:number;kind:Change['kind'];text:string}
export type Chapter={id:number;title:string;turns:Turn[];interrupted:boolean}
export type Contact={id:number;a:number;b:number;path:string[];across:string[];note?:string}
export type Frame=Cast&{chapters:Chapter[];contacts:Contact[];opening:string[];echo?:string;lead:number;amended:boolean}
export type Stage={at:number;recent?:true;missingReply?:true;kind:'direct'|'edited'|'withdrawn';profiles:Portrait[];frame?:Frame}
export type Volume={uid:string;label:string;index:string[][];stages:Stage[]}
export type Library={volumes:Volume[]}
export const allTurns=(f:Frame)=>new Map(f.chapters.flatMap(t=>t.turns.map(c=>[c.key,c] as const)))
export const thread=(f:Frame,id:number)=>f.chapters.find(t=>t.id===id)!
export function at(v:Volume,n:number){
 const stage=[...v.stages].reverse().find(b=>b.at<=n)
 const frame=stage?.frame
 const people=[...new Set([...(frame?.people.map(p=>p.name)??[]),...v.index.slice(0,n+1).flat()])]
 return {n,frame,people,recent:stage?.recent,missingReply:stage?.missingReply,profiles:stage?.profiles??[],asOf:stage?.at,kind:stage?.kind??'local'}
}
