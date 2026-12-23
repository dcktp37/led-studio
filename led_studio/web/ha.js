'use strict'
let workspace,bindings={},directory=[],connection='Connecting',dirty=false,saving=null
let conflict=false,saveQueue,latestError='',busy=false
const elem=id=>document.getElementById(id)
const workspaceStore={
  getItem(key){return workspace.data[key]??null},
  setItem(key,value){
    if(workspace.data[key]===value)return
    workspace.data[key]=value
    dirty=true
    clearTimeout(saveQueue)
    saveQueue=setTimeout(flushWorkspace,450)
  }
}
async function api(name,payload){
  let opts={cache:'no-store',headers:{'X-LED-Studio':'1'},signal:AbortSignal.timeout(name==='items'?40000:14000)}
  if(payload){opts.method='POST';opts.body=JSON.stringify(payload);opts.headers['Content-Type']='application/json'}
  let r=await fetch('./api/'+name,opts)
  if(!r.ok){
    let message='Ingress HTTP '+r.status
    try{message=(await r.json()).error||message}catch{}
    let err=Error(message);err.status=r.status;throw err
  }
  return r.json()
}
function reportError(msg){
  latestError=msg
  elem('errorBox').hidden=!msg
  elem('errorBox').textContent=msg
}
// Both discovery views share the same session filter. Keep the full eligible
// directory for saved white/dimmer lights and for stable picker IDs.
let includeWhite=false
function visibleLight(d){
  return d.mode==='rgb'||(includeWhite&&['dim','white'].includes(d.mode))
}
function capability(d){
  if(d.mode!=='rgb')return modeNames[d.mode]
  const formats=(d.color_modes||[]).map(m=>m.toUpperCase()).join(' / ')+ (d.model?' · '+d.model:'')
  return formats?'Color · '+formats:'Color and brightness'
}
function filterControl(id){
  if(!directory.some(d=>['white','dim'].includes(d.mode)))return ''
  return '<label class="otherModes"><input type="checkbox" id="'+id+'" '+(includeWhite?'checked':'')+'>Include tunable whites and dimmers</label>'
}
const ready=e=>!!e.lan||visibleLight(e.device)
function countLights(){
  const {entries,manual}=scanInventory()
  connection=entries.filter(ready).length+' ready · '+manual.filter(visibleLight).length+' manual'
}
function setWhiteFilter(enabled){
  includeWhite=enabled
  countLights()
  updateStatus()
  if(page==='Devices')manager()
  else if(page==='Studio')inspect()
}
function updateStatus(){
  if(!workspace)return
  const scanned=!lanScanning&&connection!=='Connecting',found=scanned?scanInventory():{entries:[],manual:[]}
  const empty=!state.lights.length&&!state.photo
  const status=conflict?'Save conflict':dirty?'Pending save':saving?'Saving…':connection
  elem('saved').textContent=status+' · '+state.lights.length+' in layout'
  elem('haLights').textContent=page==='Devices'?'Back to Studio':'Scan lights'
  elem('haLights').disabled=!scanned
  elem('linkIntro').hidden=!empty
  const single=editorMode==='effect'
  elem('introTitle').textContent=single?'Choose a light':'Choose your lights'
  elem('introHint').textContent=!scanned?'Finding lights…':
    found.entries.some(ready)?(single?'Pick the light this effect is for.':'Choose lights and drag them into place. Known models are set up automatically.'):
    found.entries.length?'No color lights are ready. Open Scan lights to include tunable whites and dimmers.':
    found.manual.length?'No lights are ready to use. Check their power, or choose one manually in Scan lights.':
    homeFound?'No compatible lights found. Switch-only lights are hidden.':'Discovery failed. Check Logs, then try again.'
  elem('linkFirst').textContent='Scan lights'
  elem('linkFirst').disabled=!scanned
  elem('linkFirst').onclick=imports
  renderPlayback()
}
async function flushWorkspace(){
  clearTimeout(saveQueue)
  if(conflict)return false
  if(saving){await saving;if(saving)return saving}
  if(!dirty)return true
  dirty=false
  saving=(async()=>{
    try{
      let saved=await api('workspace',{rev:workspace.rev,data:workspace.data})
      workspace.rev=saved.rev
      if(latestError.startsWith('Save failed'))reportError('')
      syncItems()
      return true
    }catch(e){
      dirty=true;conflict=e.status===409
      reportError('Save failed. '+e.message);return false
    }finally{saving=null;updateStatus()}
  })()
  updateStatus()
  return saving
}
window.addEventListener('pagehide',()=>{if(workspace&&dirty&&!saving&&!conflict)flushWorkspace()})
document.addEventListener('visibilitychange',()=>{if(document.hidden&&workspace&&typeof storeLayout==='function'){storeLayout();flushWorkspace()}})
let lanLights=[],lanScanning=false,lanMessage='',homeFound=false,scannedAt=0
function localKey(key){return typeof key==='string'&&key.startsWith('govee.')}
function routed(id){return profiles[id]?.lan||bindings[id]}
function lookup(key){return (localKey(key)?lanLights:directory).find(d=>d.entity===key)}
function routeName(key){
  if(!localKey(key))return key
  const d=lookup(key)
  return d?d.name+' · '+d.ip:'Govee LAN · '+key.slice(-6)+' · Scan again'
}
async function scan(refresh=false){
  if(lanScanning)return
  lanScanning=true
  updateStatus()
  if(page==='Devices')manager()
  // Discovery is read-only, including in preview mode. Either service can work alone.
  const [home,lan]=await Promise.allSettled([api('lights'),api('govee',{refresh:refresh===true})])
  homeFound=home.status==='fulfilled'
  directory=home.value||[]
  lanLights=lan.value||[]
  lanMessage=lan.reason?.message||''
  lanScanning=false
  scannedAt=Date.now()
  reconcileFixtures()
  countLights()
  if(home.status==='rejected')reportError('Discovery failed. '+home.reason.message+' · Home Assistant lights unavailable.')
  else if(latestError.startsWith('Discovery'))reportError('')
  render()
  syncItems()
}
function imports(){
  if(!workspace)return location.reload()
  if(page==='Devices')return go('Studio')
  go('Devices')
  scan(true)
}
function manualPicker(){
  if(lanScanning)return toast('Finding lights…')
  const devices=scanInventory().manual
  const active=new Set(state.lights.map(l=>bindings[l.id]))
  const checked=new Set(active)
  const single=editorMode==='effect'
  modal('Choose manually','<p>Lights that the scan could not confirm, or that would control the same light twice. '+(single?'Choose one light.':'Choose only one route per physical light.')+' Unavailable entities cannot be added.</p><button class="bare" id="rescan">Refresh discovery</button>'+filterControl('pickerWhite')+'<input id="findLight" type="text" placeholder="Search name or entity" aria-label="Search lights"><div id="rows"></div><div class="actions"><button class="secondary" onclick="closeModal()">Cancel</button><button id="addSelected" class="primary">'+(single?'Use this light':'Update layout')+'</button></div>')
  const list=elem('rows')
  function drawChoices(){
    const query=(elem('findLight').value||'').trim().toLowerCase()
    list.innerHTML=devices.map((d,i)=>{
      if(!visibleLight(d)||!(d.name+' '+d.entity+' '+(d.model||'')+' '+fixtureDescription(d)).toLowerCase().includes(query))return ''
      const selected=checked.has(d.entity),reason=d.available?manualReason(d):duplicateReason(d)
      return '<label class="haLight"><input type="checkbox" value="'+i+'" '+(selected?'checked':d.available?'':'disabled')+'><span>'+esc(d.name)+'<small>'+esc(d.entity)+'</small><small>'+esc(fixtureDescription(d))+' · '+(!d.available?'Unavailable':d.on==null?'Found':d.on?'On':'Off')+'</small>'+(reason?'<small>'+esc(reason)+'</small>':'')+'</span></label>'
    }).join('')||'<p>'+(query?'No matching lights.':devices.length?'No color lights found. Try including tunable whites and dimmers.':'No other compatible Home Assistant entities.')+'</p>'
    list.scrollTop=0
  }
  list.onchange=e=>{
    const box=e.target,key=devices[+box.value].entity
    if(box.checked&&single){
      checked.clear()
      for(const other of list.querySelectorAll('input'))other.checked=other===box
    }
    if(box.checked)checked.add(key)
    else checked.delete(key)
  }
  elem('findLight').oninput=drawChoices
  const toggle=elem('pickerWhite')
  if(toggle)toggle.onchange=()=>{setWhiteFilter(toggle.checked);drawChoices()}
  drawChoices()
  elem('rescan').onclick=()=>{closeModal();scan(true)}
  elem('addSelected').onclick=()=>{
    const changes=devices.filter(d=>checked.has(d.entity)!==active.has(d.entity))
    updateLayout(changes.map(device=>({device,checked:checked.has(device.entity)})))
  }
}
function updateLayout(choices){
  if(!choices.length)return closeModal()
  record()
  const ids=new Map(Object.entries(bindings).map(([id,key])=>[key,+id]))
  const removed=new Set(choices.filter(c=>!c.checked).map(c=>c.device.entity))
  state.lights=state.lights.filter(l=>!removed.has(bindings[l.id]))
  const added=[]
  for(const {device:d,checked} of choices){
    if(!checked||!['rgb','white','dim'].includes(d.mode))continue
    let id=ids.get(d.entity)
    if(id===undefined){
      id=addModel()
      bindings[id]=d.entity
      ids.set(d.entity,id)
      const kind='point'
      let p={...profileFor(id),name:d.name,mode:d.mode,kind,leds:null,zones:defaultSamples(kind)}
      profiles[id]=p;routes[id]='Home Assistant';useProfile(id,p);autoProfile(id,d)
    }
    if(!state.lights.some(l=>l.id===id)){
      const l=make(id)
      state.lights.push(l)
      added.push(l)
    }
  }
  if(editorMode==='effect'&&added.length){
    added.splice(0,added.length-1)
    state.lights=[...added]
  }
  state.group='My layout'
  const total=state.lights.length
  const columns=Math.max(1,Math.ceil(Math.sqrt(total*1.4)))
  const rows=Math.ceil(total/columns)
  for(const [j,l] of added.entries()){
    const i=total-added.length+j
    initLight(l,i)
    const row=Math.floor(i/columns)
    const count=Math.min(columns,total-row*columns)
    const x=(i%columns+.5)/count,y=(row+.5)/rows
    const mid=center(l.path)
    l.path=translate(l.path,x-mid[0],y-mid[1])
    // When adding a single fixture, avoid covering an existing central light.
    const occupied=state.lights.slice(0,i).map(v=>center(v.path))
    if(occupied.some(p=>dist(p,center(l.path))<.12)){
      const sites=[[.2,.25],[.8,.25],[.2,.75],[.8,.75],[.5,.25],[.5,.75],[.2,.5],[.8,.5]]
      const site=sites.find(q=>occupied.every(p=>dist(p,q)>.15))
      const c=center(l.path)
      if(site)l.path=translate(l.path,site[0]-c[0],site[1]-c[1])
    }
  }
  if(added.length===1)selected=added[0].id
  workspaceStore.setItem('bindings',JSON.stringify(bindings))
  workspaceStore.setItem('deviceProfilesV1',JSON.stringify(profiles))
  persist();closeModal();storeLayout();go('Studio');flushWorkspace()
}
async function diagnostics(){
  if(!workspace)return location.reload()
  modal('LED Studio logs','<p id="stats">Loading…</p><pre id="logLines"></pre><div class="actions"><button class="secondary" onclick="diagnostics()">Refresh</button><button id="copyLogs" class="primary">Copy logs</button></div>')
  const stats=elem('stats'),log=elem('logLines')
  try{
    let r=await api('logs')
    stats.textContent='v'+r.version+' · '+r.level+' · '+(r.preview?'Preview only':'Output enabled')+' · '+r.uptime+' s uptime · '+r.lights+' lights · '+(r.discovery||'No scan')
    log.textContent=playbackSummary()+'\n\n'+(r.events.map(e=>e.time+' '+e.level+' '+e.event+' '+Object.entries(e).filter(([k])=>!['time','level','event'].includes(k)).map(([k,v])=>k+'='+v).join(' ')).join('\n')||'No entries at this log level.')
    log.scrollTop=log.scrollHeight
    if(!elem('copyLogs'))return
    elem('copyLogs').onclick=async e=>{try{await navigator.clipboard.writeText(stats.textContent+'\n'+log.textContent);e.target.textContent='Copied'}catch{let range=document.createRange();range.selectNodeContents(log);window.getSelection().removeAllRanges();window.getSelection().addRange(range)}}
  }catch(e){stats.textContent=e.message}
}
// What the app is playing. It keeps going when this page is closed.
let running={active:[],tracks:[],items:null,companion:null}
// Find when the open design started, on this browser's clock.
function followPlayback(){
  const run=running.active.find(run=>run.id===designId())
  if(!run){beat=null;return}
  // The answer that took the least time on the network is the most accurate.
  const start=performance.now()-run.elapsed*1000
  const same=beat?.id===run.id&&Math.abs(beat.start-start)<1000
  beat={id:run.id,period:run.period_ms,start:same?Math.min(beat.start,start):start}
}
let playbackRequest=0,monitorTimer,starting=false
const isPlaying=id=>running.active.some(run=>run.id===id)
const plural=(n,word)=>n+' '+word+(n===1?'':'s')
function renderPlayback(){
  const active=running.active,restoring=running.tracks.filter(t=>t.state==='restoring')
  const stream=elem('stream')
  stream.hidden=page!=='Studio'||!state.lights.length
  stream.disabled=busy||starting||lanScanning
  stream.textContent=starting?'Starting…':workspace.preview?'Preview only · Setup':
    isPlaying(designId())?'Update lights':editorMode==='room'?'Play room':'Turn on'
  const box=elem('playStatus')
  box.hidden=!active.length&&!restoring.length
  const rows=active.map((run,i)=>
    '<div class="playRow"><button class="playing" onclick="showPlayback()"><span><b>'+esc(run.name)+'</b> · '+esc(runSummary(run))+'</span></button>'+
    '<button class="danger" onclick="stopPlayback(running.active['+i+'].id)">Stop</button></div>').join('')+
    (restoring.length?'<div class="playRow"><button class="playing waiting" onclick="showPlayback()">Putting '+plural(restoring.length,'light')+' back…</button></div>':'')
  if(box.shown!==rows)box.innerHTML=box.shown=rows
  for(const button of document.querySelectorAll('.lanTest')){
    const lan=lanLights[+button.dataset.index]
    button.disabled=!lan||lanPlaying(lan)||busy||starting||lanScanning
  }
  for(const button of document.querySelectorAll('[data-play]')){
    const id=button.dataset.play,on=isPlaying(id)
    button.hidden=!on&&!running.items?.[id]
    button.disabled=starting
    button.textContent=on?'Stop':'Play'
  }
  const details=elem('playStats')
  if(details)details.textContent=playbackSummary()
  if(page==='Studio')modeHint()
}
function runSummary(run){
  const failing=running.tracks.filter(t=>t.item===run.id&&t.state==='retrying').length
  // A light effect waits while a room is using its light.
  const taken=run.kind==='effect'&&running.active.some(r=>r.kind==='room'&&run.lights.every(key=>r.lights.includes(key)))
  const device=run.kind==='effect'&&data.find(d=>bindings[d.id]&&routed(d.id)===run.lights[0])
  return taken?'waiting for the room':(device?'on for '+device.name:'playing on '+plural(run.lights.length,'light'))+
    (failing?' · '+failing+' not responding':'')
}
function playbackSummary(){
  if(!running.tracks.length)return 'Nothing is playing.'
  const states={starting:'Starting',playing:'Playing',retrying:'Not responding, trying again',restoring:'Putting back'}
  return running.tracks.map(t=>{
    const name=running.active.find(run=>run.id===t.item)?.name
    return routeName(t.entity)+' · '+t.route+'\n'+states[t.state]+(name&&t.state==='playing'?' · '+name:'')+(t.last_error?' · '+t.last_error:'')+'\n'+
      t.accepted+(localKey(t.entity)?' sent':' accepted')+' · '+t.failed+' errors · '+t.hz+' updates/s'+(t.latency_ms===null?'':' · '+t.latency_ms+' ms')
  }).join('\n\n')
}
function showPlayback(){
  modal('Playback details','<p>Home Assistant confirms each command. Govee LAN lights do not, so those only count as sent.</p><pre id="playStats"></pre><div class="actions"><button class="secondary" onclick="diagnostics()">Logs</button><button class="primary" onclick="closeModal()">Done</button></div>')
  renderPlayback()
}
function scheduleStatus(){
  clearTimeout(monitorTimer)
  if(!document.hidden)monitorTimer=setTimeout(()=>checkPlayback(),
    running.tracks.some(t=>t.state==='restoring')?800:running.tracks.length?2500:15000)
}
// Only the answer to the latest request counts.
async function checkPlayback(body,route='playback'){
  const id=++playbackRequest
  clearTimeout(monitorTimer)
  try{
    const result=await api(route,body)
    if(id===playbackRequest){
      if(body)beat=null
      running=result
      followPlayback()
      if(latestError.startsWith('Playback'))reportError('')
      renderPlayback()
    }
    return true
  }catch(e){
    if(route==='items')throw e
    if(body||id===playbackRequest)reportError('Playback '+(body?.action||'status')+' failed. '+e.message+' · Check Logs or reopen the app.')
    return false
  }finally{if(id===playbackRequest)scheduleStatus()}
}
function stopPlayback(id){return checkPlayback({action:'stop',id})}
async function startStudio(){
  try{
    workspace=await api('workspace')
    bindings=JSON.parse(workspace.data.bindings||'{}')
    for(let name of ['library','models','studio','layout','devices','effects','spatial','fixtures','dashboard','wled']){
      await new Promise((resolve,reject)=>{
        let script=document.createElement('script')
        script.onload=resolve;script.onerror=()=>reject(Error('Could not load '+name))
        script.src='./'+name+'.js';document.body.append(script)
      })
    }
    // Observe only after the first render has initialized all device paths and effects.
    new ResizeObserver(fit).observe(stage)
    await Promise.all([scan(),checkPlayback()])
    syncItems()
    document.addEventListener('visibilitychange',()=>{if(!document.hidden&&!starting)checkPlayback()})
  }catch(e){reportError('LED Studio could not start. '+e.message+' · Reload the app or check the Supervisor log.')}
}
startStudio()
