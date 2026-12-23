// Dynamic illustration primitives, also used by the video renderer.
export const clamp=n=>Math.min(1,Math.max(0,n)), mix=(a,b,f)=>a+(b-a)*f
export const smooth=x=>x*x*(3-2*x),ease=x=>x<.5?4*x*x*x:1-Math.pow(2-2*x,3)/2,out=x=>1-Math.pow(1-x,3)
export const seq=(t,a,b,curve=smooth)=>curve(clamp((t-a)/(b-a)))
export const TAU=Math.PI*2
export function rng(seed=7331){return ()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296}}
export function layer(c,a,fn){
 if(a<=0)return;c.save();c.globalAlpha*=Math.min(1,a);fn();c.restore()
}
export function line(c,x,y,u,v,col,size=1){
 c.beginPath();c.moveTo(x,y);c.lineTo(u,v);c.lineCap='round';c.lineWidth=size;c.strokeStyle=col;c.stroke()
}
export function dot(c,x,y,r,col){
 c.fillStyle=col;c.beginPath();c.arc(x,y,r,0,TAU);c.fill()
}
export function round(c,x,y,w,h,r,fill,border,bw=1){
 r=Math.max(0,Math.min(w/2,h/2,r));c.beginPath()
 if(c.roundRect)c.roundRect(x,y,w,h,r)
 else{c.moveTo(x+r,y);c.arcTo(x+w,y,x+w,y+h,r);c.arcTo(x+w,y+h,x,y+h,r);c.arcTo(x,y+h,x,y,r);c.arcTo(x,y,x+w,y,r);c.closePath()}
 if(fill){c.fillStyle=fill;c.fill()}
 if(border){c.strokeStyle=border;c.lineWidth=bw;c.stroke()}
}
export function ramp(c,x,y,u,v,...colors){const g=c.createLinearGradient(x,y,u,v);colors.forEach((s,i)=>g.addColorStop(i/(colors.length-1),s));return g}
export function halo(c,x,y,w,h,col,mid=0){
 if(col.length===4)col='#'+col.slice(1).split('').map(v=>v+v).join('')
 c.save();c.translate(x,y);c.scale(w,h);const g=c.createRadialGradient(0,0,0,0,0,1);g.addColorStop(0,col);if(mid)g.addColorStop(mid,col);g.addColorStop(1,col.slice(0,7)+'00');c.fillStyle=g;c.fillRect(-1,-1,2,2);c.restore()
}
const FONT='Inter, -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", "Noto Sans CJK JP", Arial, sans-serif'
export function font(c,size,weight=400){c.font=weight+' '+size+'px '+FONT;c.textBaseline='middle'}
export function text(c,s,x,y,sz,w,col,align='left'){
 font(c,sz,w);c.fillStyle=col;c.textAlign=align;c.fillText(s,x,y)
}
const paths=new Map()
export function shape(c,d,col,stroke,width=1){
 if(!paths.has(d))paths.set(d,new Path2D(d));const p=paths.get(d)
 if(col){c.fillStyle=col;c.fill(p)}
 if(stroke){c.lineCap='round';c.lineJoin='round';c.strokeStyle=stroke;c.lineWidth=width;c.stroke(p)}
}
// Same geometry as MIC-Focus.svg. The upper fold remains pinned while its tip reaches toward the i.
export function mark(c,x,y,width,t=2000){
 const f=(a,b,fn)=>seq(t,a,b,fn)
 c.save();c.translate(x,y);c.scale(width/860,width/860)
 const hit=f(230,712,ease), light=f(625,862,out), settle=f(712,965),pulse=f(555,754)*(1-f(754,1240))
 shape(c,'M20 48Q20 26 44 26L114 96V539Q114 554 99 554H35Q20 554 20 539Z',ramp(c,20,31,105,556,'#08184F','#143575'))
 c.save();c.translate(36,38);c.scale(.79+.26*hit-.05*settle,.79+.23*hit-.02*settle);c.translate(-36,-38)
 shape(c,'M20 48Q20 24 44 24H92Q111 24 123 40L275 242.67 288 194Q291 183 293 195L324 376Q326 388 315 383L146 305Q135 300 147 300L201 298.33 26 65Q20 57 20 48Z',ramp(c,48,28,323,376,'#1842bf','#225efe','#246dfc'));c.restore()
 layer(c,light,()=>halo(c,391,197,95+94*pulse,95+94*pulse,'#00e7f692'))
 layer(c,.54+light*.46,()=>{round(c,350,270,82,284,14,ramp(c,370,275,423,555,'#04D8EB','#00ABDD'));dot(c,391,197,47+8*pulse,ramp(c,377,142,414,247,'#03E6EE','#00BDDC'))})
 const rays=[[391,112,391,75],[333,136,310,109],[449,136,472,109]]
 rays.forEach(([a,b,d,e],i)=>{const q=f(690+i*45,908+i*45,out);if(q>0)layer(c,q,()=>line(c,a,b,mix(a,d,q),mix(b,e,q),'#06cddf',17))})
 shape(c,'M837 126Q842 132 836 139L783 188Q776 195 769 186C742 151 712 131 669 131C599 131 551 195 551 282C551 372 600 432 669 432C710 432 744 412 769 379Q776 369 783 376L835 423Q842 429 837 436C796 490 741 521 668 521C546 521 458 422 458 282C458 144 546 42 668 42C742 42 797 70 837 126Z',ramp(c,715,28,585,535,'#316aff','#1844d5','#2259ed'))
 c.restore()
}
export function spark(c,x,y,s){
 c.save();c.translate(x,y);c.scale(s/34,s/34)
 shape(c,'M14.6 3.9Q15.6 1.2 16.6 4C18.6 12 20.2 14.6 28.9 16.7Q32.5 18 29 19C21.2 21.1 18.5 23 16.6 31Q15.6 34.8 14.5 31C12.3 23 10.1 21.1 2.2 19Q-1.6 18 2.2 16.8C10.8 14.5 12.6 12 14.6 3.9Z M27 1Q27.35 0 27.8 1Q28.9 5.3 33 6.3Q34 6.8 33 7.3Q29.1 8.3 27.8 12.3Q27.4 13.2 27 12.3Q26 8.3 21.7 7.2Q20.8 6.8 21.7 6.3Q26 5 27 1Z',ramp(c,0,0,32,31,'#19c9ff','#256aff','#9562ff'));c.restore()
}
// Original brush skeletons for the inscription. Each group is one movable character.
const hand=[
 'M11 24Q30 21 43 12 M32 22Q29 57 31 84L20 78 M6 44Q46 38 90 32 M8 67Q25 64 48 52 M54 5C53 40 63 77 84 89Q88 91 91 73 M81 44Q70 68 42 81 M71 11L82 21',
 'M6 36L37 29 M25 8L24 86L14 79 M7 64L38 47 M46 21L87 16 83 51 46 55 M66 21L64 53 M45 21Q42 55 44 74Q45 89 83 82Q92 82 92 65',
 'M5 25L47 20 M28 5L27 56 M25 24Q18 40 4 51 M29 30L45 40 M55 12L55 55 M56 13L86 9 85 52 M56 28L85 24 M57 41L85 37 M55 55L85 51 M13 67L6 81 M29 64Q23 88 47 88Q70 89 69 75 M44 62L55 72 M78 63L91 75',
 'M14 9L25 20 M4 38L21 35 19 78 35 62 M40 9L52 22 M79 6L68 26 M38 34L40 58 M38 33L83 28 81 53 40 57 M53 57Q51 81 29 90 M67 55L65 77Q65 87 85 85Q93 84 92 70',
 'M28 5L20 27 M8 29L10 83 M9 29L40 24 39 76 10 80 M10 53L39 49 M62 6Q58 27 45 42 M57 28L90 24Q89 76 79 87L65 81 M58 45L70 60',
 'M8 16L91 10 M28 32L29 69 M28 32L73 27 72 65 29 69 M51 31L50 67 M30 49L72 46 M11 37L10 87 89 82 90 32',
 'M7 29L90 20 M47 6Q33 41 6 59 M26 46L25 87 M39 56L84 50 M62 34L60 82 M33 86L91 80',
 'M14 9L25 21 M5 43L23 38 19 69 M36 26L91 19 M56 6L67 18 M76 26Q71 56 32 72 M42 36Q68 51 84 69 M6 83Q16 66 29 76Q50 89 94 82',
 'M19 13L20 56 M19 13L80 8 79 51 20 55 M20 34L77 30 M50 13L49 84 M14 71L86 65 M5 89L94 83'
]
function ink(c,start,end){
 const rand=rng(365+start);c.save();c.scale(2,2)
 // Design coordinates 900 x 300.
 const places=[207,259,311,363,415,497,549,601,653]
 for(let j=start;j<end;j++){
  c.save();c.translate(places[j]+26,150+(rand()-.5)*5);c.rotate((rand()-.47)*.073)
  c.transform(.51,0,-.027,.54,-23,-25)
  let d=hand[j];shape(c,d,null,'#481c0de8',7.4)
  for(let k=0;k<8;k++){c.save();c.translate((rand()-.5)*7.4,(rand()-.5)*6.8);shape(c,d,null,'#69331457',1.8);c.restore()}
  c.restore()
 }
 if(start===0){shape(c,'M478 163Q481 166 474 173',null,'#51250d',4.4)}
 if(end===9){c.beginPath();c.arc(712,168,4.2,0,TAU);c.lineWidth=2.2;c.strokeStyle='#51250d';c.stroke()}
 c.restore()
}
// Draw one painting in two focus states; no differences to the wall or the animals.
export function prepareStone(make,image){
 const base=make(1800,600),u=base.getContext('2d')
 u.drawImage(image,0,0,1800,600)
 const paper=make(1800,600),p=paper.getContext('2d')
 ink(p,0,5)
 u.save();u.globalCompositeOperation='multiply';u.drawImage(paper,0,0);u.restore()
 p.clearRect(0,0,1800,600);ink(p,5,9)
 const result=[]
 for(const soft of [true,false]){
  const cv=make(1800,600),ctx=cv.getContext('2d')
  ctx.drawImage(base,0,0);ctx.save();ctx.globalCompositeOperation='multiply'
  if(soft&&typeof ctx.filter==='string')ctx.filter='blur(8.7px)'
  if(soft&&!('filter' in ctx)){
   const tiny=make(90,30);tiny.getContext('2d').drawImage(paper,0,0,90,30);ctx.drawImage(tiny,0,0,1800,600)
  }else ctx.drawImage(paper,0,0)
  ctx.restore();result.push(cv)
 }
 return result
}
