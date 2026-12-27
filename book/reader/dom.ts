export type Child = Node | string | false | null | undefined
export function put<T extends Node>(node:T,...children:Child[]):T {
  for(const c of children)if(c!==false&&c!=null)
    node.appendChild(typeof c==='string'?document.createTextNode(c):c)
  return node
}
export function el<K extends keyof HTMLElementTagNameMap>(tag:K,cls='',...children:Child[]) {
  const element=document.createElement(tag)
  if(cls)element.className=cls
  return put(element,...children)
}
export function svg(tag:string,attrs:Record<string,string|number>={}) {
  const s=document.createElementNS('http://www.w3.org/2000/svg',tag)
  for(const [k,v] of Object.entries(attrs))s.setAttribute(k,String(v))
  return s
}
const paths={
  book:'M2 4.5c3.8-1.8 7.2-1.8 10 .4 2.8-2.2 6.2-2.2 10-.4v15c-3.8-1.8-7.2-1.8-10 .4-2.8-2.2-6.2-2.2-10-.4z M12 5v15 M16 3v8l2-1.5 2 1.5V3.1',
  back:'M10 6 4 12l6 6 M4 12h16', right:'M14 6l6 6-6 6 M20 12H4',go:'m9 6 6 6-6 6',
  up:'m6 15 6-6 6 6',down:'m6 9 6 6 6-6', select:'m8 5 11 7-11 7z',
  search:'M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 0 1 15 0ZM16 16l5 5',
  close:'m5 5 14 14M19 5 5 19', pause:'M8 5v14M16 5v14',
  people:'M8.5 13.5a4.5 4.5 0 1 0 0-9 4.5 4.5 0 1 0 0 9M2 20c0-4 2.8-6.5 6.5-6.5s6.5 2.5 6.5 6.5M15 5a4.5 4.5 0 0 1 0 8m1 1c4 0 6 2 6 6',
  weave:'M3 6h5c4 0 4 12 8 12h5M3 18h5c4 0 4-12 8-12h5M18 3l3 3-3 3M18 15l3 3-3 3',
  time:'M3 11a9 9 0 1 1 1 6M3 5v6h6M12 7v6l4 2',fit:'M4 9V4h5m6 0h5v5M4 15v5h5m6 0h5v-5 M8 12h8M12 8v8',
  list:'M8 6h13M8 12h13M8 18h13M3 6h.4M3 12h.4M3 18h.4',
  settings:'M3 7h11m5 0h2M3 17h2m5 0h11M19 7a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0M10 17a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0',
  clock:'M22 12A10 10 0 1 1 2 12a10 10 0 1 1 20 0ZM12 6v6l4 2',
  unroll:'M5 3h12a3 3 0 0 1 3 3v11H9v1a3 3 0 0 1-6 0V5a2 2 0 0 1 4 0v2H2M6 21h12a3 3 0 0 0 3-3M9 8h7m-7 4h5',
  diamond:'M12 2l9 10-9 10-9-10z M12 9l2.5 3-2.5 3-2.5-3z',
  orbit:'M20 10c2 3 2.5 5 .5 6S14 17 9 14 1.5 7.5 3.5 6 8 5.5 11 6M14 3a9 9 0 1 1-9 14M10 11l2-2 2 2-2 2z',
  star:'m12 2 2.2 7.8L22 12l-7.8 2.2L12 22l-2.2-7.8L2 12l7.8-2.2Z',
  pin:'M12 2a7 7 0 0 1 7 7c0 5-7 13-7 13S5 14 5 9a7 7 0 0 1 7-7zM15 9a3 3 0 1 0-6 0 3 3 0 0 0 6 0',
  check:'M4 12l5 5L20 6',flip:'M4 7h15l-4-4m5 14H5l4 4',
  plus:'M12 5v14m-7-7h14',minus:'M5 12h14',
  notes:'M4 4h16v16H4z M8 8h8M8 12h8M8 16h4',
  petals:'M12 12C1 7 7 2 12 2s11 5 0 10C17 1 22 7 22 12s-5 11-10 0c11 5 5 10 0 10S1 17 12 12C7 23 2 17 2 12S7 1 12 12Z',
}
export type Icon=keyof typeof paths
export function icon(name:Icon,size=18) {
  return put(svg('svg',{class:'icon',viewBox:'0 0 24 24',width:size,height:size,fill:'none',stroke:'currentColor','stroke-width':1.5,'stroke-linecap':'round','stroke-linejoin':'round','aria-hidden':'true'}),svg('path',{d:paths[name]}))
}
export function btn(cls:string,label:string,act:()=>void,...children:Child[]) {
  const b=el('button',cls,...(children.length?children:[label]))
  b.type='button'
  if(label)b.setAttribute('aria-label',label)
  b.addEventListener('click',act)
  return b
}
export function ib(name:Icon,label:string,act:()=>void,cla='') {
  const b=btn('ib '+cla,label,act,icon(name,19));b.title=label;return b
}
export const span=(cls:string,...children:Child[])=>el('span',cls,...children)
export const box=(cls:string,...children:Child[])=>el('div',cls,...children)
export const para=(cls:string,...children:Child[])=>el('p',cls,...children)
export function passage(path:string,cls='',text?:string){
  const p=para('prose'+(cls?' '+cls:''),text)
  p.dataset.passage=path
  return p
}
export const line=(label:string)=>box('rule',span('line'),span('seal'),span('rule-title',label),span('seal'),span('line'))
export function hilite(text:string,terms:string[]) {
  const out=document.createDocumentFragment()
  let start=0
  while(start<text.length) {
    let pos=-1, chosen=''
    for(const t of terms) {
      if(!t)continue
      const i=text.indexOf(t,start)
      if(i>=0&&(pos===-1||i<pos||i===pos&&t.length>chosen.length)){pos=i;chosen=t}
    }
    if(pos<0){put(out,text.slice(start));break}
    put(out,text.slice(start,pos),el('mark','',chosen))
    start=pos+chosen.length
  }
  return out
}
