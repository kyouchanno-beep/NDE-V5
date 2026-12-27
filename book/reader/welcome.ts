import {box,btn,el,icon,passage,put,span} from './dom.ts'
import {personPath} from './errata.ts'
import type {Frame} from './view.ts'
import type {Visit} from './reader.ts'
import type {Portrait} from './portrait.ts'

export function front(f:Frame|undefined,portrait:Portrait|undefined,visit:Visit,showIndex:()=>void){
 const root=el('article','leaf cover')
 if(portrait){
   const person=portrait.name
   put(root,box('brow',icon('star',16),'卷中人'),
     el('h1','',btn('lead-title','读'+person+'的人物页',()=>visit({type:'person',name:person}),person,icon('right',20))),
     passage(personPath(person,'intro',0),'excerpt',portrait.intro[0]))
   put(root,box('cover-actions',
      btn('cover-link','读人物',()=>visit({type:'person',name:person}),icon('people',17),'读人物'),
      portrait.together.length?btn('cover-link','与你相处',()=>visit({type:'person',name:person,part:'together'}),'与你相处'):null,
      portrait.memories.length?btn('cover-link','往事小记',()=>visit({type:'person',name:person,part:'memories'}),'往事小记'):null))
 }
 if(f?.chapters.length){
   const stories=box('cover-stories')
   const head=box('cover-head',icon('unroll',17),'卷中往事',span('wire'),
     f.contacts.length?btn('cross-index','查看故事交汇',showIndex,icon('weave',16),'交汇'):null)
   put(stories,head)
   for(const t of f.chapters){
     const title=btn('cover-row','读《'+t.title+'》',()=>visit({type:'story',id:t.id}),span('num',icon('diamond',14)),span('serif',t.title),icon('go',16))
     put(stories,title)
   }
   put(root,stories)
 }
 return root
}
