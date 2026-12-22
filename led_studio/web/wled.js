'use strict'
let liveUnit=null,bank=[],sourceLabel='No controller connected',bankNote=''
const colorHex=v=>Array.isArray(v)&&v.length>=3&&v.slice(0,3).every(x=>Number.isInteger(x)&&x>=0&&x<256)?hex(v.slice(0,3)):typeof v==='string'&&/^[\da-f]{6}$/i.test(v)?'#'+v:null
function parsePresets(obj){
if(!obj||typeof obj!=='object'||Array.isArray(obj))throw Error('Choose a WLED presets.json backup.')
let list=[]
for(let [id,e] of Object.entries(obj)){
if(!/^[1-9]\d{0,2}$/.test(id)||+id>250||!e||typeof e!=='object'||Array.isArray(e))continue
let segments=(Array.isArray(e.seg)?e.seg:[e.seg]).filter(s=>s&&typeof s==='object'&&s.stop!==0)
let s=segments.find(s=>s.on!==false)||segments[0]||{}
let colors=Array.isArray(s.col)?s.col.map(colorHex).filter(Boolean).slice(0,3):[]
let fx=Number.isInteger(s.fx)?s.fx:null
let index=looks.findIndex(l=>l[2]===fx),solid=fx===0&&colors.length&&!s.i
let name=typeof e.n==='string'&&e.n.trim()?e.n.slice(0,80):'Preset '+id
let supported=!e.playlist&&!s.i&&(index>=0||!!solid)
let kind=e.playlist?'Playlist':s.i?'Pixel data':solid?'Solid':index>=0?looks[index][3]:fx!==null?'Effect '+fx:'Controller command'
let limit=segments.length>1?' · First active segment':''
let speed=Number.isInteger(s.sx)?clamp(Math.round(s.sx/12.8)/10,.1,3):1
list.push({id:+id,name,index,solid:!!solid,supported,kind:kind+limit,speed,rev:!!s.rev,primary:colors[0],colors:fx===2&&colors.length>=2?colors.slice(0,2).map((c,i)=>({x:i,c})):null})
}
if(!list.length)throw Error('No WLED preset slots 1–250 found in this file.')
return list.sort((a,b)=>a.id-b.id)}
function wledShelf(){
let host=$('ledShelf')
host.innerHTML='<div class="ledpanel"><div class="line"><h3>WLED presets</h3><button class="bare" onclick="controllerDialog()">'+(liveUnit?'Controller':'Connect')+'</button></div><small>'+esc(sourceLabel)+'</small><div class="actions"><button class="secondary" onclick="loadBankFile()">Import presets.json</button><button class="secondary" onclick="nativeCommand()">Export effect</button>'+(bank.length?'<button class="bare" onclick="clearBank()">Clear</button>':'')+'</div><input id="bankFile" type="file" accept=".json,application/json" hidden><div id="bankNote" role="status" class="ledError"></div><div id="presetRows"></div><h3 class="bankTitle">Native effect previews</h3><div class="bank">'+looks.map((look,i)=>looks.findIndex(l=>l[2]===look[2])!==i?'':'<button onclick="nativeDemo('+i+')"><span>'+look[3]+'</span><small>FX '+look[2]+'</small></button>').join('')+'</div><small>Approximations on the shared canvas. WLED renders its own version on the strip.</small></div>'
$('bankNote').textContent=bankNote
if(bank.length)$('presetRows').innerHTML='<h3 class="bankTitle">'+bank.length+' preset'+(bank.length===1?'':'s')+'</h3><div class="bank">'+bank.map((p,i)=>'<button onclick="presetDetails('+i+')"><span>'+p.id+' · '+esc(p.name)+'</span><small>'+esc(p.kind)+'</small></button>').join('')+'</div>'
}
function nativeDemo(i){activate(i,false,{name:looks[i][3],speed:1,rev:false})}
function clearBank(){liveUnit=null;sourceLabel='No controller connected';bank=[];bankNote='';wledShelf()}
function loadBankFile(){
let file=$('bankFile');file.onchange=async()=>{
let f=file.files[0];if(!f)return
try{if(f.size>8*1024*1024)throw Error('Choose a backup smaller than 8 MB.')
let entries=parsePresets(JSON.parse(await f.text()))
bank=entries;liveUnit=null;sourceLabel=f.name+' · Local preview only';bankNote=''}
catch(e){bankNote=e instanceof SyntaxError?'Invalid JSON. Select a WLED preset backup.':e.message}
wledShelf()};file.click()}
function presetDetails(i){
let p=bank[i]
modal(p.name,'<p>Slot '+p.id+' · '+esc(p.kind)+'</p><p>'+(p.supported?'Preview a simplified version on the canvas. Custom palettes and segment geometry can differ.':'This preset requires WLED playback. There is no matching preview.')+'</p>'+(liveUnit?'<p>Activating this slot changes the lights on '+esc(liveUnit.name)+'.</p>':'<small>Imported files are read-only. Connect directly to a controller to activate its saved slots.</small>')+'<div class="actions">'+(p.supported?'<button class="secondary" onclick="loadPreset('+i+')">Preview</button>':'')+(liveUnit&&!workspace.preview?'<button class="primary" id="send" onclick="recall('+i+')">Activate slot '+p.id+'</button>':'')+'</div><div id="sent" role="status" class="ledError"></div>')}
function loadPreset(i){let p=bank[i];if(!p.supported)return
if(!p.solid){activate(p.index,false,p);return}
closeModal();change(()=>{state.motion=null;state.pal=-1;state.colors=[{c:p.primary,x:0},{c:p.primary,x:1}];state.native=p})}
function controllerAddress(input){
const val=input.trim().toLowerCase()
if(!/^(?:https?:\/\/)?[a-z0-9.-]+(?::\d+)?\/?$/.test(val))throw Error('Enter a local IPv4 address or a .local host name.')
let url=new URL(val.includes('://')?val:'http://'+val)
if(!/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(url.hostname)&&!url.hostname.endsWith('.local'))throw Error('Use a private IPv4 or .local address.')
if(!url.hostname.endsWith('.local')&&!/^\d+\.\d+\.\d+\.\d+$/.test(url.hostname))throw Error('Use a local device address.')
return url.origin}
async function requestWled(origin,path,body){
let response=await fetch(origin+path,{method:body?'POST':'GET',body:body?JSON.stringify(body):undefined,headers:body?{'Content-Type':'application/json'}:{},credentials:'omit',redirect:'error',cache:'no-store',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(6500)})
if(!response.ok)throw Error('WLED returned HTTP '+response.status)
return response.json()}
function controllerDialog(){
modal('WLED controller','<p>Load presets from a controller on this network. This step only reads its information and preset list.</p><form id="connectForm"><label class="field" for="localHost">Controller address</label><input id="localHost" type="text" autocapitalize="off" placeholder="192.168.1.50 or wled.local" required value="'+esc(liveUnit?.origin||'')+'"><p style="margin-top:14px">Some browsers block local requests from hosted pages. You can also import a presets.json backup.</p><div id="connectError" class="ledError" role="status"></div><div class="actions">'+(liveUnit?'<button type="button" class="secondary" onclick="clearBank();closeModal()">Disconnect</button>':'')+'<button class="primary" id="connectNow">Load presets</button></div></form>')
$('connectForm').onsubmit=async e=>{e.preventDefault();let b=$('connectNow'),err=$('connectError');b.disabled=true;err.textContent='Reading WLED…'
try{
let origin=controllerAddress($('localHost').value),info=await requestWled(origin,'/json/info')
if(!info?.leds||!info.ver||!info.mac)throw Error('No supported WLED controller identified.')
let raw=await requestWled(origin,'/presets.json'),list=Object.keys(raw).some(k=>+k>0)?parsePresets(raw):[]
if(!b.isConnected||!$('modal').open)return
liveUnit={origin,name:String(info.name||origin),mac:info.mac};sourceLabel=liveUnit.name+' · '+info.leds.count+' LEDs · '+origin
bank=list;bankNote=list.length?'':'No saved presets on this device.';closeModal();wledShelf()
}catch(e){err.textContent=e instanceof TypeError||e.name==='TimeoutError'?'Could not reach the controller. Check its address and browser LAN permissions, or import a backup.':e.message}
finally{b.disabled=false}}}
async function recall(i){
if(!liveUnit||workspace.preview)return
const d=liveUnit,p=bank[i],out=$('sent'),b=$('send');b.disabled=true
try{
let info=await requestWled(d.origin,'/json/info')
if(info.mac!==d.mac)throw Error('Controller changed. Reconnect before activating a preset.')
if(!b.isConnected||!$('modal').open)return
let r=await requestWled(d.origin,'/json/state',{ps:p.id})
if(!r.success)throw Error('No confirmation received.')
out.textContent='WLED accepted slot '+p.id+'.'
}catch(e){out.textContent='Activation not confirmed. '+e.message}
finally{b.disabled=false}}
function exportCommand(){
const m=state.motion,fx=m?looks[m.id][2]:0
let seg={id:0,on:true,fx,col:[rgb(state.colors[0].c),rgb(state.colors.at(-1).c),rgb(sample(.5))]}
if(m)Object.assign(seg,{sx:clamp(Math.round(m.speed*128),1,255),ix:128,pal:0,rev:!!m.reverse})
return {on:state.level>0,bri:clamp(Math.round(state.level*2.55),1,255),seg:[seg]}}
function nativeCommand(){
let cmd=exportCommand(),name=state.motion?looks[state.motion.id][3]:'Solid'
modal('Export WLED effect','<p>'+esc(name)+' · Segment 0 · FX '+cmd.seg[0].fx+'</p><p>In WLED, create a preset, uncheck Use current state and paste this into API command. Choose a free preset slot.</p><p>'+(state.motion?'This uses the nearest native effect. WLED handles timing and palettes. Room coordinates and custom animation paths stay in Studio.':'Solid uses the first color. A still gradient cannot be stored as this single effect.')+'</p><textarea id="jsonOut" readonly aria-label="WLED API command"></textarea><div class="actions"><button class="secondary" id="downloadCmd">Download JSON</button><button class="primary" id="copyCmd">Copy command</button></div>')
let text=JSON.stringify(cmd);$('jsonOut').value=text
$('copyCmd').onclick=async()=>{try{await navigator.clipboard.writeText(text);$('copyCmd').textContent='Copied'}catch{$('jsonOut').select();$('copyCmd').textContent='Select and copy'}}
$('downloadCmd').onclick=()=>{let link=document.createElement('a');link.href=URL.createObjectURL(new Blob([text],{type:'application/json'}));link.download='WLED-'+name.replaceAll(' ','-')+'-command.json';link.click();setTimeout(()=>URL.revokeObjectURL(link.href),2000)}}
// Older builds auto-saved their example on first paint. Match the original
// layout before rendering, ignoring only animation phase and reduced motion.
function untouchedExample(){
  if(state.group!=='Living room'||state.lights.length!==5||!state.motion)return false
  const ids=[0,1,13,3,4]
  if(ids.some(id=>profiles[id]||bindings[id]))return false
  const lights=ids.map(make)
  lights.forEach(initLight)
  const original={group:'Living room',lights,pal:-1,colors:effectStops(0),level:82,
    motion:{...optionsFor(0),paused:state.motion.paused,phase:state.motion.phase}}
  return JSON.stringify(original)===snapshot()
}
if(untouchedExample()){
  state.group='My layout'
  state.lights=[]
}
try{if(!workspaceStore.getItem('ledDraft2')){state.motion=optionsFor(0);state.motion.paused=reduceMotion;state.colors=effectStops(0);state.pal=-1}}catch{}
restoreEffect()
render()
