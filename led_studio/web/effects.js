'use strict'
Object.assign(shapes,{play:'M6 4l13 8-13 8z',pause:'M6 4h4v16H6zM14 4h4v16h-4z',wave:'M2 12c3-14 7-14 10 0s7 14 10 0',chip:'M5 5h14v14H5zM9 9h6v6H9zM9 2v3m6-3v3M9 19v3m6-3v3M2 9h3m-3 6h3m14-6h3m-3 6h3'})
const looks=[
['Rainbow','ff244b ffaa24 efff30 10ed96 009eff 932bff ff244b',9,'Rainbow'],
['Northern lights','09162d 16488e 16efbf a9ffc9 7460ff 101538',38,'Aurora'],
['Tidal wave','091839 1138db 00c9ff 90ffec 0c65de',101,'Pacifica'],
['Plasma','360552 9232ff ff3490 ffaa56 39045e',97,'Plasma'],
['Ripple','101835 4533ae a757ff 69ecfb',79,'Ripple'],
['Color cycle','ff3265 ffcb1b 26f374 00e3fe 433bff d828f8 ff3265',8,'Colorloop'],
['Embers','170618 8e1642 ff4720 ffb426 fff197',67,'Colorwaves'],
['Breathe','d83bff 330649',2,'Breathe'],
['Silk','1d0847 ff44aa ff894a f4a0fd 511adb',67,'Colorwaves'],
['Spectrum','7325ff 28baff 5cffe5 ff795b fc308e 7325ff',63,'Pride 2015']
]
const optionsFor=i=>({id:i,speed:1,scale:1,reverse:false,opacity:48,paused:false,phase:0})
const effectStops=i=>looks[i][1].split(' ').map((v,j,a)=>({x:j/(a.length-1),c:'#'+v}))
const reduceMotion=matchMedia('(prefers-reduced-motion: reduce)').matches
let shelf='motion',clock=0,lastPaint=0,prior=0,thumbClock=0
let lut,colorsKey='',runner=0
const TAU=2*Math.PI,sin=Math.sin,cos=Math.cos
const layer=document.createElement('canvas'),lc=layer.getContext('2d',{alpha:false})
layer.width=144;layer.height=84
const buffer=lc.createImageData(layer.width,layer.height)
function currentTitle(){if(state.native?.id)return state.native.name;return state.motion?looks[state.motion.id][0]:presets[state.pal]?.[0]||'Custom'}
function table(stops){
let list=stops.map(p=>({x:p.x,c:rgb(p.c)})),out=[]
for(let i=0;i<512;i++){
let t=i/511,b=list.findIndex(q=>q.x>=t),r=list[b<0?list.length-1:b],l=b>0?list[b-1]:r
let ratio=l===r?0:(t-l.x)/(r.x-l.x),v=l.c.map((a,j)=>Math.round(a+(r.c[j]-a)*ratio))
v.push(hex(v));out.push(v)}
return out}
const builtins=looks.map((_,i)=>table(effectStops(i)))
function currentTable(){
let key=JSON.stringify(state.colors)
if(key!==colorsKey){colorsKey=key;lut=table(state.colors)}
return lut}
function shifted(x){return x-Math.floor(x)}
function coord(x,y,kind){
switch(kind){case 'y':return y;case 'radial':return Math.hypot(x-.5,y-.5)*Math.SQRT2;case 'diagonal':return (x+y)*.5;default:return x}}
function positionAt(id,x,y,t,scale,kind){
let u=coord(x,y,kind)*scale,a=t*TAU
switch(id){
case 0:return shifted(u-t)
case 1:return .48+.27*sin(7*u+a+1.8*sin(5*y-2*a))+.18*cos(8*y+4*u-a)+.07*sin(19*u-a*3)
case 2:return .5+.27*sin(10*u-2*a+1.7*sin(7*y+a))+.16*cos(14*y-3*a+u*3)+.07*sin(28*u-5*a)
case 3:return .5+(sin(u*9+a)+sin(y*8*scale-a)+sin(5*(x+y)*scale+2*a)+cos(Math.hypot(x-.5,y-.5)*13*scale-a))/8
case 4:return .5+.5*cos(17*scale*Math.hypot(x-.5,y-.5)-2*a)
case 5:return shifted(t)
case 6:return clamp(.82-y*.78+.18*sin(9*u+a)+.09*sin(25*u+3*a+y*6)+.11*sin(18*y+4*a+11*u),0,1)
case 7:return .5-.5*cos(a)
case 8:return .5+.34*sin(6*u-a+sin(4*y+a))+.16*sin(12*u+2*y-2*a)
case 9:return shifted(u-t+.12*sin(9*u+2*a+3*y))
default:return 0}}
function colorAt(m,x,y){return lut[clamp(Math.round(positionAt(m.id,x,y,m.phase,m.scale,state.field)*511),0,511)][3]}
function wireColor(l,u,i){
if(l.lengthMode)return colorAt(state.motion,l.flip?1-u:u,.5)
if(state.byOrder)return colorAt(state.motion,(i+u)/state.lights.length,.5)
return null}
function fixtureColor(l,i){
currentTable()
let mapped=wireColor(l,.5,i)
if(mapped)return mapped
if(l.path.length===1)return colorAt(state.motion,...l.path[0])
let w=board.clientWidth||640,h=board.clientHeight||320,pts=l.path.map(p=>[p[0]*w,p[1]*h]),sum=[0,0,0]
for(let j=0;j<12;j++){
let [x,y]=linePoint(pts,(j+.5)/12),v=rgb(colorAt(state.motion,x/w,y/h))
for(let k=0;k<3;k++)sum[k]+=v[k]/12}
return hex(sum)}
function fillMotion(image,lookup,m,t,kind){
let {width:w,height:h,data:b}=image,k=0
for(let y=0;y<h;y++)for(let x=0;x<w;x++){
let a=positionAt(m.id,(x+.5)/w,(y+.5)/h,t,m.scale,kind)
let c=lookup[clamp(Math.round(511*a),0,511)]
b[k++]=c[0];b[k++]=c[1];b[k++]=c[2];b[k++]=255}}
function paintField(c,w,h){
let m=state.motion;currentTable()
if(m.opacity<=0)return
fillMotion(buffer,lut,m,m.phase,state.field);lc.putImageData(buffer,0,0)
c.save();c.globalAlpha=m.opacity/100*(photo ? .7 : 1);c.imageSmoothingEnabled=true;c.drawImage(layer,0,0,w,h);c.restore()}
function sceneThumbnail(el,s){
if(!s.motion)return landscape(el,s.colors.map(c=>c.c),s.pal)
el.width=120;el.height=60
let c=el.getContext('2d'),img=c.createImageData(120,60)
fillMotion(img,table(s.colors),s.motion,s.motion.phase,s.field);c.putImageData(img,0,0)}
// While the open design plays, the preview shows what the lights show.
let beat=null
function playedPhase(now){
const m=state.motion
if(!beat||beat.id!==designId()||beat.period!==Math.round(8500/m.speed))return null
return (m.reverse?-1:1)*(now-beat.start)/beat.period}
function tick(now){
runner=0
if(page!=='Studio'||document.hidden){prior=0;return}
let m=state.motion
if(!prior)prior=now
if(m&&!m.paused&&now-lastPaint>=32){
const played=playedPhase(now)
m.phase=shifted(played??m.phase+Math.min(120,now-prior)/8500*m.speed*(m.reverse?-1:1))
lastPaint=prior=now
draw()
if(now-clock>110){
clock=now
$('members').querySelectorAll('.orb').forEach((el,i)=>{let l=state.lights[i];if(l?.on)el.style.setProperty('--c',output(i).c)})
}}
if(!reduceMotion&&!m?.paused&&now-thumbClock>100&&shelf==='motion'){
thumbClock=now;repaintTiles(now/10500)
}
if((m&&!m.paused)||(!reduceMotion&&!m?.paused&&shelf==='motion'))runner=requestAnimationFrame(tick)}
function animate(){prior=0;if(!runner)runner=requestAnimationFrame(tick)}
document.addEventListener('visibilitychange',()=>{if(!document.hidden)animate()})
function repaintTiles(t){
document.querySelectorAll('#tiles canvas[data-look],dialog[open] canvas[data-look]').forEach(el=>{
let id=+el.dataset.look,c=el.getContext('2d'),im=el.buf||(el.buf=c.createImageData(el.width,el.height))
fillMotion(im,builtins[id],optionsFor(id),t,'x');c.putImageData(im,0,0)})}
function motionTile(i){
return '<button class="tile motionTile '+(state.motion?.id===i?'chosen':'')+'" onclick="activate('+i+')"><canvas data-look="'+i+'" width="76" height="50"></canvas>'+icon(state.motion?.id===i?'check':'play')+looks[i][0]+'</button>'}
function activate(i,keep=false,source=null){
closeModal();shelf=source?'wled':'motion'
change(()=>{state.motion=optionsFor(i);state.native=source
if(!keep){state.colors=effectStops(i);state.pal=-1}
if(source){state.motion.speed=source.speed;state.motion.reverse=source.rev;if(source.colors?.length>1)state.colors=source.colors}
})}
function panel(which){shelf=which;motionUI()}
function motionUI(){
$('modes').innerHTML=['motion','still','wled'].map((s,i)=>'<button class="'+(s===shelf?'active':'')+'" aria-pressed="'+(s===shelf)+'" onclick="panel(this.dataset.key)" data-key="'+s+'">'+icon(['wave','palette','chip'][i])+['Motion','Still','WLED'][i]+'</button>').join('')
$('ledShelf').hidden=shelf!=='wled';$('tiles').hidden=shelf==='wled';$('all').parentNode.hidden=shelf==='wled'
if(shelf==='still'){tiles('tiles',5);$('all').onclick=allPalettes}
else if(shelf==='motion'){
let indexes=[0,1,2,3,4]
if(state.motion?.id>=5)indexes[4]=state.motion.id
$('tiles').innerHTML=indexes.map(motionTile).join('');repaintTiles(.08);$('all').onclick=effectGallery
}else wledShelf()
$('customMotion').textContent=state.motion?'Make still':'Animate my palette'
$('customMotion').onclick=()=>{if(state.motion){shelf='still';change(()=>{state.motion=null;state.native=null})}else activate(0,true)}
transport();animate()}
function effectGallery(){modal('Motion palettes','<div class="motionGallery">'+looks.map((_,i)=>motionTile(i)).join('')+'</div>');repaintTiles(.15)}
function transport(){
let m=state.motion,el=$('transport')
el.hidden=!m||(!state.lights.length&&!state.photo)
if(!m){el.replaceChildren();return}
let action=m.paused?'Play preview':'Pause preview'
el.innerHTML='<button class="runner" aria-label="'+action+'" title="'+action+'" onclick="pauseField()">'+icon(m.paused?'play':'pause')+'</button><b>'+esc(currentTitle())+'</b><div class="pace">Speed '+range('speed',Math.round(m.speed*100),10,300)+'<output id="mult">'+m.speed.toFixed(1)+'×</output></div><div class="more">'+btn('reverse','Reverse motion','reverseMotion()')+btn(m.opacity?'eye':'hide','Toggle effect background','toggleField()')+btn('Studio','Animation settings','animationDialog()')+'</div>'
el.querySelector('.more button').classList.toggle('lit',m.reverse)
$('speed').step='10'
bind('speed',v=>{m.speed=v/100;$('mult').textContent=m.speed.toFixed(1)+'×'})}
function pauseField(){state.motion.paused=!state.motion.paused;transport();storeLayout();animate()}
function reverseMotion(){change(()=>state.motion.reverse=!state.motion.reverse)}
function toggleField(){change(()=>{let m=state.motion;if(m.opacity){m.lastOpacity=m.opacity;m.opacity=0}else m.opacity=m.lastOpacity||48})}
function animationDialog(){
let m=state.motion
modal('Animation settings','<p>All lights share the moving colors. Individual color overrides stay fixed.</p><label for="intensity" class="field">Background visibility</label><div class="brightness">'+range('intensity',m.opacity)+'<output id="intOut">'+m.opacity+'%</output></div><small>Changes only the preview. Light brightness stays the same.</small><label for="density" class="field">Pattern repetitions</label><div class="brightness">'+range('density',m.scale*100,25,300)+'<output id="densityOut">'+m.scale.toFixed(2)+'×</output></div><small>'+([5,7].includes(m.id)?'This effect changes all lights together.':'Higher values fit more of the pattern across the layout.')+'</small><div class="actions"><button class="secondary" onclick="arrange()">Gradient direction</button><button class="primary" onclick="closeModal()">Done</button></div>')
$('density').step='5';$('density').disabled=[5,7].includes(m.id)
bind('density',v=>{m.scale=v/100;$('densityOut').textContent=m.scale.toFixed(2)+'×'})
bind('intensity',v=>{m.opacity=v;$('intOut').textContent=v+'%'})}
