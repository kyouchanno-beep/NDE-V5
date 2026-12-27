import type { Session } from "./atlas"
import { mount } from "../book/ui"
import { automatic, collect, control, correct, display, forget, stop, watch } from "../book/runtime"

type Ui = { doc: Document; orch: Session; getTheme(): string }
type Reader = { host: HTMLElement; owner: ReturnType<typeof control>; update(): void; close(): void }
const readers = new WeakMap<Ui, Reader>()
const themes:Record<string,string>={parchment:'paper',obsidian:'ink',slate:'jade',velvet:'dusk'}
export const embedded = true

export function removeScroll(ui: Ui) {
  readers.get(ui)?.close()
}

// The tab, not a second wand or dialog, owns the book. Closing a tab ends
// its subscription, not an authorized job running on this chat.
export function ensureScroll(ui: Ui) {
  const {doc,orch:o}=ui
  const host=doc.querySelector<HTMLElement>('#nde5-panel-root:not(.nde5-is-closed) [data-nde-reader="tab"]')
  const previous=readers.get(ui)
  if(!host || o.isDisposed){previous?.close();return}
  const owner=control(o)
  if(previous?.host===host && previous.owner===owner){
    previous.update()
    return
  }
  previous?.close()
  const shadow=host.shadowRoot??host.attachShadow({mode:'open'})
  const page=doc.createElement('section')
  let closed=false
  let unwatch=()=>{}
  let view:ReturnType<typeof mount>|undefined
  const theme=()=>{page.dataset.theme=themes[ui.getTheme()]??'ink'}
  const live=()=>!closed && host.isConnected && !o.isDisposed && control(o)===owner
  function close(){
    if(closed)return
    closed=true
    readers.delete(ui)
    unwatch()
    try{view?.destroy()}finally{page.remove()}
  }
  function unavailable(){
    close()
    const note=doc.createElement('p')
    note.style.cssText='padding:20px;margin:0'
    note.textContent='暂时无法打开这卷故事。请在单人聊天中重新打开世界绘卷。'
    shadow.replaceChildren(note)
  }
  function draw(){
    if(closed)return
    try{
      theme()
      view?.update(display(o,owner))
    }catch{unavailable()}
  }
  try{
    if(!doc.defaultView?.HTMLDialogElement?.prototype.showModal){unavailable();return}
    shadow.replaceChildren(page)
    theme()
    view=mount(page,{
      refresh:draw,
      // Re-read the selected branch even if a host event has not yet fired.
      review(){if(!live()){close();ensureScroll(ui);return false}draw();return !closed},
      correct(uid,at,rows){return live() && correct(o,uid,at,rows,owner)},
      run(){if(live())void collect(o,owner).catch(()=>{})},
      auto(on){if(live())automatic(o,on,owner)},
      stop(){if(live())stop(o,owner)},
      forget(){if(live())forget(o,owner)},
    })
    unwatch=watch(o,event=>{
      if(event!=='close'){draw();return}
      close()
      // Let the host finish switching or invalidating before reconnecting.
      queueMicrotask(()=>{if(host.isConnected && !o.isDisposed && !readers.has(ui))ensureScroll(ui)})
    })
    readers.set(ui,{host,owner,close,update:draw})
    draw()
  }catch{unavailable()}
}

// Shared signature for the two legacy four-tab builds. No extra entry here.
export { ensureScroll as openScroll }
