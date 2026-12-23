import { introStyles } from './introStyle.js'
import { INTRO_BRAND } from './brand.js'
const before = INTRO_BRAND.sampleImages.before
const after = INTRO_BRAND.sampleImages.after

const svg=(d,n=24,w=1.8)=>'<svg width="'+n+'" height="'+n+'" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="'+w+'" stroke-linecap="round" stroke-linejoin="round"><path d="'+d+'"/></svg>'
const plus=svg('M12 5V19M5 12H19',27)
const send=svg('M12 20V4m-7 7 7-7 7 7',25,2.2)
const doc=svg('M14.5 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7.5L14.5 2Z M14 2v6h6M5 19l4-4a2 2 0 0 1 3 0l2 2 2-2 4 4M10 10a1.5 1.5 0 1 1-3 0 1.5 1.5 0 1 1 3 0',24)
const spark=(id,n)=>'<svg viewBox="0 0 34 34" width="'+n+'" height="'+n+'"><defs><linearGradient id="'+id+'" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#19c9ff"/><stop offset=".49" stop-color="#256aff"/><stop offset=".93" stop-color="#9562ff"/></linearGradient></defs><path fill="url(#'+id+')" d="M14.6 3.9Q15.6 1.2 16.6 4C18.6 12 20.2 14.6 28.9 16.7Q32.5 18 29 19C21.2 21.1 18.5 23 16.6 31Q15.6 34.8 14.5 31C12.3 23 10.1 21.1 2.2 19Q-1.6 18 2.2 16.8C10.8 14.5 12.6 12 14.6 3.9Z M27 1Q27.35 0 27.8 1Q28.9 5.3 33 6.3Q34 6.8 33 7.3Q29.1 8.3 27.8 12.3Q27.4 13.2 27 12.3Q26 8.3 21.7 7.2Q20.8 6.8 21.7 6.3Q26 5 27 1Z"/></svg>'
const copy=INTRO_BRAND.promptMarkup
const clamp=v=>Math.min(1,Math.max(0,v))
const mix=(a,b,t)=>a+(b-a)*t
const smooth=x=>x*x*(3-2*x)
const ease=x=>x<.5?4*x*x*x:1-Math.pow(-2*x+2,3)/2
const out=x=>1-Math.pow(1-x,3)
const seg=(t,a,b,curve=smooth)=>curve(clamp((t-a)/(b-a)))
const px=x=>x.toFixed(2)+'px'
const transform=(n,t)=>n.style.transform=t
const alpha=(n,x)=>{n.style.opacity=clamp(x).toFixed(3)}
function box(n,x,y,w,h){
 const s=n.style
 s.left=px(x);s.top=px(y)
 if(w!=null)s.width=px(w)
 if(h!=null)s.height=px(h)
}
const translate=(x,y,s=1)=>'translate3d('+px(x)+','+px(y)+',0) scale('+s+')'
// Project filaments of a twisting, three-lobed shell. No network or WebGL context.
function iris(c,t){
 const ctx=c.getContext('2d')
 if(!ctx)return
 const full=c.width
 ctx.setTransform(1,0,0,1,0,0);ctx.clearRect(0,0,full,full)
 ctx.translate(full/2,full/2);ctx.scale(full/194,full/194)
 ctx.rotate(-.43+t*.19)
 const tau=2*Math.PI
 const fog=ctx.createRadialGradient(0,0,0,0,0,93)
 fog.addColorStop(0,'rgba(169,222,255,.30)');fog.addColorStop(.62,'rgba(145,163,254,.24)');fog.addColorStop(1,'rgba(191,216,255,0)')
 ctx.fillStyle=fog;ctx.fillRect(-97,-97,194,194)
 const gradient=ctx.createLinearGradient(-64,-60,69,55)
   gradient.addColorStop(0,'rgba(0,192,253,.67)');gradient.addColorStop(.44,'rgba(20,103,251,.57)');gradient.addColorStop(.74,'rgba(86,78,255,.53)');gradient.addColorStop(1,'rgba(186,106,254,.66)')
 ctx.strokeStyle=gradient
 for(let i=0;i<100;i++){
   const k=i/100,turn=t*.94+k*tau
   ctx.globalAlpha=.34+.32*(.5+.5*Math.cos(turn*2-1.2))
   ctx.lineWidth=.85+1.12*(.5+.5*Math.sin(turn))
   ctx.beginPath()
   for(let j=0;j<=110;j++){
     let u=j*tau/110
     const r=54+10*Math.cos(3*u+turn)+9*Math.sin(2*u-1.7*t)+11*Math.cos(turn+u)+4*Math.cos(4*u-.5*t)
     const x=r*Math.cos(u)+5*Math.sin(turn+.8*t)
     const y=r*Math.sin(u)+7*Math.cos(turn+2*u)
     if(!j)ctx.moveTo(x,y);else ctx.lineTo(x,y)
   }
   ctx.closePath();ctx.stroke()
 }
 ctx.globalAlpha=1
}
export function createScene(root){
 root.innerHTML='<style>'+introStyles+'</style>'+ `
 <div id="all">
   <div id="back"><div id="sky">
     <svg class="flow" viewBox="0 0 1500 900" preserveAspectRatio="xMidYMid slice" fill="none">
       <defs>
         <linearGradient id="veil" x1="0" y1="1" x2="1" y2="0"><stop stop-color="#86bcff" stop-opacity=".02"/><stop offset=".54" stop-color="#fff" stop-opacity=".56"/><stop offset=".8" stop-color="#fff" stop-opacity=".03"/></linearGradient>
         <linearGradient id="veil2"><stop stop-color="#fff" stop-opacity="0"/><stop offset=".79" stop-color="#bac0ff" stop-opacity=".19"/><stop offset="1" stop-color="#fff" stop-opacity=".65"/></linearGradient>
       </defs>
       <path d="M-50 790 C280 240 786 926 1650 -70 L1660 910 L-50 910Z" fill="url(#veil)"/>
       <path d="M-50 896 C446 622 435 936 1512 191 L1600 925 L-50 925Z" fill="url(#veil2)"/>
     </svg>
   </div></div>
   <div id="titlebar">
     <div class="lock"><span class="logo"></span>${INTRO_BRAND.brandName}</div>
     <button id="skip" type="button" aria-label="${INTRO_BRAND.skipLabel}">${INTRO_BRAND.skipLabel}${svg('M4 12H20m-6-6 6 6-6 6',16)}</button>
   </div>
   <div id="deck">
     <div id="stage">
       <div id="panel" aria-hidden="true">
         <div id="glass"></div>
         <div id="head"><div class="ai">${spark('blueStar',28)} ${INTRO_BRAND.assistantLabel}</div><div class="pill">${INTRO_BRAND.headerBadge}</div></div>
         <div id="hello"><canvas width="410" height="410" id="bloom"></canvas><div id="question">${INTRO_BRAND.greeting}</div></div>
       </div>
       <div id="compose"></div>
       <div id="attachment" aria-hidden="true">
         <img alt="" id="before" draggable="false"><img alt="" id="after" draggable="false">
         <div id="shine"></div>
         <svg id="annotation" viewBox="0 0 900 270" fill="none">
           <g transform="rotate(-2 371 135)">
             <ellipse cx="371" cy="135" rx="180" ry="116" stroke="#fff" stroke-opacity=".85" stroke-width="5.6"/>
             <ellipse cx="371" cy="135" rx="180" ry="116" stroke="#1660f7" fill="#4388ff" fill-opacity=".039" stroke-width="3.3" stroke-linecap="round" stroke-dasharray="8 8"/>
           </g>
           <g id="number"><circle cx="226" cy="70" r="20" fill="#145ffc" stroke="#fff" stroke-width="3.6"/><text x="226" y="78" fill="white" text-anchor="middle" font-family="Arial,sans-serif" font-weight="700" font-size="24">1</text></g>
         </svg>
       </div>
       <div id="rowPrompt">${copy}</div>
       <div id="speech">${copy}</div>
       <div id="status">${spark('replyStar',24)}<div id="dots"><i></i><i></i><i></i></div><div id="understood">已理解你的修改要求。</div><div id="response"><b>已修改完成，</b>其他部分保持不变。</div></div>
       <div id="bar">
         <button id="plus" tabindex="-1" aria-label="演示上传图片">${plus}</button>
         <div id="hint">添加图片，告诉我你的想法…</div>
         <button id="send" tabindex="-1" aria-label="演示发送消息">${send}</button>
       </div>
       <div id="cue">上传图片</div>
       <div id="dropIcon" aria-hidden="true">${plus}${doc}</div>
       <div id="ripple"></div>
       <div id="pointer"><svg width="35" height="41" viewBox="0 0 35 41"><path d="M2.4 2.6C2.3 1.5 3.45.95 4.2 1.6L31.7 22.3Q33.2 23.8 31.3 24L19.6 24.7L13.7 36.3Q12.7 38 11.6 36.35Z" fill="#131c2c" stroke="white" stroke-linejoin="round" stroke-width="2.35"/></svg></div>
     </div>
     <div id="tagline"><div id="word"><span>Make</span> <span>It</span> <span>Clear</span></div><div id="sentence">点出位置，说清修改。</div></div>
   </div>
   <div id="white"></div>
 </div>`
 const E=Object.fromEntries(Array.from(root.querySelectorAll('[id]')).map(e=>[e.id,e]))
 E.before.src=before;E.after.src=after
 E.pointer.style.left='0';E.pointer.style.top='0';E.pointer.style.pointerEvents='none'
 E.ripple.style.pointerEvents='none'
 const dots=Array.from(E.dots.children),words=Array.from(E.word.children)
 const icons=E.dropIcon.children
 const ready=Promise.all([E.before,E.after].map(m=>m.decode?m.decode():Promise.resolve()))
 let w,h,pad,mini,scale,cy,cx,bw,bh,bar,ix,iy,iw,ih,L,R,home,gap
 function layout(target){
   const vw=window.innerWidth,vh=window.innerHeight
   mini=vw<610;w=mini?Math.max(362,vw-32):Math.min(840,vw-74)
   h=mini?436:Math.max(485,546-(840-w)*.16)
   gap=mini?16:36
   scale=Math.min((vw-(mini?24:48))/w,(vh-Math.min(132,vh*.19))/h,1.065)
   if(!Number.isFinite(scale)||scale<=0)scale=.86
   cx=vw/2;cy=vh/2+Math.min(12,vh*.016)
   E.stage.className=mini?'small':''
   box(E.stage,cx-w/2,cy-h/2,w,h)
   bar=h-gap-39
   bw=w-2*gap;bh=78
   L=gap+(mini?32:39);R=w-L
   pad=mini?11:15
   ix=gap+pad; iw=w-2*ix;ih=iw*.3;iy=bar-ih-(mini?89:107)
   box(E.bar,ix,bar-39,iw,78)
   box(E.cue,L-27,bar-84)
   box(E.hello,0,mini?63:69,w,bar-(mini?107:116))
   box(E.attachment,ix,iy,iw,ih)
   box(E.rowPrompt,ix+6,iy+ih+(mini?5:13))
   E.speech.style.right=px(gap+2)
   E.speech.style.top=px(mini?80:83)
   E.status.style.left=px(gap+4);E.status.style.top=px(bar-(mini?91:87))
   E.dropIcon.style.width=E.dropIcon.style.height='48px'
   let rect=target?.getBoundingClientRect()
   if(!rect||rect.width<20||rect.height<24)rect={x:vw/2-Math.min(vw-48,672)/2,y:vh/2-132,width:Math.min(vw-48,672),height:310}
   const fileIcon=target?.querySelector('svg')?.getBoundingClientRect()
   home={x:(rect.x-cx)/scale+w/2,y:(rect.y-cy)/scale+h/2,w:rect.width/scale,h:rect.height/scale,iconY:((fileIcon?.height?fileIcon.y+fileIcon.height/2:rect.y+64)-cy)/scale+h/2}
   E.tagline.style.top=px(Math.max(66,rect.y-(mini?105:137)))
   E.tagline.style.left='0'
   E.tagline.dataset.space=String(rect.y)
 }
 function render(t, pointer, tiny=false){
   const S=(a,b,f)=>seg(t,a,b,f)
   const start=S(20,710,out), greeting=S(80,724,out), upload=S(1080,1450,ease), load=S(1230,1610,out)
   const sent=S(2215,2660,ease),afterSend=S(2410,2680,out)
   const retract=S(4600,5040,ease), handoff=S(4750,5700,ease), end=S(5450,6140)
   const mx=pointer.x,my=pointer.y,exit=1-S(4640,5420)
   const open=tiny?0:1
   alpha(E.white,1-S(0,360));alpha(E.titlebar,1-S(4780,5250))
   alpha(E.back,1-end);alpha(E.sky,(1-S(4750,5780))*.94)
   transform(E.sky,translate(mx*24+9*Math.sin(t*.00065),my*17+10*Math.cos(t*.0008),1.04))
   transform(E.stage,translate(3*mx*exit,3*my*exit+(1-start)*30,scale*(.95+.05*start))+' perspective(1450px) rotateY('+(mx*1.1*exit)+'deg) rotateX('+(-my*.93*exit)+'deg)')
   alpha(E.stage,start*open);alpha(E.panel,1-retract);E.panel.style.pointerEvents=retract<.99?'auto':'none'
   if((t<480||t>4630)&&!tiny)E.panel.style.filter=retract===1?'none':'blur('+px((1-start)*4+retract*3)+')'
   else E.panel.style.filter='none'
   transform(E.panel,translate(0,-29*retract,1-.028*retract))
   const fade=S(1060,1255)
   alpha(E.hello,greeting*(1-fade)); transform(E.hello,translate(0,18*(1-greeting)-56*fade,.92+.08*greeting-.13*fade))
   if(t<1260)iris(E.bloom,t*.001)
   const mode=upload*(1-sent)
   const y=mix(bar-bh/2,iy-pad,mode)
   box(E.compose,mix(gap,home.x,handoff),mix(y,home.y,handoff),mix(bw,home.w,handoff),mix(bar+39-y,home.h,handoff))
   const comp=E.compose.style
   comp.borderRadius=px(mix(24,8/scale,handoff))
   comp.borderStyle=handoff>.93?'dashed':'solid'
   comp.borderColor=mode>.05?'#a1beff':handoff>.5?'#cbd5e1':'#ccdaf4'
   comp.boxShadow='0 8px 24px -6px rgba(48,92,181,'+(.136*(1-handoff))+')'
   alpha(E.compose,1-end)
   const photoDest=mini? (136+(358-w)*.07):147
   const dy=photoDest-iy
   const post=S(4620,4970,ease)
   alpha(E.attachment,load*(1-post))
   E.attachment.style.clipPath=upload<1?'inset('+px(Math.max(0,Math.min(ih,y-iy+pad-8)))+' 0 0 0 round 15px)':'none'
   transform(E.attachment,translate(0,dy*sent+26*(1-load)-22*post,.93+.07*load-.024*post))
   const annotate=S(1310,1640,out),wipe=S(3150,3980,smooth)
   alpha(E.annotation,annotate*(1-S(3180,3420)))
   const bump=S(2590,2930)*(1-S(2930,3290))
   transform(E.annotation,'scale('+(1+.026*bump)+')')
   E.annotation.style.transformOrigin='41% 50%'
   E.annotation.style.filter=bump>.015?'drop-shadow(0 1px '+px(6*bump)+' #366cff)':'none'
   E.after.style.clipPath='polygon(0 0,'+((wipe*126)-9)+'% 0,'+((wipe*126)-19)+'% 100%,0 100%)'
   alpha(E.shine,wipe<.01||wipe>.99?0:1);transform(E.shine,translate((wipe*1.26-.64)*iw,0))
   const msg=S(1400,1690,out)
   alpha(E.rowPrompt,msg*(1-S(2220,2390)));transform(E.rowPrompt,translate(0,11*(1-msg)-9*sent))
   alpha(E.speech,afterSend*(1-post));transform(E.speech,translate(0,18*(1-afterSend)-10*post,.95+.05*afterSend))
   const status=S(2520,2620,out)
   alpha(E.status,status*(1-post));transform(E.status,translate(0,(1-status)*8-15*post))
   alpha(E.dots,1-S(2700,2820));dots.forEach((v,i)=>transform(v,translate(0,Math.sin(t*.016-1.34*i)*3)))
   const understand=S(2770,2910),done=S(3560,3770,out)
   alpha(E.understood,understand*(1-S(3380,3560)));transform(E.understood,translate(0,5*(1-understand)-6*done))
   alpha(E.response,done);transform(E.response,translate(0,9*(1-done)))
   alpha(E.hint,(1-S(1090,1220))+.77*S(2400,2660))
   const hintText=t<2200?'添加图片，告诉我你的想法…':'输入消息…'
   if(E.hint.textContent!==hintText)E.hint.textContent=hintText
   const hover=S(875,1000)*(1-S(1170,1350)),pressed=S(1000,1085)*(1-S(1085,1240))
   const hover2=S(1900,2090)*(1-S(2250,2490)),press2=S(2120,2220)*(1-S(2220,2340))
   transform(E.plus,'scale('+(1+.09*hover-.21*pressed)+')')
   E.plus.style.backgroundColor=hover>.3?'#dfebff':'#f1f5f9'
   transform(E.send,'scale('+(1+.08*hover2-.20*press2)+')')
   const plusfade=S(4740,4820)
   alpha(E.bar,1-S(4660,4920));alpha(E.plus,1-plusfade)
   E.plus.style.pointerEvents=t<1100?'auto':'none';E.send.style.pointerEvents=t>=1450&&t<2220?'auto':'none'
   const tip=S(876,985)*(1-S(1110,1290))
   alpha(E.cue,tip);transform(E.cue,translate(0,(1-tip)*6,.91+.09*tip))
   const r=t<1700?S(1080,1520,out):S(2210,2640,out)
   box(E.ripple,(t<1700?L:R)-46,bar-46)
   transform(E.ripple,'scale('+(.16+r*.91)+')');alpha(E.ripple,(r<=0?0:1-r)*.96)
   const approach=S(370,1010,ease),move=S(1400,2130,ease),away=S(2340,2910,out)
   const x=mix(.87*w,L,approach)+(R-L)*move+away*54
   const py=bar+(1-approach)*(.18*h)-48*Math.sin(approach*Math.PI)+15*Math.sin(move*Math.PI)+away*32
   alpha(E.pointer,S(372,607)*(1-S(2420,2790))*(1-pointer.hide))
   transform(E.pointer,translate(x-2,py-2,(1-.162*(pressed+press2))*(mini?.8:1))+' rotate('+(-6*approach+6*move+6*away)+'deg)')
   const iconShift=S(4760,5640,ease)
   box(E.dropIcon,mix(L,home.x+home.w/2,iconShift)-24,mix(bar,home.iconY,iconShift)-24)
   transform(E.dropIcon,'scale('+mix(mini?.875:1,1/scale,iconShift)+')')
   E.dropIcon.style.borderRadius=px(mix(24,8,iconShift))
   alpha(E.dropIcon,plusfade*(1-end));alpha(icons[0],1-S(5010,5390));alpha(icons[1],S(5120,5480))
   transform(icons[0],'rotate('+(iconShift*90)+'deg)')
   const tagOut=S(5860,6190)
   box(E.tagline,0,tiny||Number(E.tagline.dataset.space)<180?window.innerHeight/2-56:Math.max(66,Number(E.tagline.dataset.space)-(mini?105:137)))
   const extra=Number(E.tagline.dataset.space)<180&&!tiny
   if(extra){E.tagline.style.top=px(window.innerHeight/2-46);alpha(E.compose,1-S(4950,5300));alpha(E.dropIcon,0);alpha(E.back,1-S(5800,6190))}
   alpha(E.tagline,1-tagOut)
   words.forEach((el,i)=>{const a=S(4790+i*55,5210+i*55,out);alpha(el,a);transform(el,translate(0,(1-a)*17-tagOut*9))})
   const tagline=S(5080,5480,out);alpha(E.sentence,tagline);transform(E.sentence,translate(0,(1-tagline)*9-tagOut*6))
 }
 return {E,ready,layout,render}
}
