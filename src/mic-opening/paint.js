import {MIC as m,LENGTH} from './settings.js'
import {clamp,mix,smooth,ease,out,seq,TAU,rng,layer,line,dot,round,ramp,halo,font,text,shape,spark,mark,prepareStone} from './graphics.js'

function wrap(c,s,max){
 const chunks=s.match(/[A-Za-z]+(?: [A-Za-z]+)*|[\u3000-\u9fff][。！、，？]?|[^]/gu)||[]
 let word='',rows=[]
 for(const piece of chunks){
   if(word&&c.measureText(word+piece).width>max){rows.push(word.trim());word=piece.trimStart()}
   else word+=piece
 }
 if(word.trim())rows.push(word.trim())
 return rows
}
function layout(c,w,h){
 const phone=w<620,scale=Math.min(1.16,Math.max(.75,Math.min(w/1440,h/890)))
 const margin=phone?20:Math.min(72,w*.051),headY=phone?41:Math.min(68,Math.max(31,h*.078))
 const pw=phone?Math.max(430,w-28):Math.min(830,w-66),ph=phone?450:Math.min(566,Math.max(470,Math.round(pw*.69)))
 const fit=Math.min((w-(phone?22:54))/pw,(h-(headY+46))/ph,1.08)
 const S=Math.max(.22,fit), cx=w/2,cy=h/2+Math.min(23,h*.033)
 const G=phone?21:34,iw=pw-2*(G+13),ih=iw/3,bar=ph-G-37
 const finalY=phone?141:125
 const u={w:pw,h:ph,cx,cy,G,S,iw,ih,bar,ix:G+13,startY:bar-90-ih,finalY,phone}
 let title=Math.min(w*(phone?.122:.092),h*.129,132),sub=phone?Math.min(17,w*.043):Math.min(24,Math.max(16,21.5*scale)),lead=sub*1.72
 title=Math.min(title,(w-54)/6.36)
 let buttonH=phone?55:Math.min(74,70*scale),buttonW=phone?193:Math.min(252,232*scale)
 const maxLine=phone?w-45:Math.min(w*.85,906*scale)
 font(c,sub,400)
 let lines=wrap(c,m.description,maxLine)
 // Avoid orphans at the end of the Chinese description.
 if(lines.length>1){
  const n=lines.length
  for(let width=maxLine*.985;width>maxLine*.64;width-=3){
    const candidate=wrap(c,m.description,width)
    if(candidate.length>n)break
    lines=candidate
  }
 }
 const groups=m.description.split('。').filter(Boolean).map(s=>s+'。')
 if(groups.every(s=>c.measureText(s).width<maxLine))lines=groups
 if(phone&&w>=363){
  const short=['Make It Clear 是一款可视化批注工具，','帮助你更准确地向 AI 或他人表达修改意图。','你可以直接在画面上圈出位置，','写下或说出修改意见，一键生成清晰的修改说明。']
  if(short.join('')===m.description){
   sub=Math.min(sub,(w-32)/Math.max(...short.map(s=>c.measureText(s).width))*sub)
   lead=sub*1.83;lines=short
  }
 }
 const firstGap=Math.min(67,title*.51+sub*.9),secondGap=Math.min(57,Math.max(27,h*.055))
 let ty=phone?h*.337:h*.361
 const rhythm=title*.55+firstGap+(lines.length-1)*lead+secondGap+sub*.6+buttonH
 const fitY=Math.min(1,Math.max(.28,(h-headY-65)/(rhythm+title*.73+68)))
 const total=(rhythm+title*.73+68)*fitY
 ty=Math.max(ty,headY+34+title*.76*fitY)
 ty=Math.min(ty,h-total+title*.73*fitY-12)
 if(fitY<1){title*=fitY;sub*=fitY;lead*=fitY;buttonH*=fitY;buttonW*=fitY}
 const by=ty+title*.55+firstGap*fitY
 const py=by+(lines.length-1)*lead+secondGap*fitY+sub*.6
 const prefY=py+buttonH+Math.min(45,(phone?33:39)*scale*fitY)
 const xstep=title*1.035
 const tag={x:cx-xstep,y:ty-title*.04,rx:1.20*title,ry:.722*title}
 const q={x:cx-buttonW/2,y:py,w:buttonW,h:buttonH}
 const hits={
    plus:{x:cx+S*(G+37-pw/2),y:cy+S*(bar-ph/2),r:24*S},
    send:{x:cx+S*(pw/2-G-37),y:cy+S*(bar-ph/2),r:24*S},
    action:{x:w-margin-78,y:headY-22,w:82,h:44},
    start:q,
    skipNext:{x:cx-112,y:prefY-21,w:224,h:42},
    mark:{x:tag.x-tag.rx,y:tag.y-tag.ry,w:tag.rx*2,h:tag.ry*2}
 }
 return {w,h,cx,phone,margin,headY,scale,u,title,sub,lead,lines,ty,by,prefY,tag,xstep,hits}
}

