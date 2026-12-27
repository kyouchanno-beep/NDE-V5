import {btn,box,icon,put,span,svg} from './dom.ts'

export type Star={
  id:string; name:string; type:'name'|'story'|'cross'; act:()=>void; hint?:string; reading?:boolean
  entry?:'portrait'|'titles'|'listed';line?:{tip:string;act:()=>void}
}
export type Bough={root:Star; leaves:Star[]}
export type Design={branches:Bough[];alone:Star[];story:boolean;hint:string}&
  ({overview:true; focus?:never}|{overview?:false;focus:Star})
type Spot={
  b:HTMLButtonElement;data:Star;w:number;h:number;px:number;py:number;x:number;y:number;
  dx:number;dy:number;fx:number;fy:number;hover:boolean;focus:boolean;vx:number;vy:number;seed:number;r:number;target:Spot|undefined
}
type Stitch={from:Spot;to:Spot;line:SVGElement;tap:SVGElement;dot:SVGElement}
type Point={x:number;y:number}
export type Places=Map<string,Point>

const clamp=(x:number,a:number,b:number)=>Math.max(a,Math.min(x,b))
const tau=Math.PI*2
export function background(node:HTMLElement){
  const field=svg('svg',{class:'field',width:'100%',height:'100%','aria-hidden':'true'})
  let seed=8991
  const random=()=>{seed=(seed*48271)%2147483647;return seed/2147483647}
  for(let i=0;i<165;i++){
    const s=random()
    put(field,svg('circle',{cx:random()*100+'%',cy:random()*100+'%',r:0.3+s*s*0.85,opacity:.11+random()*.34}))
  }
  for(const rad of [12,24,38,51])put(field,svg('circle',{class:'orbit',cx:'50%',cy:'50%',r:rad+'%',opacity:rad===38?.12:.067}))
  const wheel=svg('svg',{x:'4%',y:'4%',width:'92%',height:'92%',viewBox:'-400 -400 800 800',preserveAspectRatio:'xMidYMid meet'})
  const rings=svg('g',{class:'wheel'})
  for(const r of [326,342])put(rings,svg('circle',{cx:0,cy:0,r,'stroke-width':.7}))
  const ticks=svg('g',{class:'ticks'}),accent=svg('g',{class:'accent'})
  for(let i=0;i<144;i++)put(i%12?ticks:accent,svg('line',{x1:0,x2:0,y1:334,y2:i%12===0?349:i%3===0?341:337,'stroke-width':i%3?.8:1,transform:'rotate('+(360*i/144)+')'}))
  put(wheel,rings,ticks,accent)
  put(field,wheel)
  node.prepend(field)
}
export function constellation(stage:HTMLElement,design:Design,places:Places,moving:boolean,explain:(s:string)=>void) {
  const host=stage.ownerDocument.defaultView!
  const field=box('surface')
  const paper=svg('svg',{class:'weft',width:'100%',height:'100%','aria-hidden':'true'})
  put(field,paper)
  stage.replaceChildren(field)
  let points:Spot[]=[],links:Stitch[]=[]
  let w=0,h=0,raf=0,enabled=moving&&!design.story,disposed=false
  let drag:undefined|{point:Spot;pointer:number;x:number;y:number;ox:number;oy:number;last:Point;time:number;shifted:boolean}
  function connect(from:Spot,to:Spot) {
    // Named routes open the cited reading. All other lines lead to stories.
    const hub=to.data.type==='name'?from.data:to.data
    const tap=svg('line',{class:'stroke-hit'})
    const line=svg('line',{class:'stroke-line'})
    if(to.data.type==='name'&&to.data.line)line.classList.add('exchange')
    const dot=svg('circle',{class:'stroke-glow',r:1.7})
    put(paper,line,dot,tap)
    tap.addEventListener('mouseenter',()=>{line.classList.add('hot');explain(to.data.line?.tip||hub.name)})
    tap.addEventListener('mouseleave',()=>{line.classList.remove('hot');explain(design.hint)})
    tap.addEventListener('click',()=>to.data.line?to.data.line.act():hub.act())
    links.push({from,to,tap,line,dot})
  }
  function gesture(p:Spot) {
    const b=p.b
    let cancelTap=false
    b.addEventListener('pointerdown',e=>{
      if(drag||e.button!==0||design.story)return
      drag={point:p,pointer:e.pointerId,x:e.clientX,y:e.clientY,ox:p.x,oy:p.y,last:{x:p.x,y:p.y},time:e.timeStamp,shifted:false}
      p.vx=p.vy=0
      b.setPointerCapture(e.pointerId)
      cancelTap=false
    })
    b.addEventListener('pointermove',e=>{
      const d=drag
      if(!d||d.point!==p||d.pointer!==e.pointerId)return
      const ax=e.clientX-d.x,ay=e.clientY-d.y
      if(!d.shifted&&Math.hypot(ax,ay)<(e.pointerType==='touch'?10:5))return
      cancelTap=d.shifted=true;b.classList.add('lift')
      const dt=clamp(e.timeStamp-d.time,8,90)
      p.x=d.ox+ax;p.y=d.oy+ay
      bound(p)
      p.vx=.38*p.vx+.62*(p.x-d.last.x)*16.67/dt
      p.vy=.38*p.vy+.62*(p.y-d.last.y)*16.67/dt
      d.time=e.timeStamp;d.last={x:p.x,y:p.y}
      if(!enabled)draw(host.performance.now())
    })
    const release=(e:PointerEvent)=>{
      if(!drag||drag.point!==p||drag.pointer!==e.pointerId)return
      if(!enabled||e.timeStamp-drag.time>100){p.vx=p.vy=0}
      b.classList.remove('lift')
      if(drag.shifted) {
        p.vx=clamp(p.vx,-12,12);p.vy=clamp(p.vy,-12,12)
        p.px=clamp(p.x+p.vx*6,p.w/2,w-p.w/2)
        p.py=clamp(p.y+p.vy*6,p.h/2,h-p.h/2)
        places.set(p.data.id,{x:p.px/w,y:p.py/h})
      }
      drag=undefined
      if(!enabled) {settle(40);draw(host.performance.now())}
    }
    b.addEventListener('pointerup',release)
    b.addEventListener('pointercancel',release)
    b.addEventListener('lostpointercapture',release)
    b.addEventListener('click',e=>{
      if(cancelTap&&e.detail){e.preventDefault();e.stopImmediatePropagation()}
      cancelTap=false
    },true)
    const active=(on:boolean)=>{
      if(!drag)explain(on?(p.data.hint||p.data.name):design.hint)
      for(const s of links)if(s.from===p||s.to===p)s.line.classList.toggle('hot',on)
    }
    b.addEventListener('pointerenter',()=>{p.hover=true;active(true)})
    b.addEventListener('pointerleave',()=>{p.hover=false;active(p.focus)})
    b.addEventListener('focus',()=>{p.focus=true;active(true)})
    b.addEventListener('blur',()=>{p.focus=false;active(p.hover)})
  }
  function create(data:Star,nx:number,ny:number,target?:Spot,primary=false,dim=false):Spot{
    const cls='star '+data.type+(primary?' main-star':'')+(dim?' lone':'')
    const b=btn(cls,data.name,data.act,
        span('pin',data.type==='cross'?icon('weave',17):data.type==='story'?icon('diamond',20):span('pearl')),
        span('star-label',data.name))
    b.dataset.node=data.id
    if(data.entry)b.dataset.entry=data.entry
    if(data.hint)b.setAttribute('aria-description',data.hint)
    if(primary||data.reading)b.setAttribute('aria-current','true')
    if(data.reading)b.classList.add('reading-now')
    const single=design.overview&&design.branches.length>0&&(w<326||h<195)
    const available=data.type==='name'?w*.42:w*(single?.53:design.overview?.265:primary?.55:.39)
    b.style.maxWidth=Math.max(70,available)+'px'
    b.style.setProperty('--rows',h<170?'1':'2')
    put(field,b)
    const caption=b.querySelector<HTMLElement>('.star-label')!
    if(design.overview&&data.type==='story')b.title=data.name
    if(caption.scrollHeight>caption.offsetHeight+2)b.title=data.name
    const old=places.get(data.id)
    let x=(old?.x??nx)*w,y=(old?.y??ny)*h
    const p:Spot={data,b,px:x,py:y,x,y,dx:0,dy:0,fx:0,fy:0,hover:false,focus:false,w:b.offsetWidth+8,h:b.offsetHeight+7,
      vx:0,vy:0,r:0,target,seed:points.length*1.719}
    p.px=p.x=clamp(x,p.w/2,w-p.w/2)
    p.py=p.y=clamp(y,p.h/2,h-p.h/2)
    if(target)connect(target,p)
    points.push(p);gesture(p)
    return p
  }

  const spacings=(a:Spot,b:Spot)=>({x:(a.w+b.w)/2-Math.abs(a.x-b.x),y:(a.h+b.h)/2-Math.abs(a.y-b.y)})
  function bound(p:Spot) {
    const x=clamp(p.x,p.w/2,w-p.w/2),y=clamp(p.y,p.h/2,h-p.h/2)
    if(x!==p.x)p.vx*=-.38
    if(y!==p.y)p.vy*=-.38
    p.x=x;p.y=y
  }
  function settle(n:number) {
    for(let k=0;k<n;k++){
      let changed=false
      for(let i=0;i<points.length;i++){
        const a=points[i]
        for(let j=0;j<i;j++) {
          const b=points[j]
          const {x,y}=spacings(a,b)
          if(x<=0||y<=0)continue
          let factor=drag?.point===a?0:(drag?.point===b?1:(j===0?.81:.5))
          if(x<y){
            const d=(x+.2)*(a.x<b.x?-1:1)
            a.x+=d*factor;b.x-=d*(1-factor)
          }else{
            const d=(y+.2)*(a.y<b.y?-1:1)
            a.y+=d*factor;b.y-=d*(1-factor)
          }
          bound(a);bound(b);changed=true
        }
      }
      if(!changed)break
    }
  }
  // The whole sky has no selected person. Each diamond is a real story,
  // and a person's spokes come from references to them in that story.
  // Leave local names unconnected if there is no accepted reading.
  function panorama(){
    const {branches,alone}=design
    const small=w<450||h<310
    const micro=h<240||w<340
    field.classList.toggle('small-sky',small)
    const area=w*h
    // In a shallow pane use complete, readable branches. The whole map
    // remains available in large view and the directory is always complete.
    if(branches.length&&(h<318||w<440&&h<442)){
      const cluster=branches.slice(0,w<326||h<195?1:2)
      const shared=cluster.length===2?cluster[0].leaves.find(l=>cluster[1].leaves.some(r=>l.id===r.id)):undefined
      const centre=shared?create(shared,.5,.53):undefined
      const used=new Set<string>(shared?[shared.id]:[])
      const space=cluster.length===1?1:.5
      for(const [i,b] of cluster.entries()){
        const x=(i+.5)*space
        const hub=create(b.root,x,.5,centre)
        const leaves=b.leaves.filter(l=>!used.has(l.id)).slice(0,h<186?4:Math.max(2,2*Math.floor(w*space/86)))
        for(const [j,n] of leaves.entries()){
          const row=j%2, size=Math.ceil((leaves.length-row)/2)
          const off=cluster.length===1&&leaves.length<=2?(j===0?-.315:.315):((Math.floor(j/2)+.5)/size-.5)*space
          create(n,x+off*1.08,row?.84:.16,hub);used.add(n.id)
        }
      }
      return
    }
    const roots=branches.slice(0,Math.max(1,Math.floor(area/(small?16500:46500))))
    const room=Math.max(1,Math.floor((area-roots.length*(small?3000:12600))/(small?Math.max(9950,w*31):33100)))
    const shown=new Set<string>()
    const angle=(i:number)=>-Math.PI/2+(roots.length===2?-.41:0)+tau*i/roots.length
    const polar=(a:number,x:number,y:number):[number,number]=>[.5+x*Math.cos(a),.5+y*Math.sin(a)]
    function ring(items:Star[]) {
      for(const [i,s] of items.entries()){
        const turn=i*tau/(items.length||1)
        const a=items.length===2?turn-.32:turn+.68
        const radius=items.length===1?0:items.length>6?.31+Math.cos(i*Math.PI)*.114:.30
        create(s,...polar(a,radius,radius))
      }
    }
    if(!roots.length){ring(alone.slice(0,room));return}
    const joint=roots.length>1?roots[0].leaves.find(n=>roots.every(b=>b.leaves.some(o=>o.id===n.id))):undefined
    const common=joint?create(joint,.5,.51):undefined
    if(joint)shown.add(joint.id)
    const hubs=roots.map(({root},i)=>{
      const r=roots.length===1?0:(small?.265:.276)
      const star=create(root,...polar(angle(i),r,r),common)
      return star
    })
    const groups=hubs.map(()=>[] as Star[])
    // Each lane gets a name before any lane gets a second. Prefer names
    // the edition put in the title and recurring figures on this thread.
    while(shown.size<room){
      const last=shown.size
      roots.forEach((b,i)=>{
        if(shown.size>=room)return
        const n=b.leaves.find(a=>!shown.has(a.id))
        if(n){shown.add(n.id);groups[i].push(n)}
      })
      if(last===shown.size)break
    }
    groups.forEach((names,i)=>{
        const count=names.length
        names.forEach((data,j)=>{
          const spread=roots.length===1?tau:tau/roots.length*.96
          const delta=((j+.5)/count-.5)*spread
          const radius=roots.length===1?.34:micro?.44:.45
          create(data,...polar(angle(i)+delta,radius,radius),hubs[i])
        })
    })
  }
  function focused(focus:Star){
    const {branches,alone,story}=design
    // Only the geometry of this canvas budgets the overview. The unabridged
    // index, person pages and transitions are all separately navigable.
    const compact=h<290||w<345
    const room=Math.max(1,Math.floor(w*h/(story?25200:(compact?14600:15600))))
    const roots=branches.slice(0,Math.max(1,Math.min(room-1,Math.floor(w*h/26200))))
    const count=roots.length
    // With room for just one other person, leave a tappable span of line
    // between the two labels even on a short phone screen.
    const duo=count===1&&roots[0].root.type==='name'&&roots[0].root.line
    const center=create(focus,duo?.24:.49,.49,undefined,true)
    const populated=new Set([focus.id])
    const bone:Spot[]=[]
    const polar=(a:number,x:number,y:number):[number,number]=>[.5+x*Math.cos(a),.5+y*Math.sin(a)]
    const origin=count===2?-.361*tau:count===1?-.19*tau:-.28*tau
    const angle=(i:number)=>origin+i*tau/(count||1)
    for(const [i,branch] of roots.entries()){
      const a=angle(i)
      const [x,y]=duo?[.76,.49]:focus.type==='story'?polar(a,.38,.39):polar(a,story?.344:compact?.37:.276,compact?.385:count>2?.29:.254)
      const b=create(branch.root,x,y,center)
      populated.add(branch.root.id)
      bone.push(b)
    }
    const groups=roots.map(()=>[] as Star[])
    let free=room-points.length
    for(let j=0;free>0&&roots.some(r=>r.leaves[j]);j++)for(const [i,r] of roots.entries()){
      const s=r.leaves[j]
      if(!s||populated.has(s.id)||free<=0)continue
      groups[i].push(s);populated.add(s.id);free--
    }
    settle(40)
    for(const [i,arr] of groups.entries()){
      for(const [j,s] of arr.entries()){
        const delta=compact&&count===2?(j%2?-.83:1.28):((j+.5)/arr.length-.5)*Math.min(Math.PI,tau/count*.91)
        const [x,y]=polar(angle(i)+delta,.424,.429)
        create(s,x,y,bone[i])
      }
    }
    // Place unconnected names at the largest free bearings. Extra names
    // remain in the complete index. No pseudo relationship gets drawn.
    const others=branches.length&&!story?[]:alone.filter(s=>!populated.has(s.id))
    for(const [i,s] of others.slice(0,Math.max(0,free)).entries()){
      let best=-1,bx=.5,by=.5
      for(let j=0;j<72;j++){
        // Begin at an evenly spaced bearing. If that sleeve of the circle
        // fills first, test the rest of the space before hiding any names.
        const arranged=!branches.length&&others.length<=free&&j<8
        if(j===8&&best>=1.34)break
        const a=arranged?-.81+(i/(others.length||1))*tau+(j%4)*.026:j*2.39996+1.84
        const r=arranged?.32+.04*Math.cos(i)+(j>3?.046:0):.27+.16*(j%3)/2
        const [x,y]=polar(a,r,r)
        const d=Math.min(...points.map(b=>Math.hypot((b.x-w*x)/b.w,(b.y-h*y)/b.h)))
        if(d>best){best=d;bx=x;by=y}
      }
      if(best<1.12&&i>0)continue
      create(s,bx,by,undefined,false,!!branches.length)
    }
  }
  function neighbours(){
    field.querySelectorAll('button.star').forEach(n=>n.remove());paper.replaceChildren()
    points=[];links=[]
    if(design.overview)panorama()
    else focused(design.focus)
    settle(90)
    // Fit very compact displays by removing only an obscured overview label.
    // No records are discarded and all entries are available through the index.
    for(const a of [...points].reverse()){
      const i=points.indexOf(a)
      if(i<=0)continue
      if(points.slice(0,i).some(b=>{const d=spacings(a,b);return d.x>6&&d.y>5})){
        const remove=new Set([a,...points.filter(b=>b.target===a)])
        for(const p of remove)p.b.remove()
        points=points.filter(p=>!remove.has(p))
        links=links.filter(l=>{
          if(!remove.has(l.to)&&!remove.has(l.from))return true
          l.dot.remove();l.line.remove();l.tap.remove();return false
        })
      }
    }
    for(const p of points){
      p.px=p.x;p.py=p.y
      const pin=p.b.querySelector<HTMLElement>('.pin')!
      p.dx=pin.offsetLeft+pin.offsetWidth/2-p.b.offsetWidth/2
      p.dy=pin.offsetTop+pin.offsetHeight/2-p.b.offsetHeight/2
    }
    draw(host.performance.now())
  }
  function draw(t:number) {
    // Keep the pointer target still while light and text drift *inside* it.
    // Freeze just the approached label. Dragging still moves the real target.
    for(const p of points){
      p.b.style.transform='translate3d('+(p.x-(p.w-8)/2).toFixed(2)+'px,'+(p.y-(p.h-7)/2).toFixed(2)+'px,0)'
      if(enabled&&!p.hover&&!p.focus&&drag?.point!==p){
        p.fx+=(Math.cos(t/2600+p.seed)*2.8-p.fx)*.15
        p.fy+=(Math.sin(t/2080+p.seed)*2.2-p.fy)*.15
        p.b.style.setProperty('--drift','translate('+p.fx.toFixed(2)+'px,'+p.fy.toFixed(2)+'px)')
      }
    }
    for(const [i,l] of links.entries()){
      const a=l.from,b=l.to
      const x1=a.x+a.dx+a.fx,x2=b.x+b.dx+b.fx,y1=a.y+a.dy+a.fy,y2=b.y+b.dy+b.fy
      for(const el of [l.tap,l.line]){
        el.setAttribute('x1',String(x1));el.setAttribute('y1',String(y1))
        el.setAttribute('x2',String(x2));el.setAttribute('y2',String(y2))
      }
      if(enabled){
        const k=(t*.000158+i*.324)%1
        l.dot.setAttribute('cx',String(x1+(x2-x1)*k))
        l.dot.setAttribute('cy',String(y1+(y2-y1)*k))
        l.dot.style.opacity=String(Math.max(0,Math.sin(k*Math.PI)*1.24-.38))
      }else l.dot.style.opacity='0'
    }
  }
  function resize(){
    if(disposed)return
    const width=field.clientWidth,height=field.clientHeight
    if(width<=0||height<=0||(width===w&&height===h))return
    drag=undefined;w=width;h=height;neighbours()
  }
  let last=0
  function step(t:number){
    if(disposed||!enabled)return
    raf=host.requestAnimationFrame(step)
    if(stage.ownerDocument.hidden||!stage.getClientRects().length||t-last<24)return
    const dt=clamp((t-last)/16.667,.1,3)
    last=t
    for(const p of points) {
      if(drag?.point===p)continue
      const gx=p.px,gy=p.py
      const peer=drag?.point
      const pull=peer&&(peer===p.target||peer.target===p)?.07:0
      p.vx+=(gx-p.x+(peer?(peer.x-peer.px)*pull:0))*.021*dt
      p.vy+=(gy-p.y+(peer?(peer.y-peer.py)*pull:0))*.021*dt
      p.vx*=.824**dt;p.vy*=.824**dt
      p.x+=p.vx*dt;p.y+=p.vy*dt;bound(p)
    }
    settle(3);draw(t)
  }
  const observer=new host.ResizeObserver(resize)
  observer.observe(field);resize()
  if(enabled)raf=host.requestAnimationFrame(step)
  return {
    destroy(){disposed=true;host.cancelAnimationFrame(raf);observer.disconnect()},
    home(){places.clear();neighbours();explain(design.hint)},
    setMotion(on:boolean){enabled=on&&!design.story;host.cancelAnimationFrame(raf);if(enabled)raf=host.requestAnimationFrame(step);else draw(host.performance.now())},
    capture(){return new Map(points.map(p=>[p.data.id,{x:p.px/w,y:p.py/h}]))}
  }
}
