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
  let opts={cache:'no-store',headers:{'X-LED-Studio':'1'},signal:AbortSignal.timeout(name==='apply'?250000:14000)}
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
function countLights(){
  const {entries,manual}=scanInventory()
  connection=entries.filter(e=>e.lan||visibleLight(e.device)).length+' scanned · '+manual.filter(visibleLight).length+' manual'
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
  const linked=state.lights.filter(l=>bindings[l.id]).length
  const ready=!lanScanning&&connection!=='Connecting',found=ready?fixtureList():[]
  const empty=!state.lights.length&&!state.photo
  const status=conflict?'Save conflict':dirty?'Pending save':saving?'Saving…':connection
  elem('saved').textContent=status+' · '+linked+' linked here'
  elem('haLights').textContent=page==='Devices'?'Back to Studio':'Scan lights'
  elem('haLights').disabled=!ready
  elem('linkIntro').hidden=!empty
  const single=editorMode==='effect'
  elem('introTitle').textContent=single?'Choose a light':'Choose your lights'
  elem('introHint').textContent=!ready?'Finding lights…':found.length?
    (found.some(visibleLight)?(single?'Pick the light this effect is for.':'Choose lights and drag them into place. Known models are set up automatically.'):'No color lights detected. Open Scan lights to include tunable whites and dimmers.'):
    connection==='Offline'?'Discovery failed. Check Logs, then try again.':'No compatible lights found. Switch-only lights are hidden.'
  elem('linkFirst').textContent='Scan lights'
  elem('linkFirst').disabled=!ready
  elem('linkFirst').onclick=imports
  elem('oldExamples').hidden=!state.lights.some(l=>isDemo(l.id))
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
let lanLights=[],lanScanning=false,lanMessage=''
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
  directory=home.value||[]
  lanLights=lan.value||[]
  lanMessage=lan.reason?.message||''
  lanScanning=false
  reconcileFixtures()
  countLights()
  if(home.status==='rejected')reportError('Discovery failed. '+home.reason.message+' · Home Assistant lights unavailable.')
  else if(latestError.startsWith('Discovery'))reportError('')
  render()
}
function removeExamples(){
  change(()=>{
    state.lights=state.lights.filter(l=>!isDemo(l.id))
    state.group='My layout'
  })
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
  modal('Choose manually','<p>Home Assistant entities missing from the scan. '+(single?'Choose one light.':'Choose only one route per physical light.')+' Unavailable entities cannot be added.</p><button class="bare" id="rescan">Refresh discovery</button>'+filterControl('pickerWhite')+'<input id="findLight" type="text" placeholder="Search name or entity" aria-label="Search lights"><div id="rows"></div><div class="actions"><button class="secondary" onclick="closeModal()">Cancel</button><button id="addSelected" class="primary">'+(single?'Use this light':'Update layout')+'</button></div>')
  const list=elem('rows')
  function drawChoices(){
    const query=(elem('findLight').value||'').trim().toLowerCase()
    list.innerHTML=devices.map((d,i)=>{
      if(!visibleLight(d)||!(d.name+' '+d.entity+' '+(d.model||'')+' '+fixtureDescription(d)).toLowerCase().includes(query))return ''
      const selected=checked.has(d.entity)
      return '<label class="haLight"><input type="checkbox" value="'+i+'" '+(selected?'checked':d.available?'':'disabled')+'><span>'+esc(d.name)+'<small>'+esc(d.entity)+'</small><small>'+esc(fixtureDescription(d))+' · '+(!d.available?'Unavailable':d.on==null?'Found':d.on?'On':'Off')+'</small></span></label>'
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
      id=addModel(d.mode==='white'?2:1)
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
let running={active:false,tracks:[]}, playbackRequest=0, monitorTimer, starting=false
function renderPlayback(){
  const active=running.active
  elem('stream').hidden=active||page!=='Studio'||!state.lights.some(l=>bindings[l.id])
  elem('stream').disabled=busy||starting||lanScanning
  elem('stream').textContent=starting?'Starting…':workspace.preview?'Preview only · Setup':editorMode==='room'?'Play room':'Try on light'
  elem('playStatus').hidden=!active
  elem('stopStream').disabled=running.stopping
  const tests=document.querySelectorAll('.lanTest')
  for(const button of tests)button.disabled=active||busy||starting||lanScanning
  const last=elem('lastRun')
  last.hidden=active||!running.tracks.length||page!=='Studio'
  if(!last.hidden)last.textContent='Last playback · '+deliveryCounts()+' · Details'
  const stop=elem('stopDetails')
  if(stop)stop.hidden=!active
  if(active){
    const failed=running.tracks.filter(t=>t.state==='failed').length
    const total=running.tracks.length
    const time=running.duration?Math.max(0,running.duration-running.elapsed)+'s left · ':''
    elem('playing').textContent=running.stopping?'Finishing pending commands…':
      'Playing · '+(total-failed)+' of '+total+' lights · '+time+(failed?failed+' failed · ':'')+deliveryCounts()
  }
  const box=elem('playStats')
  if(box){
    box.textContent=playbackSummary()
  }
}
function deliveryCounts(){
  let ha=0,lan=0,errors=0
  for(const t of running.tracks){
    if(localKey(t.entity))lan+=t.accepted
    else ha+=t.accepted
    errors+=t.failed
  }
  return [ha&&ha+' accepted by HA',lan&&lan+' sent over LAN',errors&&errors+' errors'].filter(Boolean).join(' · ')||'No commands yet'
}
function playbackSummary(){
  if(!running.tracks.length)return 'No playback yet.'
  return (running.active?'Current run':'Last run')+' · '+running.elapsed+'s\n'+running.tracks.map(t=>
    routeName(t.entity)+' · '+t.route+' · '+t.state+(t.last_error?' · Last error · '+t.last_error:'')+'\n'+t.accepted+(localKey(t.entity)?' sent':' accepted')+' · '+t.failed+' errors · '+t.skipped+' skipped · '+t.unchanged+' unchanged\n'+
    t.hz+' updates/s · '+(t.latency_ms===null?'Waiting':t.latency_ms+(localKey(t.entity)?' ms last send':' ms last response'))).join('\n\n')+
    (skippedLights.length?'\n\nSkipped\n'+skippedLights.join('\n'):'')
}
function showPlayback(){
  modal('Playback details','<p>Rates count Home Assistant acceptances or local sends. Govee UDP delivery is unconfirmed. Stop ends updates and requests release of DreamView.</p><pre id="playStats"></pre><div class="actions"><button class="secondary" onclick="diagnostics()">Logs</button><button class="danger" id="stopDetails" onclick="closeModal();stopPlayback()">Stop</button></div>')
  renderPlayback()
}
function scheduleStatus(){
  clearTimeout(monitorTimer)
  if(!document.hidden)monitorTimer=setTimeout(()=>checkPlayback(),running.active?2500:15000)
}
async function checkPlayback(body){
  const id=++playbackRequest
  clearTimeout(monitorTimer)
  try{
    const result=await api('playback',body)
    if(id!==playbackRequest)return
    let ended=running.active&&!result.active
    running=result
    if(latestError.startsWith('Playback status'))reportError('')
    if(ended)toast(result.tracks.some(t=>t.state==='failed')?'Playback ended with errors. See Logs.':'Playback stopped')
    renderPlayback()
    return true
  }catch(e){
    if(id===playbackRequest){
      reportError('Playback '+(body?.action||'status')+' failed. '+e.message+' · Check Logs or reopen the app.')
      if(body)setTimeout(()=>checkPlayback(),1500)
    }
    return false
  }finally{if(id===playbackRequest)scheduleStatus()}
}
function stopPlayback(){return checkPlayback({action:'stop'})}
function sampleCycle(selections,duration){
  const m=state.motion,phase=m?.phase
  const targets=selections.map(({entity,interval_ms,i})=>({
    entity,interval_ms,level:Math.round(output(i).v),frames:[],
    ...(localKey(entity)&&interval_ms<500?{dreamview:true,zones:state.lights[i].zones}:{})
  }))
  try{
    for(let j=0;j<256;j++){
      if(m)m.phase=shifted(phase+(m.reverse?-1:1)*j/256)
      selections.forEach(({i,mode,zone},k)=>{
        if(targets[k].dreamview){
          const map=lightMap(state.lights[i],i)
          targets[k].frames.push(Array.from({length:targets[k].zones},(_,z)=>rgb(map.color(z))))
          return
        }
        const o=output(i,zone)
        targets[k].frames.push(mode==='white'?o.k:rgb(o.c))
      })
    }
  }finally{if(m)m.phase=phase}
  return {action:'start',targets,duration,period_ms:m?Math.round(8500/m.speed):8500}
}
async function startStudio(){
  try{
    workspace=await api('workspace')
    bindings=JSON.parse(workspace.data.bindings||'{}')
    for(let name of ['studio','layout','devices','effects','spatial','fixtures','dashboard','wled']){
      await new Promise((resolve,reject)=>{
        let script=document.createElement('script')
        script.onload=resolve;script.onerror=()=>reject(Error('Could not load '+name))
        script.src='./'+name+'.js';document.body.append(script)
      })
    }
    // Observe only after the first render has initialized all device paths and effects.
    new ResizeObserver(fit).observe(stage)
    await Promise.all([scan(),checkPlayback()])
    document.addEventListener('visibilitychange',()=>{if(!document.hidden&&!starting)checkPlayback()})
  }catch(e){reportError('LED Studio could not start. '+e.message+' · Reload the app or check the Supervisor log.')}
}
startStudio()
