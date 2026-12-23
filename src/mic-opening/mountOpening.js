import {MIC as m,LENGTH} from './settings.js'
import {painter,neutral} from './paint.js'
import stoneURL from './stone.webp'

export const INTRO_LENGTH=LENGTH
let previous
export function setSkipWelcome(v){
 try{ if(v)localStorage.setItem(m.key,'1');else localStorage.removeItem(m.key);return true }
 catch{return false}
}
export function skipsWelcome(){
 try{return localStorage.getItem(m.key)==='1'}catch{return false}
}
const limit=(n,min,max)=>Math.max(min,Math.min(max,n))
const make=(w,h)=>{const a=document.createElement('canvas');a.width=w;a.height=h;return a}
const css=`
:host{all:initial;position:fixed;inset:0;display:block;overflow:hidden;background:#f6f7ff;z-index:2147483550;isolation:isolate;contain:strict;color-scheme:light;user-select:none;touch-action:manipulation;font-family:Inter,"PingFang SC","Noto Sans CJK SC",sans-serif}
canvas{display:block;width:100%;height:100%;pointer-events:auto}
button{appearance:none;display:block;position:absolute;border:0;border-radius:999px;background:none;color:transparent;font:inherit;cursor:pointer;outline:none;padding:0;-webkit-tap-highlight-color:transparent}
button[hidden]{display:none}
:host([data-nav]) button:focus-visible{outline:3px solid #5b7dff;outline-offset:3px}
#skipNext{border-radius:8px}
.a11y{position:absolute;width:1px;height:1px;overflow:hidden;white-space:nowrap;clip-path:inset(50%);margin:0}
`

