import {box,btn,el,icon,para,put,span} from './dom.ts'
import type {Correction} from './errata.ts'

export function pencil(leaf:HTMLElement,bar:HTMLElement,source:string,rows:Correction[],
 popup:(title:string)=>HTMLElement,close:()=>void,save?: (rows:Correction[])=>boolean){
 const passages=[...leaf.querySelectorAll<HTMLParagraphElement>('[data-passage]')]
 const changes=new Map(rows.map(row=>[row.path,row]))
 let restore:(()=>void)|undefined
 function cancel(){
   if(!restore)return false
   restore();restore=undefined
   return true
 }
 function submit(sheet:HTMLElement,next:Correction[]){
   if(!leaf.isConnected||!sheet.isConnected)return
   if(save?.(next))return close()
   const warning=para('hint','这笔没能存下，请重新打开绘卷再试。')
   warning.setAttribute('role','alert')
   if(!sheet.querySelector('[role=alert]'))put(sheet,warning)
   warning.scrollIntoView({block:'nearest'})
 }
 function edit(p:HTMLParagraphElement){
   cancel()
   const path=p.dataset.passage!
   const old=changes.get(path)
   const before=old?.before??p.textContent!
   const text=old?.after??before
   const other=rows.filter(r=>r.path!==path)
   const sheet=popup('改一笔')
   const pen=el('textarea','private-text')
   pen.value=text
   pen.setAttribute('aria-label','这段改成')
   pen.autocomplete='off';pen.spellcheck=false
   const apply=btn('solid','存下这笔',()=>submit(sheet,[...other,{path,before,after:pen.value.trim()}]))
   const check=()=>{apply.disabled=!pen.value.trim()||[before.trim(),text.trim()].includes(pen.value.trim())}
   pen.oninput=check;check()
   put(sheet,para('hint','只改这期读本。原稿会保留，聊天和后续剧情不受影响。'),pen,
     old?el('details','private-source',el('summary','',source,icon('down',14)),para('prose',before)):null,
     box('actions',old?btn('text-link','还原这笔',()=>submit(sheet,other)):btn('text-link','取消',close),apply))
 }
 // Only enter selection on request. Restore the exact nodes (including name
 // links) before opening a dialog or following a different reading route.
 function choose(){
   if(passages.length===1)return edit(passages[0])
   close()
   const nav=[...bar.childNodes]
   const nodes=passages.map(p=>[...p.childNodes])
   restore=()=>{
     bar.replaceChildren(...nav)
     passages.forEach((p,i)=>p.replaceChildren(...nodes[i]))
     leaf.classList.remove('picking')
     leaf.parentElement?.focus({preventScroll:true})
   }
   leaf.classList.add('picking')
   const back=btn('text-link','取消',cancel)
   bar.replaceChildren(span('grow','点一下想改的段落'),back)
   for(const p of passages)p.replaceChildren(btn('pick-passage','',()=>edit(p),p.textContent!))
   back.focus({preventScroll:true})
 }
 function clear(){
   const sheet=popup('清除本期更正？')
   const back=btn('text-link','取消',close)
   put(sheet,para('detail','只清除你在这一期改过的文字，恢复为'+source+'。其他各期不变。'),
     box('actions',back,btn('solid','确认清除',()=>submit(sheet,[]))))
   back.focus({preventScroll:true})
 }
 for(const p of passages)if(changes.has(p.dataset.passage!)){
   p.after(save?btn('private-mark','我改过，查看原文或还原',()=>edit(p),'我改过'):span('private-mark','我改过'))
 }
 function menu(sheet:HTMLElement){
   if(!save)return
   if(passages.length)put(sheet,btn('choice','改一笔',choose,'改一笔',icon('go',15)))
   if(rows.length)put(sheet,btn('text-link','清除本期更正',clear))
 }
 return {cancel,menu}
}