function num(c,x,y,r){
 c.save();dot(c,x,y,r+Math.max(1.4,r*.14),'#fff')
 dot(c,x,y,r,ramp(c,x,y-r,x,y+r,'#355dff','#1140ef'))
 text(c,'1',x,y+.05*r,1.29*r,700,'white','center');c.restore()
}
const ringAt=(c,k,a,col,sw,ds)=>{
 c.save();c.translate(k.x,k.y);c.rotate(k.rot??-.12);c.beginPath()
 if(ds)c.setLineDash(ds)
 c.ellipse(0,0,k.rx,k.ry,0,-1.04,-1.04+TAU*a)
 c.strokeStyle=col;c.lineWidth=sw;c.lineCap='round';c.stroke();c.restore()
}
function badge(c,k,r){
 const a=-.915,co=Math.cos(k.rot??-.12),si=Math.sin(k.rot??-.12)
 const x=k.rx*Math.cos(a),y=k.ry*Math.sin(a)
 num(c,k.x+x*co-y*si,k.y+x*si+y*co,r)
}
function softRect(c,x,y,w,h,r,fill,col,blur,dy,border){
 c.save();c.shadowColor=col;c.shadowBlur=blur;c.shadowOffsetY=dy
 round(c,x,y,w,h,r,fill,border);c.restore()
}
function under(c,P,make){
 const {w,h}=P,cv=make(Math.ceil(w*.62),Math.ceil(h*.62)),b=cv.getContext('2d')
 b.scale(cv.width/w,cv.height/h)
 b.fillStyle=ramp(b,0,0,w,h,'#eef4ff','#fdfbff','#f3edff');b.fillRect(0,0,w,h)
 halo(b,w*.02,h*.52,w*.48,h*.81,'#beccffc2')
 halo(b,w*.96,h*.65,w*.44,h*.77,'#ffe0fac9')
 halo(b,w*.68,-h*.13,w*.65,h*.5,'#c7c7ff70')
 halo(b,w*.47,h*.43,w*.65,h*.72,'#fffffffd',.19)
 return cv
}
function makeNoise(make){
 const side=220,n=make(side,side),ctx=n.getContext('2d'),img=ctx.createImageData(side,side),random=rng(714)
 for(let j=0;j<img.data.length;j+=4){
  const k=random()>.5
  img.data[j]=k?255:24;img.data[j+1]=k?255:22;img.data[j+2]=k?255:96;img.data[j+3]=Math.floor((random()**1.25)*35)
 }
 ctx.putImageData(img,0,0);return n
}
function drawField(c,P,t,p,base,noise,quiet){
 const {w,h}=P,level=seq(t,5560,7110)
 const tm=quiet?.52:t*TAU/15600
 c.drawImage(base,0,0,w,h)
 const ox=p.x*.028*w,oy=p.y*.027*h
 layer(c,.40+.27*level,()=>{
   halo(c,w*(.27+.05*Math.sin(tm))+ox,h*.93+oy,w*.59,h*.65,'#abc8ffab')
   halo(c,w*.89+ox,h*(.35+.07*Math.sin(tm))+oy,w*.49,h*.7,'#ebd4ffb5')
 })
 layer(c,1-level,()=>{
   halo(c,w*.26,h*.46,w*.52,h*.72,'#b1daffb6')
   halo(c,w*.76,h*.63,w*.48,h*.7,'#c9bbffb8')
   halo(c,w*.51,h*.03,w*.45,h*.41,'#f9fcffdb')
 })
 const u=Math.sin(tm),v=Math.cos(tm*.85)
 // The two cubic ridges are also the source of the two arcs in the title.
 const left=[[0,h*(.687+.033*u)+oy],[w*.32+ox,h*(.96+.05*v)],[w*.58+ox,h*(1.053+.054*u)],[w,h*(.727+.042*v)+oy]]
 const right=[[w,h*(.672+.043*v)-oy],[w*.73+ox,h*(.786+.05*u)],[w*.46+ox,h*(1.12-.07*v)],[0,h*(.722+.049*u)-oy]]
 function draw(points,gradient,alpha,n,shadow){
  layer(c,alpha,()=>{
   const [f,g,j,k]=points
   c.beginPath();c.moveTo(...f);c.bezierCurveTo(...g,...j,...k)
   c.lineTo(k[0],h+10);c.lineTo(f[0],h+10);c.closePath();c.fillStyle=gradient;c.fill()
   if(shadow)layer(c,.56,()=>{c.clip();halo(c,w*.013,h*1.02,w*.46,h*.36,'#316aff')})
   c.beginPath();c.moveTo(...f);c.bezierCurveTo(...g,...j,...k)
   c.lineWidth=n;c.strokeStyle='#ffffffee';c.stroke()
  })
 }
 draw(left,ramp(c,0,h*.94,w*.87,h*.83,'#679aff','#a9aeff','#c6c1ff99','#f7deffaa'),.45+.46*level,1.6,true)
 draw(right,ramp(c,w,h,w*.14,h*.9,'#d59cffd8','#c5b1ffac','#899eff91','#aac7ff57'),.41+.56*level,1.6)
 const lower=[[0,h*(.817+.048*v)],[w*.37,h*1.11],[w*.7,h*(.98-.042*u)],[w,h*(.746+.025*v)]]
 draw(lower,ramp(c,0,h,w,h,'#376eff8a','#c1ccff50','#e0c3ff80'),.18+level*.38,1.2)
 if(p.inside>.03)layer(c,.30*p.inside,()=>halo(c,w*(.5+p.x*.47),h*(.5+p.y*.47),w*.22,w*.18,'#ffffff'))
 layer(c,.22+.23*level,()=>{c.fillStyle=noise;c.fillRect(0,0,w,h)})
 return [left,right]
}
function header(c,P,t,p){
 const {margin,headY,w,phone}=P
 const nav=seq(t,6160,6540),ret=seq(t,7400,8000)
 const lw=phone?39:Math.min(w*.042,62)
 const fs=phone?15:Math.min(28,Math.max(18,w*.0187))
 layer(c,seq(t,0,480,out),()=>{
  mark(c,margin,headY-lw*.335,lw)
  text(c,m.brand,margin+lw+fs*.49,headY+1,fs,700,m.ink)
 })
 const x=w-margin
 layer(c,1-nav,()=>{
  round(c,x-76,headY-18,76,36,18,'#ffffff9c','#65729935')
  text(c,m.skip,x-47,headY+.5,14,500,'#3b4b6c','center')
  c.save();c.translate(x-21,headY);shape(c,'M-4 -5L1 0L-4 5M3 -5V5',null,'#3b4b6c',1.8);c.restore()
 })
}
function chat(c,P,t,p,plates){
 const S=(a,b,f)=>seq(t,a,b,f)
 const {u}=P,{w,h,G,S:sc,bar,iw,ih,ix,startY,finalY,phone}=u
 const enter=S(0,480,out), rise=S(1450,1890,ease), file=S(1570,2000,out)
 const sent=S(3050,3550,ease),shine=S(4260,5360),close=S(6180,7150,ease)
 const bodyY=mix(startY,finalY,sent)+19*(1-file)
 const acc=mix(1,1.055,close),s=sc*(.962+.038*enter)
 const centerX=u.cx+2*p.x,centerY=u.cy+(1-enter)*25+p.y*2
 const gx=centerX+s*((ix+iw*.675-w/2)*acc),gy=centerY+s*(bodyY+ih/2-h/2)
 const k={x:gx,y:gy,rx:s*iw*.141*acc,ry:s*ih*.20*acc,rot:-.065}
 const move=S(595,1410,ease),second=S(2160,3035,ease),off=S(3220,3780,out)
 const stageFade=enter*(1-S(6190,6760))
 c.save();c.translate(centerX,centerY);c.scale(s,s);c.translate(-w/2,-h/2)
 layer(c,stageFade,()=>{
   softRect(c,0,0,w,h,34,ramp(c,0,0,w,h,'#fff','#fefeff','#f8faff'),'#2c489534',39,15,'#ffffffea')
   spark(c,G,25,27)
   text(c,m.assistant,G+36,39,18,650,m.ink)
   const intro=S(65,480,out),gone=S(1390,1650)
   layer(c,intro*(1-gone),()=>{
    c.translate(w*.5,h*.443+18*(1-intro)-34*gone)
    const ww=phone?129:161
    halo(c,0,-35,ww*.8,ww*.59,'#5fcfff25')
    mark(c,-ww/2,-ww*.336-33,ww,t)
    text(c,m.greeting,phone?7:9,phone?51:65,phone?28:36,700,m.ink,'center')
   })
   const L=ix+24,R=w-L,top=mix(bar-37,startY-13,rise*(1-sent))
   softRect(c,G,top,w-G*2,bar-top+37,23,'#fff','#547cc820',15,6,rise*(1-sent)>.05?'#9cb6fe':'#cbd7ed')
   const a=S(1140,1330)*(1-S(1540,1700)),b=S(1390,1450)*(1-S(1450,1600)),e=S(2780,2950)*(1-S(3170,3350)),f=S(3000,3060)*(1-S(3060,3190))
   dot(c,L,bar,23+2*a-4*b,a>.4?'#deeaff':'#f1f5fb')
   line(c,L-8,bar,L+8,bar,'#202e48',2.2);line(c,L,bar-8,L,bar+8,'#202e48',2.2)
   dot(c,R,bar,23+2*e-4*f,ramp(c,R-20,bar-20,R+17,bar+18,'#4991fc','#2750f4'))
   c.save();c.translate(R,bar);shape(c,'M0 10V-9M-7-2 0-9 7-2',null,'#fff',2.2);c.restore()
   layer(c,(1-S(1430,1610))+S(3210,3540),()=>text(c,t<2200?m.placeholder:m.empty,L+38,bar,phone?15:17,400,'#8293ae'))
   const z=t<2360?S(1450,1800,out):S(3060,3440,out)
   if(z>0&&z<1)layer(c,.73*(1-z),()=>{c.beginPath();c.arc(t<2360?L:R,bar,12+29*z,0,TAU);c.strokeStyle='#507ffb';c.lineWidth=2;c.stroke()})
   layer(c,a,()=>{round(c,L-27,bar-78,77,32,12,'#233659');text(c,'上传图片',L+11,bar-61,13,500,'white','center')})
   const rowY=bodyY+ih+30
   const show=S(1900,2220,out)*(1-S(3040,3220))
   layer(c,show,()=>{num(c,ix+17,rowY,12);text(c,m.ask,ix+40,rowY,phone?17:19,550,m.ink)})
   const bubble=S(3170,3590,out)
   layer(c,bubble,()=>{
    const right=w-G,y=64+14*(1-bubble)
    round(c,right-200,y,200,45,19,'#eaf0ff')
    num(c,right-173,y+22,11);text(c,m.ask,right-150,y+22.5,18,550,'#1d3e89')
   })
   const answer=S(3460,3720,out), thinking=S(3720,3980),done=S(5070,5450,out)
   const yy=finalY+ih+(bar-37-finalY-ih)*.52
   layer(c,answer,()=>{
    mark(c,G+2,yy-12,35)
    layer(c,1-thinking,()=>{for(let j=0;j<3;j++)dot(c,G+58+j*11,yy+3*Math.sin(t*.015-j*1.34),3.1,'#4266d6')})
    layer(c,thinking*(1-S(4820,5080)),()=>text(c,m.thinking,G+51,yy+6*(1-thinking),phone?16:18,500,m.ink))
    layer(c,done,()=>{dot(c,G+61,yy,10,'#255dfe');c.save();c.translate(G+61,yy);shape(c,'M-4 0L-1 3L5-3',null,'#fff',2);c.restore();text(c,m.ready,G+80,yy+1+8*(1-done),phone?16:18,500,m.ink)})
   })
 })
 layer(c,file*(1-S(6280,7080)),()=>{
  c.translate(w/2,bodyY+ih/2);c.scale(acc,acc);c.translate(-iw/2,-ih/2)
  round(c,0,0,iw,ih,15);c.clip()
  c.drawImage(plates[shine===1?1:0],0,0,iw,ih)
  if(shine>0&&shine<1){
   const edge=iw*(.505+.34*shine)
   c.save();c.beginPath();c.rect(0,0,edge,ih);c.clip();c.drawImage(plates[1],0,0,iw,ih);c.restore()
   layer(c,Math.min(1,shine*7,(1-shine)*7),()=>{
    const gl=ramp(c,edge-34,0,edge+32,0,'#fffaec00','#fffde8ae','#fffaec00')
    c.fillStyle=gl;c.fillRect(edge-34,0,66,ih)
   })
  }
 })
 layer(c,S(550,750)*(1-S(3240,3620)),()=>{
   const x=mix(.82*w,ix+24,move)+(w-2*(ix+24))*second+off*70
   const y=bar+76*(1-move)-64*Math.sin(move*Math.PI)+18*Math.sin(second*Math.PI)+off*55
   const click=1-.16*(S(1380,1450)*(1-S(1450,1620))+S(2970,3060)*(1-S(3060,3230)))
   c.translate(x-2,y-2);c.rotate(-.08*move+.05*second);c.scale(click,click);c.shadowColor='#2639564a';c.shadowBlur=7;c.shadowOffsetY=2
   shape(c,'M2.4 2.6C2.3 1.5 3.45.95 4.2 1.6L31.7 22.3Q33.2 23.8 31.3 24L19.6 24.7L13.7 36.3Q12.7 38 11.6 36.35Z','#111b33','white',2.15)
 })
 c.restore()
 const ann=S(1870,2290,out),breathe=1+.025*Math.sin(Math.PI*S(3490,4270))
 k.rx*=breathe;k.ry*=breathe
 layer(c,ann*(1-.97*S(5050,5570))*(1-S(6170,6620)),()=>{
   ringAt(c,k,ann,'#ffffffcf',4.5,[6,6])
   ringAt(c,k,ann,'#1e59fa',2.55,[6,6])
   layer(c,S(2070,2300)*(1-S(5080,5530)),()=>badge(c,k,Math.max(9,sc*14)))
 })
 return k
}
function motes(c,P,t,p,particles,quiet){
 const {w,h,u}=P
 if(quiet)return
 const burst=seq(t,6180,6510)*(1-seq(t,6850,7940))
 if(burst>0){
  for(const [x,y,v,s,b] of particles){
   const f=seq(t,6140+v*420,7410+v*630,smooth)
   const sx=u.cx+(x-.5)*u.iw*u.S,sy=u.cy+u.S*(u.finalY+u.ih*y-u.h/2)
   const a=mix(sx,w*(x*1.38-.2),f)+Math.sin(f*4+x*6)*s*93*f
   const d=mix(sy,h*(.78+.26*b),f)+Math.sin(v*TAU)*(s+.5)*Math.sin(f*Math.PI)*h*.16
   c.fillStyle=f<.38?'#c8803f':(v>.5?'#5270fe':'#a3acff');c.globalAlpha=burst*(1-.55*f)*(.22+.55*b)
   dot(c,a,d,Math.max(.4,2.4*s)*(1-.45*f),c.fillStyle)
  }
  c.globalAlpha=1
 }
 if(t>6500){
  for(let i=0;i<78;i++){
    const [a,b,v,s,z]=particles[i]
    let x=w*a+18*Math.sin(t*.0005+v*12),y=h*(.68+.35*b)+14*Math.cos(t*.00036+s*5)
    let k=Math.max(0,1-Math.hypot(x-w*(.5+p.x*.5),y-h*(.5+p.y*.5))/(w*.21))*p.inside
    c.globalAlpha=seq(t,6500,8200)*(.15+.40*z+.27*k)
    dot(c,x+(w*(.5+p.x*.5)-x)*k*.16,y+(h*(.5+p.y*.5)-y)*k*.16,.5+s*1.28+k*.9,i%4?'#fff':'#829df7')
  }
  c.globalAlpha=1
 }
}
function arcPoint(k,a){
 const u=k.rx*Math.cos(a),v=k.ry*Math.sin(a),s=Math.sin(k.rot),co=Math.cos(k.rot)
 return [k.x+u*co-v*s,k.y+u*s+v*co]
}
function bez(pts,t,i){
 const r=1-t;return r*r*r*pts[0][i]+3*r*r*t*pts[1][i]+3*r*t*t*pts[2][i]+t*t*t*pts[3][i]
}
function titleRing(c,P,t,p,folds,from){
 const S=(a,b,f)=>seq(t,a,b,f)
 const r=P.tag,enter=S(7000,8140,ease),f=S(6320,7570,ease)
 const zoom=1+.64*(1-enter)-p.mark*.03
 const k={x:r.x,y:r.y,rx:r.rx*zoom,ry:r.ry*zoom,rot:-.126}
 // Reuse the footprint of the annotation when the two lower ribbons lift up.
 if(from&&t>=6210&&t<7800){
  const first={x:mix(from.x,r.x,f),y:mix(from.y,r.y,f),rx:mix(from.rx,r.rx*1.48,f),ry:mix(from.ry,r.ry*1.48,f),rot:mix(from.rot,-.126,f)}
  layer(c,.30*S(6210,6590)*(1-S(6930,7670)),()=>ringAt(c,first,1,'#366bfb',1.8,[7,7]))
 }
 if(t<6460)return
 const width=Math.max(2.15,P.title*.031)
 if(t<8160){
  for(let j=0;j<2;j++){
   let f=S(6500+j*90,7900+j*90),pathAlpha=S(6460,6970)*(.43+.57*f)
   layer(c,pathAlpha,()=>{
    const len=124
    c.beginPath()
    for(let i=0;i<=len;i++){
     const a=i/len,v=S(6520+j*55+(1-a)*410,7410+j*55+(1-a)*410,ease)
     const [x,y]=arcPoint(k,Math.PI*(1-j+a))
     const X=mix(bez(folds[j],a,0),x,v),Y=mix(bez(folds[j],a,1),y,v)
     if(!i)c.moveTo(X,Y);else c.lineTo(X,Y)
    }
    const g=ramp(c,0,0,P.w,0,'#83bcff',m.ring,'#A37EFF')
    c.strokeStyle=f>.81?m.ring:g;c.lineWidth=mix(1.7,width,f);c.lineCap='round';c.lineJoin='round';c.stroke()
   })
  }
 }else ringAt(c,k,1,m.ring,width)
 const rise=S(7910,8240,out)
 layer(c,rise,()=>badge(c,k,Math.max(P.phone?10:12,P.title*.165)*(.68+.32*rise+.16*Math.sin(Math.PI*rise)+p.mark*.07)))
}
function welcome(c,P,t,p){
 const {title,sub,cx,ty,by,lines,lead,xstep,hits,prefY,phone}=P
 const S=(a,b,f)=>seq(t,a,b,f)
 const top=S(7070,7780,out)
 layer(c,top,()=>{
  c.translate(cx,ty+(1-top)*title*.27)
  const words=Array.from(m.title.join(''))
  words.forEach((v,i)=>{
    const x=(i-(words.length-1)/2)*xstep+(i===0?-.155*title:i>=3?.155*title:0)
    const col=i===1||i===2?m.ring:m.titleInk
    font(c,title,800);c.textAlign='center';c.lineJoin='round'
    c.strokeStyle=col;c.lineWidth=title*.022
    c.strokeText(v,x,0);c.fillStyle=col;c.fillText(v,x,0)
  })
 })
 lines.forEach((s,i)=>{
  const progress=S(7480+53*i,8140+53*i,out)
  layer(c,progress,()=>text(c,s,cx,by+lead*i+17*(1-progress),sub,450,'#46526b','center'))
 })
 const a=S(7640,8360,out),b=S(7880,8540,out),q=hits.start
 layer(c,a,()=>{
   const center=q.y+q.h/2+14*(1-a)
   c.translate(cx,center)
   const zoom=.96+.04*a+.026*p.start-.035*p.pressed;c.scale(zoom,zoom)
   softRect(c,-q.w/2,-q.h/2,q.w,q.h,q.h/2,p.start>.5?'#16245b':'#0c1536','#19266236',15,7)
   text(c,m.open,-q.w*.089,1,q.h*.345,620,'#fff','center')
   c.translate(q.w*.241+5*p.start,0);c.scale(q.h/70,q.h/70)
   shape(c,'M-12 0H11 M1 -10 11 0 1 10',null,'#fff',2.55)
 })
 const f=phone?14:Math.min(18,Math.max(14,sub*.81))
 layer(c,b,()=>{
   c.translate(cx,prefY+9*(1-b))
   font(c,f,400);const w=c.measureText(m.next).width,s=f*1.04,x=-(w+s+10)/2
   round(c,x,-s/2,s,s,4,p.checked?m.blue:'#ffffff82',p.checked?m.blue:'#78829B',1.45)
   if(p.checked){c.save();c.translate(x+s/2,0);c.scale(s/20,s/20);shape(c,'M-5 0L-1 4L5-4',null,'#fff',2.2);c.restore()}
   text(c,m.next,x+s+10,.3,f,450,'#5e6880')
 })
}
export const neutral=()=>({x:0,y:0,mark:0,start:0,replay:0,pressed:0,inside:0,checked:false})
export function painter(canvas,make,image){
 const c=canvas.getContext('2d',{alpha:false}),tiles=makeNoise(make)
 let P,base,dpr,noise,plates=image?prepareStone(make,image):null
 const random=rng(),particles=Array.from({length:1180},()=>Array.from({length:5},()=>random()))
 function resize(w,h,density=1){
  dpr=density
  canvas.width=Math.max(1,Math.round(w*dpr));canvas.height=Math.max(1,Math.round(h*dpr))
  P=layout(c,w,h);base=under(c,P,make);noise=c.createPattern(tiles,'repeat')
  return P.hits
 }
 function paint(t,p=neutral(),quiet=false){
  if(!P)return
  c.save();c.setTransform(dpr,0,0,dpr,0,0);c.lineJoin='round'
  if(!plates)t=Math.max(t,LENGTH)
  const folds=drawField(c,P,t,p,base,noise,quiet)
  const from=t<7850&&plates?chat(c,P,t,p,plates):null
  motes(c,P,t,p,particles,quiet)
  if(t>6450)welcome(c,P,t,p)
  titleRing(c,P,t,p,folds,from)
  header(c,P,t,p)
  c.restore()
 }
 return {resize,paint,release(){plates=null;base=null;noise=null;P=null}}
}