// A single full-viewport layer. Promise completion controls the release of the scene.
// onStart({ host, dismiss }) may call dismiss() once a real home transition mask covers it.
export function mountOpening(opts={}){
 previous?.destroy()
 const {force=false,mode='intro',onStart,onBypass,onError}=opts
 const motion=window.matchMedia('(prefers-reduced-motion: reduce)')
 const bypass=!force&&skipsWelcome()
 if(bypass){
   let disposed=false
   queueMicrotask(()=>{if(!disposed)onBypass?.()})
   return {destroy(){disposed=true},skip(){},replay(){},ready:Promise.resolve(false)}
 }
 const host=document.createElement('div')
 host.setAttribute('data-mic-opening','')
 host.setAttribute('role','dialog');host.setAttribute('aria-modal','true')
 host.setAttribute('aria-label','Make It Clear')
 const root=host.attachShadow({mode:'open'})
 root.innerHTML='<style>'+css+'</style><canvas aria-hidden="true"></canvas><div class="a11y" aria-live="polite"></div><button hidden id="action" type="button"></button><button hidden id="start" type="button"></button><button hidden id="skipNext" type="button" role="checkbox"></button>'
 const [action,start,skipNext]=root.querySelectorAll('button')
 const canvas=root.querySelector('canvas'),info=root.querySelector('.a11y')
 const before=document.activeElement,app=opts.appRoot===undefined?document.getElementById('root'):opts.appRoot
 const inertBefore=app?.inert
 const ctrl=new AbortController(),motionless=()=>motion.matches
 const on=(t,n,f,options={})=>t.addEventListener(n,f,{...options,signal:ctrl.signal})
 const startAtWelcome=motionless()||mode==='welcome'
 let timer=0,frame=0,last=0,drawn=0,t=startAtWelcome?LENGTH:0
 let loaded=false,disposed=false,firing=false,scene,hits,live=false
 let w=0,h=0,started=false,settle,dirty=true,observer
 const p=neutral(),want=neutral()
 p.checked=skipsWelcome()
 const ready=new Promise(r=>settle=r)
 const fail=err=>{try{onError?.(err)}catch{}}
 function destroy(){
   if(disposed)return
   disposed=true;ctrl.abort();clearTimeout(timer);cancelAnimationFrame(frame);observer?.disconnect()
   if(app&&!inertBefore)app.inert=false
   if(motion.removeListener)motion.removeListener(motionChange)
   scene?.release();canvas.width=1;canvas.height=1;host.remove()
   if(before?.isConnected&&before!==document.body)before.focus?.({preventScroll:true})
   if(previous?.destroy===destroy)previous=undefined
   settle(false)
 }
 function fatal(err){if(!disposed){destroy();fail(err);onBypass?.()}}
 const position=(el,r)=>{Object.assign(el.style,{left:r.x+'px',top:r.y+'px',width:r.w+'px',height:r.h+'px'})}
 function updateControls(){
  live=t>=LENGTH
  action.hidden=!loaded||live;action.setAttribute('aria-label',m.skip)
  start.hidden=skipNext.hidden=!live
  start.setAttribute('aria-label',m.open)
  skipNext.setAttribute('aria-label',m.next);skipNext.setAttribute('aria-checked',String(p.checked))
  info.textContent=live?m.title.join('')+'。'+m.description:'开场动画。'+m.ask+' '+m.inscription
  if(live&&root.activeElement===action)start.focus({preventScroll:true})
 }
 function redraw(){
   if(disposed||!scene||!hits)return
   try{scene.paint(t,p,motionless()&&live);dirty=false}catch(e){fatal(e)}
 }
 function resize(){
  if(disposed||!scene)return
  w=Math.max(1,host.clientWidth||innerWidth);h=Math.max(1,host.clientHeight||innerHeight)
  const density=Math.min(window.devicePixelRatio||1,2.25,Math.sqrt(2950000/(w*h)))
  try{
    hits=scene.resize(w,h,density)
    position(action,hits.action);position(start,hits.start);position(skipNext,hits.skipNext)
    redraw()
  }catch(e){fatal(e)}
 }
 function forcePaint(){dirty=true;if(live&&motionless())redraw()}
 function tick(now){
  frame=0
  if(disposed||document.hidden||firing||!loaded)return
  const dt=last?limit(now-last,0,120):0;last=now
  const instant=live&&motionless()
  if(!instant)t+=dt
  const ratio=instant?1:1-Math.exp(-dt/108)
  for(const a of ['x','y','inside','mark','start','pressed','replay'])p[a]+=(want[a]-p[a])*ratio
  if(t>=LENGTH&&!live){updateControls();dirty=true}
  if(dirty||now-drawn>=(live?1000/30-1:1000/60-1)){
   redraw();drawn=now
  }
  if(!disposed&&!instant)frame=requestAnimationFrame(tick)
 }
 function wake(){
   cancelAnimationFrame(frame);frame=0;last=0;dirty=true
   if(!disposed&&!document.hidden&&loaded&&!firing)frame=requestAnimationFrame(tick)
 }
 function skip(){
   if(disposed||firing||!loaded||live)return
   t=LENGTH;updateControls();redraw();wake()
 }
 function replay(){
   if(disposed||firing||!loaded)return
   // Replay is a deliberate user action, even with reduced motion enabled.
   if(!started){return}
   t=0;want.pressed=want.mark=want.start=0
   updateControls();action.focus({preventScroll:true});redraw();wake()
 }
 function motionChange(){if(motionless())skip();wake()}
 async function enter(){
   if(!live||disposed||firing)return
   firing=true;cancelAnimationFrame(frame);frame=0;start.disabled=true
   setSkipWelcome(p.checked)
   let timerId
   try{
    const running=Promise.resolve(onStart?.({host,dismiss:destroy}))
    const limitTime=new Promise(resolve=>{timerId=setTimeout(resolve,5600)})
    await Promise.race([running,limitTime])
   }catch(e){fail(e)}
   finally{clearTimeout(timerId);destroy()}
 }
 const api={ready,destroy,skip,replay}
 previous=api
 try{
  document.body.appendChild(host)
  if(app&&app!==document.body&&!app.contains(host))app.inert=true
  on(action,'click',()=>{if(!live)skip()})
  on(start,'click',enter)
  on(host,'pointerdown',()=>host.removeAttribute('data-nav'))
  // The two in-scene interactions only advance the locally rendered story.
  on(canvas,'click',e=>{
    if(live||!hits)return
    const inside=q=>Math.hypot(e.clientX-q.x,e.clientY-q.y)<q.r
    if(t<1450&&inside(hits.plus)){t=1450;wake()}
    else if(t>1830&&t<3060&&inside(hits.send)){t=3060;wake()}
  })
  on(start,'pointerdown',()=>{want.pressed=1;forcePaint()})
  on(skipNext,'click',()=>{
   p.checked=!p.checked;skipNext.setAttribute('aria-checked',String(p.checked));forcePaint()
  })
  const unpress=()=>{want.pressed=0;forcePaint()}
  on(window,'pointerup',unpress);on(window,'pointercancel',unpress)
  on(host,'pointermove',ev=>{
   if(ev.pointerType==='touch'||!hits)return
   const x=ev.clientX,y=ev.clientY
   const inside=q=>+(x>=q.x&&x<=q.x+q.w&&y>=q.y&&y<=q.y+q.h)
   want.x=x/w*2-1;want.y=y/h*2-1;want.inside=1
   want.start=inside(hits.start);want.mark=inside(hits.mark);want.replay=inside(hits.action)
  },{passive:true})
  const leave=()=>{for(const a of ['inside','x','y','start','mark','replay','pressed'])want[a]=0}
  on(host,'pointerleave',leave);on(window,'blur',leave)
  on(window,'keydown',e=>{
    if(!loaded||disposed)return
    if(e.key==='Escape'&&!live){e.preventDefault();e.stopImmediatePropagation();skip();return}
    if(e.key==='Tab'&&!firing){
      host.setAttribute('data-nav','')
      const list=live?[start,skipNext]:[action],i=list.indexOf(root.activeElement)
      e.preventDefault();e.stopImmediatePropagation();list[i<0?(e.shiftKey?list.length-1:0):(i+(e.shiftKey?-1:1)+list.length)%list.length].focus({preventScroll:true})
    }
  },{capture:true})
  on(window,'resize',resize)
  if(window.ResizeObserver){observer=new ResizeObserver(()=>{if(w!==host.clientWidth||h!==host.clientHeight)resize()});observer.observe(host)}
  on(document,'visibilitychange',wake);on(window,'pageshow',wake)
  on(window,'pagehide',e=>{if(!e.persisted)destroy()})
  if(motion.addEventListener)on(motion,'change',motionChange);else motion.addListener(motionChange)
  function boot(image){
    if(loaded||disposed)return
    clearTimeout(timer)
    try{
     started=!!image
     if(!started)t=LENGTH
     scene=painter(canvas,make,image)
     loaded=true;resize();if(disposed)return
     updateControls()
     if(!started){action.hidden=true;fail(new Error('岩画素材不可用，已直接显示欢迎页'))}
     if(disposed)return
     if(!live)action.focus({preventScroll:true})
     settle(true);wake()
    }catch(error){fatal(error)}
  }
  const image=new Image()
  image.onload=()=>boot(image);image.onerror=()=>boot(null)
  timer=setTimeout(()=>boot(null),4200);image.src=stoneURL
 }catch(e){fatal(e)}
 return api
}
