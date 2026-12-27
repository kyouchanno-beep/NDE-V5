import type {Route} from './reader.ts'
import type {Volume} from './view.ts'
import {at} from './view.ts'

// Only appearance settings use localStorage. Per-volume bookmarks are
// short-lived ordinal positions, never written to the host or chat.
const space='nde.living.book.preferences'
const cache=new Map<string,unknown>()
const get=(key:string):any=>cache.get(key)
function set(key:string,value:unknown){
 if(value===null)cache.delete(key)
 else cache.set(key,value)
}
export const palettes={jade:'青碧',ink:'墨金',dusk:'薄暮',paper:'素笺'}
export const preferences=(initial?:string)=>{
 let p=get('preferences')
 if(!p)try{p=JSON.parse(localStorage.getItem(space)??'null')}catch{}
 const fallback=initial&&Object.hasOwn(palettes,initial)?initial:'jade'
 return {theme:typeof p?.theme==='string'&&Object.hasOwn(palettes,p.theme)?p.theme:fallback,
   move:p?.move!==false,large:p?.large===true,keep:p?.keep!==false}
}
export function settings(value:ReturnType<typeof preferences>){
 set('preferences',value)
 try{localStorage.setItem(space,JSON.stringify(value))}catch{}
}
const valid=(x:unknown,total:number)=>Number.isInteger(x)&&Number(x)>=0&&Number(x)<total
const bookKey=(v:Volume,n:number)=>v.uid+'-'+n
// A name, chapter text and history never enter browser storage. The number
// of an item is meaningful only in this exact, bounded reader projection.
export type Bookmark={route:Route;offset:number;opened:boolean[];closed:boolean}
export function remember(v:Volume,n:number,b:Bookmark){
 const r=b.route,state=at(v,n)
 const page=r.type==='story'?['s',state.frame?.chapters.findIndex(t=>t.id===r.id)]:
  r.type==='person'?['p',state.people.indexOf(r.name)]:
  r.type==='cross'?['x',r.cid]:r.type==='pair'?['d',r.pair]:null
 if(page)set(bookKey(v,n),{page,offset:b.offset,opened:b.opened,closed:b.closed})
}
export function readMark(v:Volume,n:number):Bookmark|undefined{
 const state=at(v,n),b=get(bookKey(v,n)),f=state.frame
 if(!Array.isArray(b?.page)||!Number.isFinite(b.offset)||!Array.isArray(b.opened))return
 const [type,i]=b.page
 let route:Route
 if(type==='p'&&valid(i,state.people.length))route={type:'person',name:state.people[i]}
 else if(type==='s'&&f&&valid(i,f.chapters.length))route={type:'story',id:f.chapters[i].id}
 else if(type==='x'&&f&&valid(i,f.contacts.length))route={type:'cross',cid:i}
 else if(type==='d'&&f&&valid(i,f.pairs?.length??0))route={type:'pair',pair:i}
 else return
 return {route,offset:Math.max(0,b.offset),closed:b.closed===true,opened:b.opened.map((x:unknown)=>x===true)}
}
export function forget(v:Volume){
 v.index.forEach((_,i)=>set(bookKey(v,i),null))
}
