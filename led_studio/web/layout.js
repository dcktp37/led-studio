'use strict'
Object.assign(shapes,{
photo:'M3 4h18v16H3zM3 16l5-5 5 5 3-3 5 5M15 8a1 1 0 1 0 2 0 1 1 0 1 0-2 0',
minus:'M5 12h14',grip:'M8 5h.3M8 12h.3M8 19h.3M15 5h.3M15 12h.3M15 19h.3',
edit:'M4 16 16 4l4 4L8 20l-5 1zM13 7l4 4',trash:'M4 6h16M6 6l1 15h10l1-15M10 3h4M10 10v7m4-7v7'
})
const board=$('board'),stage=$('stage'),canvas=$('plan'),ctx=canvas.getContext('2d')
let selected=null,zoom=1,photo=null,photoId=null,targets=[],gesture=null,frame=0,saveTimer,activeBend=null
// The design being edited is always `state`. The other mode's design waits in `drafts`.
let editorMode='room',drafts={}
const clamp=(n,a,b)=>Math.max(a,Math.min(n,b)),dist=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1])
const here=()=>state.lights.findIndex(l=>l.id===selected)
const midX=l=>l.path?l.path.reduce((s,p)=>s+p[0],0)/l.path.length:.5
const starter={0:[[.123,.5]],1:[[.5,.425]],13:[[.246,.82],[.754,.82]],3:[[.852,.713]],4:[[.868,.254]]}
const types=[['Strip','strip','Pixel strip','rgb'],['Bulb','Lights','RGB bulb','rgb'],['White','pendant','Tunable white','white']]
try{
let extras=JSON.parse(workspaceStore.getItem('ledExtras')||'[]')
for(let n of extras)if(types[n])addModel(n)
let draft=JSON.parse(workspaceStore.getItem('ledDraft2'))
if(draft&&draft.lights.every(l=>data[l.id])){state=tidy(draft);selected=null}
}catch{}
// Versions before 0.4 stored playback rules in every design.
function tidy(design){
delete design.sceneKey;delete design.rejoin
for(const l of design.lights)delete l.rejoin
return design}
function addLight(l){if(editorMode==='effect')state.lights=[l];else state.lights.push(l)}
function addModel(n){
let [name,icon,model,mode]=types[n],id=data.length
data.push({id,name:name+' '+(data.filter(d=>d.template===n).length+1),icon,model,mode,example:true,links:'Virtual',template:n})
return id}
function saveDraft(){
clearTimeout(saveTimer)
saveTimer=setTimeout(storeLayout,130)}
function storeLayout(){
try{workspaceStore.setItem('ledExtras',JSON.stringify(data.slice(legacyCount).map(d=>d.template)))
const effect=editorMode==='effect'?state:drafts.effect
if(editorMode==='room')workspaceStore.setItem('ledDraft2',snapshot())
if(effect)workspaceStore.setItem('effectDraftV1',JSON.stringify({open:editorMode==='effect',state:effect}))}
catch{toast('Browser storage full. This draft is temporary.')}}
window.addEventListener('pagehide',storeLayout)
function label(l){return data[l.id].name}
function initLight(l,i){
let n=state.lights.length,x=n===1?.5:.17+.66*(i%3)/2,y=n<=3?.47:.2+.6*Math.floor(i/3)/Math.max(1,Math.ceil(n/3)-1)
let initial=state.group==='Living room'&&starter[l.id]
if(!l.path)l.path=structuredClone(initial||[[x,y]])
syncLight(l,!!initial)
}
function prepareLayout(){
state.lights.forEach(initLight)
if(here()<0)selected=null
if(photoId!==(state.photo?.id||null))loadPhoto(state.photo?.id||null)
}
function setOrder(v){closeModal();change(()=>state.byOrder=v)}
function blank(){modal('Start with a blank canvas?','<p>Clear the current lights and background. Everything under Saved stays available. You can undo this change.</p><div class="actions"><button class="secondary" onclick="closeModal()">Cancel</button><button class="primary" onclick="clearCanvas()">Start blank</button></div>')}
function clearCanvas(){closeModal();change(()=>{state.savedId=newId();state.group='My layout';state.lights=[];state.photo=null;selected=null;zoom=1;state.byOrder=false})}
function layoutTools(){
$('background').innerHTML=icon('photo')+(state.photo?'Photo':'Add photo')
$('viewtools').innerHTML=btn('minus','Zoom out','scaleView(-.5)',zoom<=1)+'<button class="zoomValue" title="Fit layout" onclick="scaleView(1-zoom)">'+Math.round(zoom*100)+'%</button>'+btn('plus','Zoom in','scaleView(.5)',zoom>=4)+btn(visible?'eye':'hide',visible?'Hide labels':'Show labels','markers()')+btn(large?'close':'expand',large?'Exit full screen':'Full screen','expand()')
$('tray').innerHTML='<small>Virtual</small>'+types.map(([n,ic],i)=>'<button onpointerdown="take(event,null,'+i+')" onclick="tapTemplate(event,'+i+')">'+icon(ic)+n+'</button>').join('')+'<button onclick="pickLights()">'+icon('plus')+'Existing</button>'
fit();inspect()}
function cycleDirection(){
  const keys=Object.keys(fields)
  const next=keys[(keys.indexOf(state.field||'x')+1)%keys.length]
  change(()=>{state.field=next;state.byOrder=false;state.lights[here()].lengthMode=false})
}
function inspect(){
  const i=here(),l=state.lights[i],el=$('inspector')
  if(!l){
    el.innerHTML='<span>'+(state.lights.length?'Drag a light into place or tap to adjust it.':'Add a light or try a virtual device.')+'</span>'
    return
  }
  const profile=profileFor(l.id),linked=!!bindings[l.id]
  const zoneCount=l.zones>1, mapped=!!profile.zoneLinks
  const hint=localKey(routed(l.id))?'Govee LAN · '+l.zones+' samples':!zoneCount?bindings[l.id]||'Virtual':l.zones+' zones · '+(!linked?'Preview':mapped?'Separate outputs':'One output')
  const removable=l.kind==='strip'&&activeBend>0&&activeBend<l.path.length-1
  const suggestion=suggestedKind(lookup(routed(l.id)))
  const name=suggestion&&l.kind==='point'?'Shape · '+shapeLabels[suggestion]:'Shape'
  el.innerHTML='<div class="fixtureLabel"><b>'+esc(label(l))+'</b><small>'+esc(hint)+'</small></div>'+
    '<div class="mini">'+(removable?btn('minus','Remove bend','deleteBend()'):'')+
    '<button class="shapeAction" onclick="configure('+i+')">'+icon('edit')+name+'</button>'+
    (l.path.length>1?'<button onclick="adjustLight('+i+',&quot;turn&quot;)" aria-label="Rotate 90 degrees">↻ 90°</button><button onclick="transformLight('+i+')">Layout</button>':'')+
    '<button onclick="light('+i+')">Light</button>'+btn('trash','Remove from layout','removeLight()')+'</div>'+
    (zoneCount?'<div class="sampling"><button onclick="cycleDirection()" id="canvasDirection">Gradient · '+(l.lengthMode?'Along device':state.byOrder?'List order':fields[state.field||'x'])+' ↻</button>'+
      (l.color?'<button onclick="light('+i+')">Fixed color</button>':'')+'</div><div id="samples" aria-label="Live zone colors">'+
      Array.from({length:Math.min(l.zones,32)},(_,j)=>'<span data-z="'+j+'">'+(j+1)+'</span>').join('')+
      (l.zones>32?'<small>…</small>':'')+(linked&&!mapped?'<span class="sent">'+(profile.sampleZone==null?'Blend':'Use '+(profile.sampleZone+1))+'</span>':'')+'</div>':'')
}
function deleteBend(){change(()=>{state.lights[here()].path.splice(activeBend,1);activeBend=null})}
function removeLight(){if(here()>=0)change(()=>{state.lights.splice(here(),1);selected=null;state.group='My layout'})}
function selectFromList(i){if(!state.lights[i])return;selected=state.lights[i].id;activeBend=null;inspect();paint();$('viewport').scrollIntoView({block:'nearest',behavior:'smooth'})}
function configure(i){deviceInfo(state.lights[i].id)}
function fit(){
let w=stage.clientWidth,h=stage.clientHeight;if(!w||!h)return
if(state.photo){const ratio=state.photo.ratio;w=Math.min(w,h*ratio);h=w/ratio}
w=Math.round(w*zoom);h=Math.round(h*zoom)
board.style.width=w+'px';board.style.height=h+'px';board.style.margin=Math.max(0,(stage.clientHeight-h)/2)+'px auto'
let density=Math.min(2,window.devicePixelRatio||1,4096/Math.max(w,h))
if(canvas.width!==Math.round(w*density)||canvas.height!==Math.round(h*density)){canvas.width=Math.round(w*density);canvas.height=Math.round(h*density)}
draw()}
function scaleView(delta){let q=zoom;zoom=clamp(zoom+delta,1,4);let x=(stage.scrollLeft+stage.clientWidth/2)/q,y=(stage.scrollTop+stage.clientHeight/2)/q;layoutTools();stage.scrollLeft=x*zoom-stage.clientWidth/2;stage.scrollTop=y*zoom-stage.clientHeight/2}
function linePoint(path,frac){
let lengths=path.slice(1).map((v,k)=>dist(v,path[k])),r=frac*lengths.reduce((a,b)=>a+b,0)
for(let j=0;j<lengths.length;j++){if(r<=lengths[j]&&lengths[j]){let t=r/lengths[j];return path[j].map((s,k)=>s+(path[j+1][k]-s)*t)}r-=lengths[j]}
return path.at(-1)}
function draw(){if(!frame)frame=requestAnimationFrame(renderBoard)}
function renderBoard(){
frame=0;const w=board.clientWidth,h=board.clientHeight;if(!w||!h)return
ctx.setTransform(canvas.width/w,0,0,canvas.height/h,0,0);ctx.clearRect(0,0,w,h)
if(photo){ctx.drawImage(photo,0,0,w,h);ctx.fillStyle='#0808143d';ctx.fillRect(0,0,w,h)}
if(state.motion&&(state.lights.length||photo))paintField(ctx,w,h)
else if(!photo&&!state.byOrder&&state.lights.some(l=>l.zones>1)){
  const direction=state.field||'x'
  ctx.save();ctx.scale(w,h)
  const gradient=direction==='radial'?ctx.createRadialGradient(.5,.5,0,.5,.5,Math.SQRT1_2):
    ctx.createLinearGradient(0,0,direction==='y'?0:1,direction==='x'?0:1)
  state.colors.forEach(s=>gradient.addColorStop(s.x,s.c))
  ctx.globalAlpha=.36;ctx.fillStyle=gradient;ctx.fillRect(0,0,1,1);ctx.restore()
}
targets=[]
function dot([x,y],r,color,outline,width=1.5){ctx.beginPath();ctx.arc(x,y,r,0,7);ctx.fillStyle=color;ctx.fill();if(outline){ctx.lineWidth=width;ctx.strokeStyle=outline;ctx.stroke()}}
function text(t,x,y,c='#fff',size=13){ctx.fillStyle=c;ctx.font='550 '+size+'px system-ui';ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillText(t,x,y)}
if(!state.lights.length&&!photo)return
const symbols=[]
state.lights.forEach((l,i)=>{
let pts=l.path.map(([x,y])=>[x*w,y*h]),o=output(i),sel=l.id===selected,strip=pts.length>1
const c=o.v?o.c:'#595a6a',wall=l.kind==='wall',map=strip?lightMap(l,i):null
if(sel&&l.zones>1){
  const samples=$('samples')
  if(samples){
    for(const tile of samples.querySelectorAll('[data-z]'))tile.style.setProperty('--zone',o.v?map.color(+tile.dataset.z):c)
    samples.querySelector('.sent')?.style.setProperty('--zone',c)
  }
}
ctx.save();ctx.globalAlpha=.34+.66*o.v/100
if(!strip){
let p=pts[0],g=ctx.createRadialGradient(...p,0,...p,Math.min(90,w*.145))
g.addColorStop(0,c+'c5');g.addColorStop(.36,c+'44');g.addColorStop(1,c+'00');dot(p,Math.min(90,w*.145),g)
dot(p,18,'#191922d9',sel?'#ffffff':c,sel?2.5:1.6)
ctx.save();ctx.translate(p[0]-11,p[1]-11);ctx.scale(.92,.92);ctx.strokeStyle=c;ctx.lineWidth=2;ctx.lineCap='round';ctx.stroke(new Path2D(shapes[data[l.id].icon]));ctx.restore()
targets.push({p,i,r:23})
}else if(wall){
  const width=drawWall(pts,map,c,l,sel,text,o.v)
  targets.push({i,a:pts[0],b:pts[1],r:Math.max(18,width/2+3)})
  if(sel)pts.forEach((p,j)=>symbols.push(()=>{
    dot(p,6,'#262239','#f4ebff',2)
    targets.push({p,i,j,r:Math.min(16,dist(...pts)/4)})
  }))
}else{
ctx.lineCap='round';ctx.lineJoin='round'
let len=0
for(let j=1;j<pts.length;j++){let a=pts[j-1],b=pts[j];len+=dist(a,b);ctx.beginPath();ctx.moveTo(...a);ctx.lineTo(...b);ctx.lineWidth=3;ctx.strokeStyle='#42404d';ctx.stroke();targets.push({i,a,b})}
let count=l.leds||(profileFor(l.id).sku==='H707C'?l.zones:Math.ceil(len/2)),dots=Math.max(1,Math.min(count,Math.ceil(len*1.2))),spacing=len/Math.max(count-1,1),radius=l.leds||profileFor(l.id).sku==='H707C'?clamp(spacing*.36,1.3,5.5):3
let sequence=[],colors=[]
for(let k=0;k<dots;k++){
  const t=l.kind==='tv4'?(k+.5)/dots:dots===1?.5:k/(dots-1),[x,y]=map.at(t)
  const zone=Math.min(l.zones-1,Math.floor((k+.5)/dots*l.zones))
  const hue=o.v&&l.zones>1&&data[l.id].mode==='rgb'?(colors[zone]??=map.color(zone)):c
  sequence.push([[x*w,y*h],hue])
}
ctx.save();ctx.globalAlpha*=.16
for(let [p,color] of sequence)dot(p,radius*2.7,color)
ctx.restore()
for(let [p,color] of sequence){dot(p,radius,color);if(spacing>2.5)dot(p,radius*.48,'#ffffff9e')}
if(sel&&l.zones>1&&l.zones<=16){
  for(let z=0;z<l.zones;z++){
    let [x,y]=map.position(z);x*=w;y*=h
    dot([x,y],4,'#16131eee',map.color(z),2)
    if(z===0||len/l.zones>30){dot([x,y],8,z===0?'#fff':'#141223cb');text(z+1,x,y,z===0?'#201732':'white',10)}
  }
}
if(sel){pts.forEach((p,j)=>{symbols.push(()=>{dot(p,8,activeBend===j?'#c3abff':'#191923','#fff',2);dot(p,3,c);if(l.zones===1&&j===(l.kind==='tv4'?l.corner:l.flip?pts.length-1:0)){dot(p,10,'#eee3ff');text('1',p[0],p[1],'#292237',12)}targets.push({p,i,j,r:18})})
if(l.kind==='strip'&&j&&dist(p,pts[j-1])>60){let m=p.map((v,k)=>(v+pts[j-1][k])/2);symbols.push(()=>{dot(m,10,'#24232f','#b7aec7');text('+',m[0],m[1]-1,'white',16);targets.push({p:m,i,j,insert:true,r:16})})}})}
}
ctx.restore()
if(visible){
let center=strip?linePoint(pts,.5):pts[0],name=label(l)
if(w<530&&!bindings[l.id])name=name.replace('TV backlight','TV').replace('Table lamp','Lamp')
let t=(bindings[l.id]?'':'Virtual · ')+name+(strip&&l.leds?' · '+l.leds+' LEDs':''),size=w<530?12:13
ctx.font='550 '+size+'px system-ui'
let length=Math.min(w-6,ctx.measureText(t).width+20),x=clamp(center[0],length/2+2,w-length/2-2),y=clamp(center[1]+(wall?(center[1]<h/2?1:-1)*(Math.abs(pts[1][1]-pts[0][1])/2+32):strip?(center[1]<h*.5?-32:32):36),15,h-15)
ctx.fillStyle=sel?'#322943f5':'#1f1f29ed';ctx.beginPath();ctx.roundRect(x-length/2,y-13,length,26,8);ctx.fill();ctx.lineWidth=1;ctx.strokeStyle=sel?'#ae92e7':'#ffffff1f';ctx.stroke();text(t,x,y,sel?'#e7dbff':'#e0dfe7',size);targets.push({i,rect:[x,y,length]})
}
})
symbols.forEach(fn=>fn())}
function hit(p){return targets.slice().reverse().find(t=>{
if(t.rect)return Math.abs(p[0]-t.rect[0])<=t.rect[2]/2&&Math.abs(p[1]-t.rect[1])<15
if(t.p)return dist(p,t.p)<t.r
let [x,y]=t.a,dx=t.b[0]-x,dy=t.b[1]-y,u=clamp(((p[0]-x)*dx+(p[1]-y)*dy)/(dx*dx+dy*dy||1),0,1)
return dist(p,[x+dx*u,y+dy*u])<(t.r||15)})}
function position(e){let r=canvas.getBoundingClientRect();return [e.clientX-r.left,e.clientY-r.top]}
function translate(start,dx,dy){
let move=[dx,dy].map((v,k)=>clamp(v,.015-Math.min(...start.map(p=>p[k])),.985-Math.max(...start.map(p=>p[k]))))
return start.map(p=>p.map((v,k)=>v+move[k]))}
canvas.onpointerdown=e=>{
if(gesture||e.button!==0)return
let p=position(e),target=hit(p),l=target&&state.lights[target.i]
canvas.setPointerCapture(e.pointerId)
gesture={target,id:e.pointerId,x:e.clientX,y:e.clientY,old:snapshot(),l,start:l&&structuredClone(l.path),sx:stage.scrollLeft,sy:stage.scrollTop}
activeBend=target?.j??null;selected=l?.id??null
if(target?.insert){l.path.splice(target.j,0,[target.p[0]/board.clientWidth,target.p[1]/board.clientHeight]);gesture.moved=true}
draw();inspect()}
canvas.onpointermove=e=>{
if(!gesture||gesture.id!==e.pointerId)return
let {target,l,x,y,start,sx,sy}=gesture,dx=e.clientX-x,dy=e.clientY-y
if(!l){stage.scrollLeft=sx-dx;stage.scrollTop=sy-dy;return}
if(!gesture.moved&&Math.hypot(dx,dy)<3)return
gesture.moved=true
if(target.j!==undefined)l.pathRatio=board.clientWidth/board.clientHeight||1.6
if(target.j!==undefined&&l.kind==='wall'){
  const next=position(e).map((v,k)=>clamp(v/(k?board.clientHeight:board.clientWidth),.015,.985))
  const other=start[1-target.j]
  if(Math.hypot((next[0]-other[0])*board.clientWidth,(next[1]-other[1])*board.clientHeight)>=54)l.path[target.j]=next
}else if(target.j!==undefined&&isFrame(l.kind))resizeCorner(l,start,target.j,dx/board.clientWidth,dy/board.clientHeight);else if(target.j!==undefined)l.path[target.j]=position(e).map((v,k)=>clamp(v/(k?board.clientHeight:board.clientWidth),.015,.985))
else l.path=translate(start,dx/board.clientWidth,dy/board.clientHeight)
draw()}
canvas.onpointerup=canvas.onpointercancel=canvas.onlostpointercapture=e=>{
if(!gesture||e.pointerId!==gesture.id)return
let {old,moved}=gesture;gesture=null;if(moved)record(old);render()}
function place(id,n,p){
record();let l=state.lights.find(a=>a.id===id)
if(!l){if(id===null)id=addModel(n);l=make(id);state.group='My layout';addLight(l);initLight(l,state.lights.length-1)}
if(!p&&editorMode==='effect')p=[.5,.47]
if(!p){let k=state.lights.length-1;p=[.5+(k%3-1)*.055,.31+.135*(k%4)]}
let mid=center(l.path);l.path=translate(l.path,p[0]-mid[0],p[1]-mid[1]);selected=id;activeBend=null;render();storeLayout()}
function tapTemplate(e,n){if(e.detail===0)place(null,n)}
function take(e,id,n){
if(gesture||e.button!==0)return
let el=e.currentTarget,ghost=document.createElement('div'),moved=false,x=e.clientX,y=e.clientY
ghost.id='ghost';ghost.textContent=id===null?types[n][0]:data[id].name
el.setPointerCapture(e.pointerId)
el.onpointermove=ev=>{if(ev.pointerId!==e.pointerId||!moved&&Math.hypot(ev.clientX-x,ev.clientY-y)<5)return
moved=true;document.body.appendChild(ghost);ghost.style.left=ev.clientX+'px';ghost.style.top=ev.clientY+'px'}
el.onpointerup=el.onpointercancel=el.onlostpointercapture=ev=>{
if(ev.pointerId!==e.pointerId)return
el.onpointermove=el.onpointerup=el.onpointercancel=el.onlostpointercapture=null;ghost.remove()
if(ev.type!=='pointerup')return
if(!moved){if(id===null)place(null,n);return}
let [a,b]=position(ev),r=stage.getBoundingClientRect()
if(a>=0&&a<=board.clientWidth&&b>=0&&b<=board.clientHeight&&ev.clientX>=r.left&&ev.clientX<=r.right&&ev.clientY>=r.top&&ev.clientY<=r.bottom)place(id,n,[a/board.clientWidth,b/board.clientHeight])
else toast('Drop inside the canvas')}}
function photos(op,key,value){return new Promise((resolve,reject)=>{
let request=indexedDB.open('studio-backgrounds',1)
request.onupgradeneeded=()=>request.result.createObjectStore('photos')
request.onerror=()=>reject(request.error)
request.onsuccess=()=>{let db=request.result,tx=db.transaction('photos',op==='put'?'readwrite':'readonly'),store=tx.objectStore('photos'),q=op==='put'?store.put(value,key):store.get(key)
tx.oncomplete=()=>{db.close();resolve(q.result)};tx.onabort=()=>{db.close();reject(tx.error)}}})}
async function decodePhoto(blob){
let url=URL.createObjectURL(blob),image=new Image()
try{image.src=url;await image.decode();return image}finally{URL.revokeObjectURL(url)}}
async function loadPhoto(id){
photoId=id;photo=null
if(!id)return
try{let img=await decodePhoto(await photos('get',id));if(photoId===id){photo=img;fit()}}
catch{if(photoId===id)toast('Photo unavailable in this browser. Select it again.')}}
function backgroundMenu(){
if(!state.photo)return $('upload').click()
modal('Background photo','<p>Photos stay in this browser. Removing the background keeps your lights in place. Saved designs keep their original photo.</p><div class="options">'+option('Replace photo','Choose an image from this device','closeModal();document.getElementById(\'upload\').click()',false,'photo')+option('Remove background','Return to the grid','removePhoto()',false,'layers')+'</div>')}
function removePhoto(){closeModal();change(()=>{state.photo=null;zoom=1})}
$('upload').onchange=async e=>{
let file=e.target.files[0];if(!file)return;e.target.value=''
try{
let image=await decodePhoto(file),id=crypto.randomUUID()
await photos('put',id,file);record();photoId=id;photo=image;zoom=1
state.photo={id,ratio:image.naturalWidth/image.naturalHeight};render();toast('Photo stored in this browser')
}catch{toast('Could not store photo. Try a smaller JPEG or PNG.')}}
