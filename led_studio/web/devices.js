'use strict'
shapes.Devices=shapes.Lights
const kinds={wall:'Wall light · 3 bands',point:'Single bulb or lamp',strip:'LED strip',bar:'Light bar',tv3:'TV strip · 3 sides',tv4:'TV strip · 4 sides'}
const fields={x:'Left to right',y:'Top to bottom',diagonal:'Diagonal',radial:'Center outward'}
const isFrame=k=>k==='tv3'||k==='tv4'
const corners=['Bottom left','Top left','Top right','Bottom right']
const center=pts=>[0,1].map(k=>(Math.max(...pts.map(p=>p[k]))+Math.min(...pts.map(p=>p[k])))/2)
let profiles={}
try{profiles=JSON.parse(workspaceStore.getItem('deviceProfilesV1')||'{}')}catch{}
function profileFor(id){
if(profiles[id])return profiles[id]
const d=data[id]
return {name:d.name,kind:'point',leds:null,zones:1,corner:0,flip:false,mode:d.mode}}
function useProfile(id,p){
const d=data[id]
d.icon=p.kind==='wall'?'wall':isFrame(p.kind)?'tv':p.kind==='point'?'Lights':p.kind==='bar'?'floor':'strip'
d.name=p.name;d.mode=p.mode
}
// A new light must not start with settings that were left behind.
for(const saved of [profiles,routes])for(const id in saved)if(!bindings[id])delete saved[id]
for(const id in profiles)useProfile(id,profiles[id])
function profileSummary(p){if(p.kind==='wall')return 'Wall light · 3 bands';return p.kind==='point'?kinds.point:(p.leds?p.leds+' LEDs':'LED count unset')+' · '+p.zones+(p.zones===1?' zone':' zones')}
function template(kind,c,s=1){
const a=kind==='point'?[[0,0]]:kind==='wall'?[[0,-.21],[0,.21]]:kind==='strip'?[[-.17,0],[.17,0]]:kind==='bar'?[[0,.21],[0,-.21]]:[[-.187,.196],[-.187,-.196],[.187,-.196],[.187,.196]]
if(kind==='tv4')a.push(a[0])
return translate(a.map(p=>p.map(v=>v*s)),...c)}
function syncLight(l){
let p=profileFor(l.id),old=l.kind||(l.path.length>1?'strip':'point')
if(old!==p.kind){
let pos=center(l.path)
l.path=template(p.kind,pos,state.lights.length<4?1:.64)
l.pathRatio=board.clientHeight?board.clientWidth/board.clientHeight:1.6
}
l.kind=p.kind;l.name=p.name;l.leds=p.leds;l.zones=p.zones;l.flip=p.flip;l.corner=p.corner
if(p.kind==='point')l.lengthMode=false
}
function fieldAt(pt,w,h){
let x=pt[0]/w,y=pt[1]/h
return clamp(({x,y,diagonal:(x+y)/2,radial:Math.hypot(x-.5,y-.5)*Math.SQRT2})[state.field||'x']??x,0,1)}
function setField(n){closeModal();change(()=>{state.field=Object.keys(fields)[n];state.byOrder=false})}
function fieldCenter(l){
let pts=l.path||[[.5,.5]],w=board.clientWidth||600,h=board.clientHeight||300
if(pts.length===1)return fieldAt(pts[0],1,1)
let scaled=pts.map(([x,y])=>[x*w,y*h])
return Array.from({length:16},(_,i)=>fieldAt(linePoint(scaled,(i+.5)/16),w,h)).reduce((a,b)=>a+b,0)/16}
function resizeCorner(l,start,j,dx,dy){
let x=start[j][0],y=start[j][1],rx=clamp(x+dx,.015,.985),ry=clamp(y+dy,.015,.985)
if(start.some(p=>p[0]!==x&&Math.abs(p[0]-rx)<.045||p[1]!==y&&Math.abs(p[1]-ry)<.045))return
l.path=start.map(([a,b])=>[a===x?rx:a,b===y?ry:b])}
function transformLight(i){
const l=state.lights[i],strip=l.path.length>1
modal('Layout · '+label(l),'<p>Placement and color mapping apply to this design. The device settings are shared.</p>'+(strip?'<div class="chooser"><button class="secondary full" id="turn">Rotate 90°</button><button class="secondary full" id="mirror">Mirror</button></div><div class="chooser" style="margin-top:10px"><button class="secondary full" id="shrink">Smaller</button><button class="secondary full" id="grow">Larger</button></div><label class="field" for="flow">Color mapping</label><select id="flow"><option value="room">Use shared palette</option><option value="strip" '+(l.lengthMode?'selected':'')+'>Stretch palette along device</option></select>':'')+'<div class="actions"><button class="secondary" id="mappingOptions">Gradient direction</button><button class="primary" onclick="closeModal()">Done</button></div>')
$('mappingOptions').onclick=arrange
if(!strip)return
for(let k of ['turn','mirror','shrink','grow'])$(k).onclick=()=>adjustLight(i,k)
$('flow').onchange=()=>{record();l.lengthMode=$('flow').value==='strip';paint();toolbar()}
}
function adjustLight(i,kind){
let l=state.lights[i]
let c=center(l.path),r=board.clientWidth/board.clientHeight||1
let next=l.path.map(([x,y])=>{x-=c[0];y-=c[1];if(kind==='turn')return [-y/r,x*r];if(kind==='mirror')return [-x,y];let s=kind==='grow'?1.2:1/1.2;return [x*s,y*s]})
let f=Math.max(1,...next.flat().map(v=>Math.abs(v)/.48))
if(Math.max(...next.flat().map(Math.abs))<.03)return
record();l.path=translate(next.map(pair=>pair.map(v=>v/f)),...c);l.pathRatio=r;paint();toolbar()

}
function orderedPath(l,pts){
if(l.kind!=='tv4'||!l.corner)return pts
let a=pts.slice(0,4),k=l.corner
return [...a.slice(k),...a.slice(0,k+1)]}
function diagram(p,d){
if(p.kind==='wall'){
const colors=['#9a87ff','#eb85e8','#ffb16d']
return '<svg viewBox="0 0 280 104" role="img" aria-label="Wall light, three horizontal bands"><rect x="120" y="5" width="40" height="94" rx="6" fill="#252636" stroke="#525267"/>'+
  '<path d="M126 10v7m4-7v7m4-7v7m4-7v7m4-7v7m4-7v7m4-7v7m4-7v7" stroke="#67667b"/>'+
  colors.map((_,j)=>{const z=p.flip?2-j:j;return '<rect x="123" y="'+(21+j*25)+'" width="34" height="23" rx="3" fill="'+colors[z]+'"/><text x="140" text-anchor="middle" style="fill:#18121d;font:bold 12px system-ui" y="'+(37+j*25)+'">'+(z+1)+'</text>'}).join('')+'</svg>'
}
if(p.kind==='point')return '<span class="smallSymbol">'+icon(['strip','tv','wall','floor'].includes(d.icon)?'Lights':d.icon)+'</span>'
let pts=p.kind==='strip'?[[22,52],[258,52]]:p.kind==='bar'?[[140,89],[140,15]]:[[65,86],[65,18],[215,18],[215,86]]
if(p.kind==='tv4')pts.push(pts[0])
pts=orderedPath(p,pts);if(p.flip)pts.reverse()
let count=Math.max(1,Math.min(p.leds||42,100)),str=''
for(let j=0;j<count;j++){
let t=(j+.5)/count,[x,y]=linePoint(pts,t),zone=Math.floor(t*p.zones),hue=p.zones===1?266:250+141*zone/(p.zones-1)
str+='<circle cx="'+x+'" cy="'+y+'" r="'+(count>70?1.9:2.8)+'" fill="hsl('+hue+' 95% 72%)"/>'}
let [x,y]=pts[0]
return '<svg viewBox="0 0 280 104" aria-label="Device map, first LED marked"><polyline stroke="#524268" stroke-width="3" points="'+pts.map(p=>p.join(',')).join(' ')+'"/>'+str+'<circle r="9" cx="'+x+'" cy="'+y+'" fill="#e5dcff"/><text x="'+x+'" y="'+(y+4)+'" text-anchor="middle" style="fill:#201732;font:600 12px system-ui">1</text></svg>'}
function scanEntry(lan,devices){
  const ids=Object.keys(bindings).map(Number)
  const owner=ids.find(id=>routed(id)===lan.entity)
  const device=devices.find(d=>knownRoute(d)===lan.entity)||lan
  const saved=owner??ids.find(id=>bindings[id]===device.entity)
  if(saved!=null)return {saved,device}
  const aliases=ids.filter(id=>{
    const p=profiles[id]
    return p&&!p.lan&&!p.manualRoute&&!p.zoneLinks&&!p.manualOutput&&p.sampleZone==null&&
      twinController(lookup(bindings[id]))===lan
  })
  return {device,review:aliases.length===1?aliases[0]:undefined}
}
// The scan offers lights that are ready to use. Everything else is manual.
// Partition once by identity, before applying the shared color filter.
function scanInventory(){
  const devices=fixtureList()
  const entries=lanLights.map(lan=>({lan,...scanEntry(lan,devices)}))
  const known=[],others=[],manual=[]
  const ids=new Map(Object.entries(bindings).map(([id,key])=>[key,+id]))
  for(const device of devices){
    const saved=ids.get(device.entity),dest=saved!=null&&routed(saved)
    if(knownRoute(device)||localKey(dest)&&lookup(dest))continue
    if(!twinController(device)&&!manualReason(device)){
      (modelCode(device)?known:others).push({device,saved})
    }else manual.push(device)
  }
  return {entries:[...entries,...known,...others],manual}
}
function homeScanAction(index){
  if(lanScanning)return
  const device=directory[index]
  const entry=scanInventory().entries.find(e=>!e.lan&&e.device.entity===device?.entity)
  if(!entry||!visibleLight(entry.device))return
  if(entry.saved!=null)return openDevice(entry.saved)
  updateLayout([{device:entry.device,checked:true}])
}
function scanAction(i,placeAfter=false){
  const lan=lanLights[i]
  if(lanScanning||!lan)return
  const {saved,device,review}=scanEntry(lan,fixtureList())
  if(saved!=null)return openDevice(saved)
  const add=()=>updateLayout([{device,checked:true}])
  if(review==null)return add()
  const p=profiles[review]
  modal('Is this the same light?',
    '<p>Saved device<br><b>'+esc(p.name)+'</b><br>'+esc(bindings[review])+'</p>'+
    '<p>LAN controller<br><b>'+esc(device.name)+'</b><br>'+esc(lan.name)+' · '+esc(lan.ip)+'</p>'+
    '<p>Check the controller in Govee Home. Use LAN keeps your layout and switches this device to direct control everywhere it is used. If these are different lights, add the controller separately.</p>'+
    '<button class="primary full" id="pairLan">Use LAN</button><button class="secondary full" id="separateLan">Add separately</button>')
  $('separateLan').onclick=add
  $('pairLan').onclick=()=>{
    if(lanScanning||scanEntry(lan,fixtureList()).review!==review)return closeModal()
    p.lan=lan.entity
    p.manualRoute=true
    autoProfile(review,lan)
    prepareLayout()
    workspaceStore.setItem('deviceProfilesV1',JSON.stringify(profiles))
    countLights();persist();storeLayout();flushWorkspace();closeModal();render()
    if(placeAfter)openDevice(review)
    toast('Paired with '+lan.model+' over LAN')
  }
}
function lanPlaying(lan){return running.tracks.some(t=>t.entity===lan.entity)}
// Never switch a saved route or include other devices of the current layout.
function testLan(i){
  const lan=lanLights[i]
  if(!lan||lanScanning||busy||starting||workspace.preview||lanPlaying(lan))return
  const {device,saved}=scanEntry(lan,fixtureList())
  const name=saved!=null?profileFor(saved).name:device.name
  modal('Test direct LAN','<p><b>'+esc(name)+'</b><br>'+esc(lan.name)+' · '+esc(lan.ip)+'</p>'+
    '<p>Turn just this controller blue at 35% brightness. This replaces its current color and leaves it on. Your layout and control path stay the same.</p>'+
    '<p id="testStatus" role="status"></p><div class="actions"><button class="secondary" onclick="closeModal()">Cancel</button><button id="testBlue" class="primary">Send blue</button></div>')
  const button=$('testBlue'),status=$('testStatus')
  button.onclick=async()=>{
    if(busy||lanPlaying(lan)||starting||lanScanning)return
    busy=true;button.disabled=true;updateStatus()
    status.textContent='Sending…'
    try{
      await api('test',{entity:lan.entity})
      status.textContent='Sent over LAN. Check which light turned blue. The controller does not confirm delivery.'
    }catch(e){status.textContent='Test failed. '+e.message}
    finally{busy=false;updateStatus()}
  }
}
function placementLabel(id){
  return state.lights.some(l=>l.id===id)?'Show in Studio':'Add to layout'
}
function scanCard({lan,device,saved,review},i){
  const spec=fixtureLibrary[exactModel(lan||device)||!lan&&twinModel(device)]||inferredShape(device)
  const name=saved!=null?profileFor(saved).name:device===lan?spec?.title||'Govee light':device.name
  const parts=lan?null:actualSegments(device)
  const p=saved!=null?profileFor(saved):{kind:spec?.kind||'point',zones:parts?.length||spec?.zones||1}
  const power=lan?(lan.on==null?'Power unknown':lan.on?'On at scan':'Off at scan'):device.on?'HA reports on':'HA reports off'
  const path=lan?(saved!=null&&routed(saved)!==lan.entity?'Saved via Home Assistant':'Govee LAN'):device.source||"Home Assistant"
  const info=(lan?[spec?.title,lan.model,path]:[path,spec?.title||device.manufacturer,capability(device)]).filter(Boolean).join(' · ')
  const address=lan?lan.ip+' · '+lan.name.split(' · ').pop():device.entity
  const select=lan?'scanAction('+i+',true)':'homeScanAction('+directory.indexOf(lookup(device.entity))+')'
  const action=review!=null?'Review':saved!=null?placementLabel(saved):'Add to layout'
  const map=p.kind==='point'?(modeNames[device.mode]||'Single color'):p.kind==='wall'?'3 bands':p.zones===1?kinds[p.kind]:p.zones+' zones'
  return '<article class="card scanRow">'+
    '<button class="scanPick" aria-label="'+esc(action+' · '+name)+'" onclick="'+select+'">'+
      '<span class="scanTitle"><strong>'+esc(name)+'</strong><small class="power">'+power+'</small></span>'+
      '<small>'+esc(info)+'</small><small>'+esc(address)+'</small>'+
      '<span class="mapView" data-kind="'+esc(p.kind)+'">'+diagram(p,{icon:'Lights'})+'</span>'+
      '<small>Shape preview · '+esc(map)+(review!=null?' · Possible duplicate':'')+'</small></button>'+
    '<div class="scanActions">'+
      (!lan||workspace.preview?'':'<button class="bare lanTest" data-index="'+i+'" onclick="testLan('+i+')" '+(lanPlaying(lan)||busy||starting?'disabled':'')+'>Test</button>')+
      (saved!=null?'<button class="bare" onclick="deviceInfo('+saved+')">Configure</button>':'')+
      '<button class="secondary" onclick="'+select+'">'+action+'</button></div></article>'
}
function discoveryPanel(entries,manual){
  const count=manual.filter(visibleLight).length
  const status=lanScanning?'Finding lights…':entries.length+' ready · '+lanLights.length+' Govee LAN · '+(entries.length-lanLights.length)+' via HA'
  return '<div class="discoveryBar"><div><b>Light scan</b><small role="status">'+esc(status)+'</small></div>'+
    '<button id="scanLan" class="secondary" onclick="scan(true)" '+(lanScanning?'disabled':'')+'>Refresh</button></div>'+
    (lanScanning?'':(lanMessage?'<p role="status">'+esc(lanMessage)+'</p>':'')+
      '<p class="scanHint">These lights are ready to use. Tap one to place it. Every other light is under Choose manually.</p>'+
      filterControl('managerWhite')+
      '<button class="secondary full" id="manualPicker" onclick="manualPicker()">Choose manually · '+count+'</button>'+
      (entries.length>4?'<input id="scanSearch" type="search" aria-label="Search scan" placeholder="Search lights, models or networks">':'')+
      (entries.length?'<div class="deviceGrid" id="deviceCards">'+entries.map(scanCard).join('')+'</div><p id="noScanMatches" hidden>No matching lights in this scan.</p>':
        '<p>No lights are ready to use. Check their power and refresh, or choose manually.</p>'))
}
function manager(){
  const {entries,manual}=scanInventory()
  const shown=entries.filter(e=>e.lan||visibleLight(e.device))
  $('other').innerHTML='<div class="line title"><h1>Devices</h1></div>'+discoveryPanel(shown,manual)
  const toggle=$('managerWhite')
  if(toggle)toggle.onchange=()=>setWhiteFilter(toggle.checked)
  const search=$('scanSearch')
  if(search)search.oninput=()=>{
    const query=search.value.trim().toLowerCase()
    let matches=0
    for(const row of $('deviceCards').children){
      row.hidden=!row.textContent.toLowerCase().includes(query)
      if(!row.hidden)matches++
    }
    $('noScanMatches').hidden=matches>0
  }
}
function openDevice(id){closeModal();if(!state.lights.some(l=>l.id===id))place(id);selected=id;activeBend=null;go('Studio')}
const modeNames={rgb:'Color and brightness',white:'Tunable white',dim:'Dimmable',binary:'On/off'}
const opts=(choices,v)=>Object.entries(choices).map(([key,label])=>'<option value="'+esc(key)+'" '+(String(v)===key?'selected':'')+'>'+esc(label)+'</option>').join('')
function deviceInfo(id){
const d=data[id],p=profileFor(id)
const localOnly=localKey(bindings[id]),home=lookup(bindings[id])
const recognized=!!(p.sku||modelCode(home)||actualSegments(home)||localOnly)
const matching=lanLights.filter(item=>home?.lanKey?home.lanKey===item.entity:
  !modelCode(home)||modelCode(home)===modelCode(item))
const active=localKey(routed(id))?routed(id):'Home Assistant'
const choices={}
if(d.mode==='rgb'&&!localOnly){
  for(const item of matching)choices[item.entity]='LAN · '+routeName(item.entity)
}
if(localKey(active))choices[active]='LAN · '+routeName(active)
if(!localOnly)choices['Home Assistant']='Home Assistant · '+bindings[id]
modal('Configure device',`<form id="profile">
<small>${esc(setupSummary(id))}</small>
<label for="nickname" class="field">Device name</label><input type="text" id="nickname" value="${esc(p.name)}" required maxlength="48" placeholder="TV backlight">
<div class="mapView" id="deviceMap"></div>
${recognized?'<p id="autoNote">'+(localKey(active)?'Controlled directly over Govee LAN.':p.zoneLinks?'Each zone is linked to a separate light.':'One color output. The preview blends the samples across this fixture.')+'</p>':''}
<div id="zoneStream" hidden><label class="otherModes"><input type="checkbox" id="animateZones" ${streams(p,routed(id))?'checked':''}>Animate along the light</label>
<small>Sends many colors a second, like the preview. If this light flickers or ignores it, turn this off to send one color to the whole light.</small></div>
<details id="advanced"  ${recognized?'':'open'}><summary>Advanced settings</summary>
<small>${esc(routeName(routed(id)))} · Shared by every design</small>
<label for="source" class="field">Control path</label><select id="source">${opts(choices,active)}</select>
<small id="routeHint"></small>
<div class="line shapeHeading"><b>Fixture shape</b><small id="modelHint"></small></div>
<input type="hidden" id="kind" value="${esc(p.kind)}">
<div id="shapeGrid">${shapeChoices()}</div>
<div id="counts"><div id="dimensions"><div class="chooser">
<div><label class="field" for="countL">Physical LEDs</label><input id="countL" type="number" inputmode="numeric" min="1" max="10000" value="${p.leds||''}" placeholder="Unknown"></div>
<div><label class="field" for="zones">Sample zones</label><input id="zones" type="number" inputmode="numeric" min="1" max="10000" value="${p.zones}" required></div></div>
<div class="line"><button class="bare" type="button" id="whole">One color</button><button type="button" id="per" class="bare">Per LED</button></div>
</div><small id="explain"></small>
<div id="cornerBox"><label for="corner" class="field">Start corner</label><select id="corner">${opts(corners,p.corner)}</select></div>
<label class="field"><input type="checkbox" id="flip" ${p.flip?'checked':''}> Reverse zone order</label></div>
<div id="outputFields" hidden>
<label class="field" for="sendMode">Physical output</label>
<select id="sendMode"></select><small id="outputHint"></small>
<label class="field" id="sampleBox">Follow zone<input id="pickZone" type="number" min="1" inputmode="numeric" required></label>
<div id="zoneRows"></div></div>
<label for="cap" class="field">Light controls</label><select id="cap" disabled>${opts(modeNames,p.mode)}</select>
</details><div class="error" role="alert" id="error"></div><div class="actions"><button type="button" class="secondary" onclick="closeModal()">Cancel</button><button class="primary">Save device</button></div></form>`)
let auto=p.zones===p.leds&&p.zones>1
const device=lookup(routed(id))||home,suggestion=suggestedKind(device)
const outputs=mappingFields(id,p)
$('modelHint').textContent=device?.model||''
const buttons=$('shapeGrid').querySelectorAll('button')
for(const button of buttons){
  const kind=button.dataset.shape
  if(suggestion===kind)button.classList.add('suggested')
  button.onclick=()=>{
    if($('kind').value===kind)return
    $('kind').value=kind
    auto=false
    $('zones').value=kind===p.kind?p.zones:defaultSamples(kind)
    $('countL').value=kind===p.kind?p.leds||'':''
    $('flip').checked=kind===p.kind&&p.flip
    refresh()
  }
}
$('source').onchange=()=>{
  const chosen=lookup($('source').value),shape=suggestedKind(chosen)
  $('animateZones').checked=streams(p,$('source').value)
  $('modelHint').textContent=chosen?.model||device?.model||''
  if(shape&&$('kind').value==='point'&&!p.manualShape){
    Array.from(buttons).find(b=>b.dataset.shape===shape)?.click()
    $('zones').value=fixtureLibrary[modelCode(chosen)]?.zones||defaultSamples(shape)
  }
  refresh()
}
function read(){
let kind=$('kind').value,mode=$('cap').value
return {kind,name:$('nickname').value.trim(),mode,leds:kind==='point'||kind==='wall'?null:+$('countL').value||null,zones:kind==='point'||mode!=='rgb'?1:kind==='wall'?3:+$('zones').value||1,corner:kind==='tv4'?+$('corner').value:0,flip:$('flip').checked}}
const canStream=a=>localKey($('source').value)&&a.mode==='rgb'&&a.zones>=2&&a.zones<=MAX_STREAM
function refresh(){
let a=read(),hidden=a.kind==='point'
$('routeHint').textContent=localKey($('source').value)?'Direct LAN only. No automatic fallback.':d.mode==='rgb'?(matching.length?'Choose a local light only if you can confirm its identity.':'No matching LAN controller available.'):''
$('error').textContent=''
$('zoneStream').hidden=!canStream(a)
const wall=a.kind==='wall'
for(const button of buttons)button.setAttribute('aria-pressed',button.dataset.shape===a.kind)
$('counts').hidden=hidden;$('dimensions').hidden=wall
$('countL').disabled=hidden||wall;$('zones').disabled=hidden||wall||a.mode!=='rgb'
outputs?.refreshOutputs(a)
if(canStream(a)&&$('animateZones').checked)$('outputFields').hidden=true
if($('outputFields').hidden)$('pickZone').disabled=true
if(a.mode!=='rgb')$('zones').value=1
$('per').disabled=!a.leds||a.mode!=='rgb'
$('cornerBox').hidden=a.kind!=='tv4'
$('deviceMap').innerHTML=diagram(a,d)
$('explain').textContent=wall?'Three bands. The ribbed end is the top. Rotate the fixture in Studio.':a.zones>1?'Each zone samples the canvas at its own position.':'All LEDs share one color.'}
$('profile').oninput=e=>{if(e.target.id==='zones')auto=false;if(auto&&e.target.id==='countL')$('zones').value=$('countL').value||1;refresh()}
$('whole').onclick=()=>{auto=false;$('zones').value=1;refresh()}
$('per').onclick=()=>{auto=true;$('zones').value=$('countL').value;refresh()}
refresh()
$('profile').onsubmit=e=>{
e.preventDefault();let a=read()
if(!a.name){$('error').textContent='Enter a device name.';return}
if(a.leds&&a.zones>a.leds){$('advanced').open=true;$('error').textContent='Control zones cannot exceed the physical LED count.';return}
const source=$('source').value
if(localKey(source)){
  if(Object.keys(bindings).some(other=>+other!==id&&routed(other)===source)){
    $('advanced').open=true
    $('error').textContent='That LAN light is already paired to another fixture.'
    return
  }
  if(!localOnly)a.lan=source
}
if(canStream(a)&&(p.animateZones!=null||$('animateZones').checked!==streams(p,source)))a.animateZones=$('animateZones').checked
const sku=modelCode(lookup(source))||modelCode(home)||p.sku
if(sku)a.sku=sku
else if(p.suggestedSku&&a.kind===p.kind)a.suggestedSku=p.suggestedSku
if(p.manualShape||a.kind!==p.kind||a.zones!==p.zones||a.leds!==p.leds)a.manualShape=true
else if(p.automatic)a.automatic=true
if(p.manualRoute||source!==active)a.manualRoute=true
if(p.manualOutput||$('sendMode').value!==(p.zoneLinks?'split':p.sampleZone!=null?'sample':'blend'))a.manualOutput=true
const error=outputs?.save(a)
if(p.autoSegments&&a.zoneLinks&&JSON.stringify(p.zoneLinks)===JSON.stringify(a.zoneLinks))a.autoSegments=true
if(error){$('advanced').open=true;$('error').textContent=error;return}
profiles[id]=a;routes[id]=localKey(source)?'Govee LAN':source;useProfile(id,a);selected=id;activeBend=null
let ok=true
try{workspaceStore.setItem('deviceProfilesV1',JSON.stringify(profiles));workspaceStore.setItem('ledPathsV1',JSON.stringify(routes))}catch{ok=false}
closeModal();render();storeLayout();flushWorkspace();toast(ok?'Device updated':'Storage unavailable. Device updated for this session.')
}
}
