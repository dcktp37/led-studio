const $=id=>document.getElementById(id), esc=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
const shapes={
Studio:'M4 7h5m4 0h7M4 17h9m4 0h3 M9 4v6h4V4z M13 14v6h4v-6z',
Scenes:'M3 4h7v7H3z M14 4h7v7h-7z M3 15h7v6H3z M14 15h7v6h-7z',
Lights:'M9 18h6m-5 3h4M9 15c0-3-4-3-4-7a7 7 0 0 1 14 0c0 4-4 4-4 7z',
down:'m6 9 6 6 6-6',undo:'m8 4-5 5 5 5M3 9h11a6 6 0 0 1 0 12h-3',redo:'m16 4 5 5-5 5m5-5H10a6 6 0 0 0 0 12h3',save:'M6 3h12v18l-6-4-6 4z',
info:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 16v-5m0-3v.1',close:'m6 6 12 12M18 6 6 18',plus:'M5 12h14M12 5v14',
reverse:'M3 8h17l-4-4M21 16H4l4 4',mix:'M3 6h3c5 0 7 12 12 12h3l-3-3m0 6 3-3M3 18h3c2 0 3-2 4-3m4-6c1-2 2-3 4-3h3l-3 3m0-6 3 3',
sun:'M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1 1m12 12 1 1M5 19l1-1M18 6l1-1',
floor:'M6 21h12M12 21V3a1 1 0 0 1 2 0v15h-2',tv:'M3 4h18v13H3zM8 21h8m-4-4v4',
strip:'M2 11a7 7 0 1 0 14 0 7 7 0 1 0-14 0M7 11a2 2 0 1 0 4 0 2 2 0 1 0-4 0M9 18h13M9 6v.2m0 9.6v.2m5-5h.1M4 11h.1',
table:'M3 13a9 9 0 1 1 18 0zM10 13 9 21h6l-1-8',pendant:'M12 2v5M3 16a9 9 0 1 1 18 0zM9 18a3 3 0 0 0 6 0',
expand:'M4 9V4h5m6 0h5v5M4 15v5h5m6 0h5v-5', check:'m4 12 5 5L20 6',order:'M9 6h12M9 12h12M9 18h12M4 6h.1M4 12h.1M4 18h.1',
pin:'M4 4h4v4H4zM16 4h4v4h-4zM10 16h4v4h-4zM6 8v4h12V8m-6 4v4',eye:'M2 12Q12-3 22 12 12 27 2 12M9 12a3 3 0 1 0 6 0 3 3 0 1 0-6 0',hide:'M3 3l18 18M3 10l-1 2q7 9 15 5M8 6q8-3 14 6l-2 2',
layers:'m2 7 10-5 10 5-10 5zM2 12l10 5 10-5M2 17l10 5 10-5',palette:'M12 3a9 9 0 1 0 0 18c4 0 0-6 5-6 7 0 5-12-5-12M7 11h.2M11 7h.2M16 8h.2'
}
const icon=n=>'<svg aria-hidden="true" viewBox="0 0 24 24"><path d="'+shapes[n]+'"/></svg>'
const btn=(n,title,action,disabled=false)=>'<button class="icon" title="'+title+'" aria-label="'+title+'" onclick="'+action+'" '+(disabled?'disabled':'')+'>'+icon(n)+'</button>'
const presets=[
['Neon dusk','4541ff 9c39ff ff28c4 ff6254 ffb046'],
['Aurora','3824be 375bfa 00bdcc 28fbbd a2ff98'],
['Golden hour','b62c57 ff5031 ff8122 ffb343 ffe3a0'],
['Deep sea','251492 2747fa 077fff 00c5fe 51f5ed'],
['Rose haze','8d268e c849be ff74b1 ff9e96 ffd0bb'],
['Forest','006369 009473 45d568 b7ff58 ffea60'],
['Candlelight','ff741f ff933b ffaf67 ffd6a0'],
['Glacier','7bcfff e1f7ff bcd9ff 837bff'],
['Cherry pop','b70023 ff093c ff5d79 ff1541'],
['Twilight','111c91 4907d9 9b63ff ff6e97']
]
const data=[
['Floor lamp','floor','rgb'],['TV backlight','tv','rgb'],['Console strip','strip','rgb'],['Table lamp','table','rgb'],['Pendant','pendant','white'],['Monitor','tv','rgb'],['Shelf','strip','rgb'],['Left bulb','Lights','rgb'],['Right bulb','Lights','rgb'],['String lights','strip','rgb'],['Reading lamp','table','dim'],['Accent bulb','Lights','rgb'],['Wall sconce','Lights','binary'],['Pixel strip','strip','rgb']
].map(([name,icon,mode],id)=>({id,name,icon,mode,model:'Demo',links:'Virtual',example:true}))
// IDs 0–13 are reserved for virtual fixtures in older saved scenes.
const legacyCount=data.length
const isDemo=id=>id<legacyCount&&!bindings[id]
const myDevices=()=>data.filter(d=>{
  if(bindings[d.id])return (directory.find(light=>light.entity===bindings[d.id])?.mode||d.mode)!=='binary'
  return !isDemo(d.id)||profiles[d.id]||state.lights.some(l=>l.id===d.id)
})
const make=id=>({id,on:true,level:100,color:null})
const stops=i=>presets[i][1].split(' ').map((hex,j,a)=>({x:j/(a.length-1),c:'#'+hex}))
let state={group:'My layout',lights:[],pal:0,colors:stops(0),level:82}
let back=[],forward=[],page='Studio',visible=true,large=false,scenes=[],routes={},timer,drag,editing
try{scenes=JSON.parse(workspaceStore.getItem('ledScenesV1')||'[]');routes=JSON.parse(workspaceStore.getItem('ledPathsV1')||'{}')}catch{}
function persist(){try{workspaceStore.setItem('ledScenesV1',JSON.stringify(scenes));workspaceStore.setItem('ledPathsV1',JSON.stringify(routes));return true}catch{return false}}
function snapshot(){return JSON.stringify(state)}
function record(old=snapshot()){back.push(old);if(back.length>80)back.shift();forward=[]}
function change(fn){record();fn();render()}
function historyStep(a,b){if(a.length){b.push(snapshot());state=JSON.parse(a.pop());render()}}
function toast(t){$('toast').textContent=t;$('toast').hidden=false;clearTimeout(timer);timer=setTimeout(()=>$('toast').hidden=true,2800)}
function modal(title,html){let d=$('modal');d.innerHTML='<div class="line heading"><h2>'+esc(title)+'</h2>'+btn('close','Close','closeModal()')+'</div>'+html;if(!d.open)d.showModal();d.scrollTop=0}
function closeModal(){$('modal').close()}
$('modal').onclick=e=>{if(e.target===$('modal')&&e.target.getBoundingClientRect().left>e.clientX||e.target===$('modal')&&e.clientY<e.target.getBoundingClientRect().top)closeModal()}
function info(){modal('Using LED Studio','<p>Choose Add lights. Recognized lights get their shape and controls automatically. Virtual devices only appear in the editor. Preview only blocks outgoing commands. To enable them, disable preview_only in the app configuration and restart.</p><p>Use a blank grid or a photo from this device. Drag lights to place them, or use Add to include a fixture. Tap a strip, then move its ends or drag a + handle to create a bend.</p><p>Use Devices to define a fixture once for every scene. Position mapping samples one gradient across the whole layout. Order mode follows the list. Tap a light in the list to override its color.</p><p>LED counts and control zones are separate. Tap a fixture and choose Shape to set its sample positions. Matching segments are assigned automatically. Use Advanced settings to override the defaults. Use Manage lights to change the selection. Apply frame sends a snapshot or a supported effect. Play on lights runs a loop in the background. Each entity receives one color at a time.</p>')}
$('info').innerHTML=icon('info')+' Help';$('info').onclick=info
const rgb=c=>[1,3,5].map(i=>parseInt(c.slice(i,i+2),16)),hex=a=>'#'+a.map(v=>Math.round(v).toString(16).padStart(2,'0')).join('')
function sample(x){let a=state.colors,b=a.findIndex(t=>t.x>=x);if(b<0)return a.at(-1).c;if(!b)return a[0].c;let l=a[b-1],r=a[b],t=(x-l.x)/(r.x-l.x),q=rgb(r.c);return hex(rgb(l.c).map((v,i)=>v*(1-t)+q[i]*t))}
function output(i,zone){
let l=state.lights[i],d=data[l.id],c=l.color||(l.zones>1&&d.mode==='rgb'?fixtureOutput(l,i,zone):state.motion?fixtureColor(l,i):sample(state.byOrder?(state.lights.length===1?.5:i/(state.lights.length-1)):fieldCenter(l))),v=l.on?l.level*state.level/100:0,k
if(d.mode==='white'){k=l.k||Math.round((2700+3800*rgb(c)[2]/Math.max(...rgb(c),1))/50)*50;let t=(k-2700)/3800;c=hex([255-t*38,172+t*61,86+t*169])}
if(d.mode==='dim'||d.mode==='binary')c='#ffdfa5'
if(d.mode==='binary')v=v>0?100:0
return {c,v,k}}
function range(id,v,min=0,max=100){return '<input type="range" id="'+id+'" aria-label="'+({speed:'Animation speed',intensity:'Background visibility',density:'Pattern repetitions',level:'Scene brightness',dim:'Light brightness',kelvin:'White temperature'}[id])+'" min="'+min+'" max="'+max+'" value="'+v+'" style="--track:linear-gradient(to right,#c8b4ff '+(v-min)/(max-min)*100+'%,#41414c 0)">'}
function updateTrack(el){el.style.setProperty('--track','linear-gradient(to right,#c8b4ff '+(el.value-el.min)/(el.max-el.min)*100+'%,#41414c 0)')}
function bind(id,fn){let e=$(id),before;e.oninput=()=>{if(!before)before=snapshot();fn(+e.value);updateTrack(e);paint()};e.onchange=()=>{if(before)record(before);before=null;toolbar()}}
function toolbar(){$('toolbar').innerHTML=btn('undo','Undo','historyStep(back,forward)',!back.length)+btn('redo','Redo','historyStep(forward,back)',!forward.length)+'<button class="primary" onclick="saveDialog()">'+icon('save')+'<span>Save<span class="wide"> scene</span></span></button>'}
function render(){
prepareLayout()
$('nav').innerHTML=['Studio','Scenes','Devices'].map(n=>'<button class="'+(page===n?'active':'')+'" onclick="go(this.textContent)">'+icon(n)+n+'</button>').join('')
$('studio').hidden=page!=='Studio';$('other').hidden=page==='Studio'
updateStatus();if(page!=='Studio')return page==='Devices'?manager():collection()
toolbar();$('room').textContent=state.group
$('ptools').innerHTML=btn('reverse','Reverse palette','reverse()')+btn('mix','Choose a random still palette','shuffle()')+btn('plus','Add color stop','addStop()',state.colors.length>=7)
$('add').innerHTML=icon('plus')+'Add';$('add').onclick=imports
$('arrange').innerHTML=icon('order')+(state.byOrder?' List order':' '+fields[state.field||'x']);$('arrange').onclick=arrange
$('all').onclick=allPalettes
$('brightness').innerHTML=icon('sun')+'<label for="level">Scene brightness</label>'+range('level',state.level)+'<output id="percent">'+state.level+'%</output>'
bind('level',v=>{state.level=v;$('percent').textContent=v+'%'})
layoutTools()
paint();bar();motionUI()
}
function paint(){
let a=state.lights
$('count').textContent=a.length
$('members').innerHTML=a.map((l,i)=>{let d=data[l.id],o=output(i);return '<div class="member '+(selected===l.id?'focusLight':'')+'"><button class="grip" onpointerdown="take(event,'+l.id+')" onclick="selectFromList('+i+')" aria-label="Locate '+esc(d.name)+'" title="Drag onto canvas or tap to select">'+icon('grip')+'</button><button class="device" onclick="light('+i+')"><span class="orb" style="--c:'+(l.on?o.c:'#92919f')+'">'+icon(d.icon)+'</span><span><strong>'+esc(label(l))+'</strong><small>'+(bindings[l.id]?'Linked':'Virtual')+(l.path.length>1?' · '+(l.leds?l.leds+' LEDs':shapeLabels[l.kind])+' · '+l.zones+(l.zones===1?' zone':' zones'):'')+' · '+(!l.on?'Off':d.mode==='binary'?'On':Math.round(o.v)+'%')+'</small></span></button><button class="switch" role="switch" aria-label="Power for '+esc(d.name)+'" aria-checked="'+l.on+'" onclick="toggle('+i+')"></button></div>'}).join('')
draw();saveDraft()}
function toggle(i){change(()=>state.lights[i].on=!state.lights[i].on)}
function markers(){visible=!visible;render()}
function expand(){large=!large;zoom=1;$('viewport').classList.toggle('expanded',large);document.body.style.overflow=large?'hidden':'';render()}
document.addEventListener('keydown',e=>{if(!$('modal').open&&large&&e.key==='Escape')expand()})
function go(p){if(large)expand();page=p;render();window.scrollTo(0,0)}
function bar(){
$('paletteName').textContent=currentTitle()
let e=$('bar');e.style.background='linear-gradient(to right,'+state.colors.map(s=>s.c+' '+s.x*100+'%').join(',')+')'
if(!drag)e.innerHTML=state.colors.map((s,i)=>'<button class="stop" aria-label="Edit color '+(i+1)+' of '+state.colors.length+' at '+Math.round(s.x*100)+'%" style="--c:'+s.c+';left:'+s.x*100+'%" onpointerdown="start(event,'+i+')" onclick="if(event.detail===0)editStop('+i+')"></button>').join('')
}
function start(e,i){if(drag||e.button!==0)return;e.preventDefault();let b=e.currentTarget;b.setPointerCapture(e.pointerId);drag={i,old:snapshot(),x:e.clientX,moved:false}
b.onpointermove=ev=>{if(!drag||Math.abs(ev.clientX-drag.x)<4&&!drag.moved)return
drag.moved=true;let rect=$('bar').getBoundingClientRect(),a=state.colors,t=Math.max(i?a[i-1].x+.06:0,Math.min(i===a.length-1?1:a[i+1].x-.06,(ev.clientX-rect.left)/rect.width))
a[i].x=t;state.pal=-1;b.style.left=t*100+'%';bar();paint()}
b.onpointerup=b.onpointercancel=ev=>{if(!drag)return;let old=drag;drag=null;if(old.moved){record(old.old);render()}else if(ev.type==='pointerup')editStop(i)}}
function reverse(){change(()=>{state.colors=state.colors.reverse().map(s=>({x:1-s.x,c:s.c}));state.pal=-1})}
function shuffle(){choose((Math.max(0,state.pal)+1+Math.floor(Math.random()*(presets.length-1)))%presets.length)}
function addStop(){let a=state.colors,j=1;for(let i=2;i<a.length;i++)if(a[i].x-a[i-1].x>a[j].x-a[j-1].x)j=i
let x=(a[j].x+a[j-1].x)/2;editStop(j,{x,c:sample(x)})}
function picker(c){return '<input aria-label="Choose a color" type="color" id="color" value="'+c+'"><div class="swatches">'+['6336ff','175bff','00d5dd','38ea85','ffdc58','ff7528','ff2965','ee45ff','ffffff'].map(h=>'<button style="--c:#'+h+'" aria-label="#'+h+'" onclick="swatch(this)" data-color="#'+h+'"></button>').join('')+'</div><input aria-label="Hex color" id="hex" type="text" maxlength="7" value="'+c+'">'}
function connectPicker(fn){$('color').oninput=()=>{$('hex').value=$('color').value;fn($('color').value)};$('hex').oninput=()=>{let c=$('hex').value.replace(/^#/,'');if(/^[0-9a-f]{6}$/i.test(c)){$('color').value='#'+c;fn('#'+c)}}}
function swatch(b){$('color').value=b.dataset.color;$('color').oninput()}
function editStop(i,add){let s=add||state.colors[i]
modal(add?'Add color':'Color '+(i+1)+' of '+state.colors.length,'<p>This color sits at '+Math.round(s.x*100)+'% of the scene gradient.</p>'+picker(s.c)+'<div class="actions">'+(!add&&state.colors.length>2?'<button class="secondary" id="remove">Remove</button>':'')+'<button class="primary" id="done">Apply color</button></div>')
connectPicker(()=>{});$('done').onclick=()=>{if(!/^#?[a-f\d]{6}$/i.test($('hex').value)){return $('hex').focus()}let c=$('color').value;closeModal();change(()=>{state.pal=-1;if(add)state.colors.splice(i,0,{x:s.x,c});else s.c=c})}
if($('remove'))$('remove').onclick=()=>{closeModal();change(()=>{state.colors.splice(i,1);state.pal=-1})}}
function landscape(canvas,colors,n){
let w=canvas.width=360,h=canvas.height=210,c=canvas.getContext('2d'),g=c.createLinearGradient(0,0,50,155)
colors.forEach((v,i)=>g.addColorStop(i/(colors.length-1),v));c.fillStyle=g;c.fillRect(0,0,w,h)
let seed=214+n*321,random=()=>((seed=seed*16807%2147483647)/2147483647)
c.fillStyle='#fff9';for(let j=0;j<75;j++)c.fillRect(random()*360,random()*85,random()*2,1.4)
if(n===1||n===5){
for(let i=0;i<360;i++){let y=66+23*Math.sin(i/73)+10*Math.cos(i/31)-i*.065,g=c.createLinearGradient(i,0,i,y+30);g.addColorStop(0,'#05266500');g.addColorStop(.7,'#74ffbcac');g.addColorStop(1,'#28edc500');c.fillStyle=g;c.fillRect(i,0,1,y+30)}
}else if(n!==3){c.shadowColor='#fff3a8';c.shadowBlur=28;c.fillStyle='#fff3cc';c.beginPath();c.arc(n%2?113:234,87,n===2?34:22,0,7);c.fill();c.shadowBlur=0}
for(let j=0;j<5;j++){c.beginPath();c.moveTo(0,h);let v=0;for(let x=0;x<=w;x++){v=v*.93+(random()-.5)*3.2;c.lineTo(x,107+19*j+(n===3?3:17)*Math.sin(x/61+n+j*1.8)+8*Math.cos(x/36+j)+v*(n===3?.18:1))}c.lineTo(w,h);c.closePath();c.fillStyle=colors[j%2]+'a0';c.fill();c.fillStyle='rgba(6,6,31,'+(.23+j*.11)+')';c.fill()}}
function tiles(id,n){let el=$(id);el.innerHTML=presets.slice(0,n).map(([name],i)=>'<button class="tile '+(i===state.pal?'chosen':'')+'" onclick="choose('+i+')"><canvas></canvas>'+name+(i===state.pal?icon('check'):'')+'</button>').join('');el.querySelectorAll('canvas').forEach((c,i)=>landscape(c,stops(i).map(x=>x.c),i))}
function choose(i){closeModal();change(()=>{state.pal=i;state.colors=stops(i);state.motion=null;state.native=null})}
function allPalettes(){modal('Palettes','<div class="collection" style="grid-template-columns:1fr 1fr" id="allTiles"></div>');tiles('allTiles',presets.length)}
function option(name,sub,fn,on=false,ic='Lights'){return '<button class="option '+(on?'selected':'')+'" onclick="'+fn+'">'+icon(ic)+'<span>'+esc(name)+'<small>'+esc(sub)+'</small></span>'+(on?icon('check'):'')+'</button>'}
function pickLights(){if(!myDevices().length)return imports();modal('Scene lights','<p>Choose which fixtures share this palette.</p><div class="options">'+myDevices().map(d=>option(d.name,(bindings[d.id]||'Virtual')+' · '+profileSummary(profileFor(d.id)),'chooseLight('+d.id+')',state.lights.some(l=>l.id===d.id),d.icon)).join('')+'</div><div class="actions"><button class="primary" onclick="closeModal()">Done</button></div>')}
function chooseLight(id){let i=state.lights.findIndex(l=>l.id===id),y=$('modal').scrollTop;change(()=>{state.group='Custom group';if(i<0){state.lights.push(make(id));selected=id}else state.lights.splice(i,1)});pickLights();$('modal').scrollTop=y}
function arrange(){modal('Palette mapping','<div class="options">'+Object.entries(fields).map(([k,name])=>option(name,'Across the whole layout','setField('+Object.keys(fields).indexOf(k)+')',!state.byOrder&&(state.field||'x')===k,'layers')).join('')+option('List order','Tap two lights below to swap their order.','setOrder(true)',!!state.byOrder,'order')+'</div><br><div class="options" id="orderList">'+state.lights.map((l,i)=>option((i+1)+' · '+data[l.id].name,output(i).c,'swap(this,'+i+')',false,data[l.id].icon)).join('')+'</div><div class="actions"><button class="primary" onclick="closeModal()">Done</button></div>');editing=null}
function swap(el,i){if(editing===null){editing=i;el.classList.add('selected');return}let a=state.lights;change(()=>{state.byOrder=true;[a[editing],a[i]]=[a[i],a[editing]]});arrange()}
function light(i){let l=state.lights[i],d=data[l.id],o=output(i);selected=l.id;inspect();paint()
modal(label(l),'<p>'+esc(bindings[l.id]?setupSummary(l.id):d.model)+' · '+(bindings[l.id]?'Linked':'Virtual')+'</p><button class="secondary full" onclick="configure('+i+')">Device settings</button><div class="line"><h3>Power</h3><button class="switch" role="switch" aria-label="Power" aria-checked="'+l.on+'" id="power"></button></div>'+
(d.mode!=='binary'?'<label class="field" for="dim">Relative brightness</label><div class="brightness">'+range('dim',l.level)+'<output id="dout">'+l.level+'%</output></div>':'<p>This light supports power only.</p>')+
(d.mode==='white'?'<label class="field" for="kelvin">White temperature</label><div class="brightness">'+range('kelvin',o.k,2700,6500)+'<output id="kout">'+o.k+' K</output></div>':d.mode==='rgb'?'<label class="field" for="color">Individual color</label>'+picker(o.c):'')+
'<div class="actions">'+(['rgb','white'].includes(d.mode)?'<button class="secondary" id="follow">Follow palette</button>':'')+'<button class="primary" onclick="closeModal()">Done</button></div>')
$('power').onclick=()=>{record();l.on=!l.on;$('power').setAttribute('aria-checked',l.on);paint();toolbar()}
if($('dim'))bind('dim',v=>{l.level=v;$('dout').textContent=v+'%'})
if($('kelvin'))bind('kelvin',v=>{l.k=v;$('kout').textContent=v+' K'})
if($('color')){let newColor=true;connectPicker(c=>{if(newColor)record();newColor=false;l.color=c;paint();toolbar()})}
if($('follow'))$('follow').onclick=()=>{closeModal();change(()=>{l.color=null;delete l.k})}}
function saveDialog(){if(!state.lights.length)return toast('Place a light before saving');modal('Save scene','<p>Save in this app on Home Assistant. Background photos stay in the current browser.</p><form id="saveForm"><label class="field" for="name">Scene name</label><input id="name" type="text" required maxlength="52" value="'+esc(currentTitle())+' · '+esc(state.group)+'"><div class="actions"><button class="primary" type="submit">Save scene</button></div></form>');$('name').select()
$('saveForm').onsubmit=e=>{e.preventDefault();let n=$('name').value.trim();if(!n)return $('name').focus();scenes.unshift({name:n,state:JSON.parse(snapshot())});closeModal();persist();flushWorkspace().then(ok=>toast(ok?'Scene saved to Home Assistant app storage':'Save failed. See Logs.'))}}
function loadScene(i){record();state=structuredClone(scenes[i].state);shelf=state.motion?'motion':'still';selected=null;zoom=1;go('Studio')}
function removeScene(i){modal('Delete scene?','<p>'+esc(scenes[i].name)+'</p><div class="actions"><button class="secondary" onclick="closeModal()">Cancel</button><button class="danger" id="delete">Delete</button></div>');$('delete').onclick=()=>{scenes.splice(i,1);persist();closeModal();collection()}}
function collection(){
$('other').innerHTML='<div class="line title"><h1>Scenes</h1><button class="primary" onclick="go(&quot;Studio&quot;)">'+icon('Studio')+'Studio</button></div><p>'+(scenes.length?'Tap a scene to open it with the latest device profiles.':'Save your first scene in Studio to see it here.')+'</p><div class="collection">'+scenes.map((s,i)=>'<div class="card"><button class="tile" onclick="loadScene('+i+')"><canvas></canvas>'+(s.state.motion?icon('play'):'')+esc(s.name)+'</button><div class="line"><small>'+esc(s.state.group)+' · '+s.state.lights.length+' lights</small><button class="bare" onclick="removeScene('+i+')">Delete</button></div></div>').join('')+'</div>'
$('other').querySelectorAll('canvas').forEach((c,i)=>sceneThumbnail(c,scenes[i].state))}
