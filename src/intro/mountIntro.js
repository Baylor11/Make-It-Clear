import {createScene} from './Scene.js'
import {INTRO_BRAND} from './brand.js'

export const INTRO_LENGTH=6200
const KEY='mic.intro.v1'
const getSeen=()=>{try{return localStorage.getItem(KEY)}catch{return null}}
const remember=(v)=>{try{localStorage.setItem(KEY,v)}catch{/* private mode */}}

/**
 * Mount on top of the existing home screen. Nothing is posted to a service.
 * Return the teardown function synchronously so StrictMode mounts are safe.
 */
export function mountIntro(options={}){
 const {onFinish, force=false, replayOnly=false, target, manual=false}=options
 const param=new URL(location.href).searchParams.get('intro')
 const replay=force||param==='1'
 const userMotion=matchMedia('(prefers-reduced-motion: reduce)')
 if(!manual&&!force&&!replay&&(userMotion.matches||param==='0')){
   onFinish?.('bypassed');return null
 }
 const short=false
 const total=INTRO_LENGTH
 let disposed=false,frame=0,last=0,t=0,started=false,timer,ro,rx=0,ry=0,hideUntil=-1,delay=0,revealed=false
 const ptr={x:0,y:0,hide:0}
 const ac=new AbortController(),listen=(el,name,fn,opts={})=>el.addEventListener(name,fn,{...opts,signal:ac.signal})
 const host=document.createElement('div')
 host.setAttribute('data-mic-intro','')
 host.setAttribute('role','dialog');host.setAttribute('aria-modal','true')
 host.setAttribute('aria-label',INTRO_BRAND.dialogAriaLabel)
 const orig=document.activeElement
 const page=document.querySelector('#root')
 const wasInert=Boolean(page?.inert)
 function destroy(reason='unmount'){
   if(disposed)return
   disposed=true
   clearTimeout(timer);cancelAnimationFrame(frame);ac.abort();ro?.disconnect()
   delete document.documentElement.dataset.micIntro
   host.remove()
   if(page&&!wasInert)page.inert=false
   if(orig?.isConnected&&orig!==document.body)orig.focus?.({preventScroll:true})
   if(reason!=='unmount'){
    if(!manual&&!replayOnly&&!replay&&(reason==='end'||reason==='skip'))remember(reason==='skip'?'skip':'played')
    onFinish?.(reason)
   }
 }
 const skip=()=>destroy('skip')
 let scene
 try{
  document.documentElement.dataset.micIntro='playing'
  document.body.appendChild(host)
  const root=host.attachShadow({mode:'open'})
  scene=createScene(root)
  const {E,layout,render}=scene
  if(page)page.inert=true
  E.all.style.opacity='1'
  const findTarget=()=>target?.()||document.querySelector('[data-mic-dropzone]')||document.querySelector('[data-testid="empty-file-input"]')?.parentElement
  const relayout=()=>{if(!disposed)layout(findTarget())}
  const draw=()=>{
   if(!short)render(t,ptr)
   else{
     render(4800+t*1.41,ptr,true)
     E.white.style.opacity=String(Math.max(0,1-t/180))
     E.sky.style.opacity=String(.8*(1-t/total))
     E.titlebar.style.opacity='0'
   }
  }
  relayout()
  E.white.style.opacity='1'
  const tick=(now)=>{
   if(disposed)return
   let ms=last?Math.min(235,now-last):0
   last=now
   if(!document.hidden){
    const ratio=1-Math.exp(-ms/125)
    ptr.x+=(rx-ptr.x)*ratio;ptr.y+=(ry-ptr.y)*ratio
    ptr.hide+=((now<hideUntil?1:0)-ptr.hide)*(1-Math.exp(-ms/62))
    t+=ms
    if(t>=total){destroy('end');return}
    if(!short&&!delay&&t>=4530){delay=1;relayout()}
    if(!revealed&&((!short&&t>=5650)||(short&&t>=500))){
     revealed=true
     document.documentElement.dataset.micIntro='revealing'
    }
    draw()
   }
   frame=requestAnimationFrame(tick)
  }
  const go=()=>{
    if(disposed||started)return
    started=true
    clearTimeout(timer)
    relayout();draw()
    if(!manual)frame=requestAnimationFrame(tick)
  }
  const jump=value=>{if(disposed)return;t=Number(value)||0;draw()}
  const ready=scene.ready.then(go).catch(()=>destroy('asset-error'))
  timer=setTimeout(()=>{if(!started)destroy('timeout')},2600)
  listen(window,'resize',()=>{relayout();if(manual)draw()})
  if(window.ResizeObserver){
    ro=new ResizeObserver(relayout)
    const el=findTarget()
    if(el)ro.observe(el)
  }
  listen(window,'keydown',e=>{
    if(e.key==='Escape'){e.preventDefault();e.stopImmediatePropagation();skip()}
    else if(e.key==='Tab'){e.preventDefault();E.skip.focus({preventScroll:true})}
  },{capture:true})
  listen(E.all,'pointermove',ev=>{
    if(ev.pointerType!=='mouse')return
    rx=ev.clientX/innerWidth*2-1;ry=ev.clientY/innerHeight*2-1
    if(Math.abs(ev.movementX)+Math.abs(ev.movementY)>1)hideUntil=performance.now()+620
  },{passive:true})
  listen(E.all,'pointerleave',()=>{rx=ry=0})
  listen(E.all,'click',e=>{
    const button=e.target.closest('button')
    if(button===E.plus){if(t<1080)jump(1080);return}
    if(button===E.send){if(t>=1450&&t<2220)jump(2220);return}
    if(button===E.skip||e.target===E.deck||e.target===E.all)skip()
  })
  // Visible panel: ignore inert areas inside the simulated chat.
  listen(E.panel,'click',e=>e.stopPropagation())
  E.panel.style.pointerEvents='auto'
  listen(document,'visibilitychange',()=>{last=0})
  listen(window,'pagehide',()=>destroy('leave'))
  listen(window,'dragenter',()=>destroy('drop'),{capture:true})
  listen(window,'paste',()=>destroy('paste'),{capture:true})
  if(userMotion.addEventListener)listen(userMotion,'change',e=>{if(e.matches)destroy('reduced')})
  return {destroy,skip,ready,seek:manual?jump:undefined}
 }catch(err){
   destroy('error');console.warn('Make It Clear intro skipped',err);return null
 }
}
