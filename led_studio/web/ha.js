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
// directory for legacy white/dimmer scene playback and for stable picker IDs.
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
  const shown=fixtureList().filter(visibleLight)
  connection=shown.length+(includeWhite?' found':' color')+' · '+shown.filter(d=>d.available).length+' available'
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
  elem('haLights').textContent=linked?'Manage lights':'Add lights'
  elem('haLights').disabled=!ready
  elem('linkIntro').hidden=!empty
  elem('introHint').textContent=!ready?'Finding lights…':found.length?
    (found.some(visibleLight)?'Choose lights and drag them into place. Known models are set up automatically.':'No color lights detected. Open Add lights to include tunable whites and dimmers.'):
    connection==='Offline'?'Discovery failed. Check Logs, then try again.':'No compatible lights found. Switch-only lights are hidden.'
  elem('linkFirst').textContent=found.length?'Add lights':'Refresh discovery'
  elem('linkFirst').disabled=!ready
  elem('linkFirst').onclick=found.length?imports:()=>scan(true)
  elem('oldExamples').hidden=!state.lights.some(l=>isDemo(l.id))
  elem('applyNow').hidden=page!=='Studio'||(!linked&&!workspace.preview)
  elem('applyNow').textContent=busy?'Applying…':workspace.preview?'Preview only · Setup':'Apply frame'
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
  lanMessage=lan.reason?.message||(lanLights.length?'':'No LAN replies. Check LAN Control in Govee Home.')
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
function addDiscovered(index){
  const device=fixtureList()[index]
  if(device?.available&&visibleLight(device))updateLayout([{device,checked:true}])
}
function imports(){
  if(lanScanning)return toast('Finding lights…')
  if(!workspace)return location.reload()
  const devices=fixtureList()
  const active=new Set(state.lights.map(l=>bindings[l.id]))
  const checked=new Set(active)
  modal('Add lights','<p>Choose the lights for this layout. Matched Govee lights use LAN automatically.</p><button class="bare" id="rescan">Refresh discovery</button>'+filterControl('pickerWhite')+'<input id="findLight" type="text" placeholder="Search name or entity" aria-label="Search lights"><div id="rows"></div><div class="actions"><button class="secondary" onclick="closeModal()">Cancel</button><button id="addSelected" class="primary">Update layout</button></div>')
  const list=elem('rows')
  function drawChoices(){
    const query=(elem('findLight').value||'').trim().toLowerCase()
    list.innerHTML=devices.map((d,i)=>{
      if(!visibleLight(d)||!(d.name+' '+d.entity+' '+(d.model||'')+' '+fixtureDescription(d)).toLowerCase().includes(query))return ''
      const selected=checked.has(d.entity)
      return '<label class="haLight"><input type="checkbox" value="'+i+'" '+(selected?'checked':d.available?'':'disabled')+'><span>'+esc(d.name)+'<small>'+esc(d.entity)+'</small><small>'+esc(fixtureDescription(d))+' · '+(!d.available?'Unavailable':d.on==null?'Found':d.on?'On':'Off')+'</small></span></label>'
    }).join('')||'<p>'+(query?'No matching lights.':devices.length?'No color lights found. Try including tunable whites and dimmers.':'No compatible lights found. Switch-only lights are hidden.')+'</p>'
    list.scrollTop=0
  }
  list.onchange=e=>{
    const box=e.target,key=devices[+box.value].entity
    if(box.checked)checked.add(key)
    else checked.delete(key)
  }
  elem('findLight').oninput=drawChoices
  const toggle=elem('pickerWhite')
  if(toggle)toggle.onchange=()=>{setWhiteFilter(toggle.checked);drawChoices()}
  drawChoices()
  elem('rescan').onclick=async()=>{closeModal();await scan(true);imports()}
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
  elem('stream').hidden=active||page!=='Studio'||workspace.preview||!state.lights.some(l=>bindings[l.id])
  elem('stream').disabled=busy||starting||lanScanning
  elem('applyNow').disabled=busy||active||starting||lanScanning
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
    const held=running.tracks.filter(t=>t.state==='overridden').length
    const total=running.tracks.length
    let time=running.duration?Math.max(0,running.duration-running.elapsed)+'s left':'Until stopped'
    elem('playing').textContent=running.stopping?'Finishing pending commands…':
      'Playing · '+(total-failed-held)+' of '+total+' lights · '+time+(held?' · '+held+' independent':'')+(failed?' · '+failed+' failed':'')+' · '+deliveryCounts()
  }
  const box=elem('playStats')
  if(box){
    box.textContent=playbackSummary()
    const buttons=elem('resumeLights')
    buttons.innerHTML=running.tracks.map((t,i)=>{
      if(!t.managed||!['playing','overridden'].includes(t.state)||running.stopping)return ''
      const label=t.state==='overridden'?'Resume ':'Release '
      return '<button class="secondary full" data-track="'+i+'">'+label+esc(lookup(t.entity)?.name||t.entity)+'</button>'
    }).join('')
    buttons.querySelectorAll('button').forEach(b=>b.onclick=async()=>{
      b.disabled=true
      const track=running.tracks[+b.dataset.track]
      const action=track.state==='overridden'?'resume':'release'
      if(await checkPlayback({action,entity:track.entity}))toast(action==='resume'?'Following the next room frame':'Released to manual control')
    })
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
    routeName(t.entity)+' · '+t.route+' · '+t.state+(t.last_error?' · Last error · '+t.last_error:'')+
    (t.state==='overridden'?' · '+(t.mode||'Manual')+(t.remaining!=null?' · '+t.remaining+'s left':t.rule?' · '+rejoinLabels[t.rule]:''):'')+'\n'+t.accepted+(localKey(t.entity)?' sent':' accepted')+' · '+t.failed+' errors · '+t.skipped+' skipped · '+t.unchanged+' unchanged\n'+
    t.hz+' updates/s · '+(t.latency_ms===null?'Waiting':t.latency_ms+(localKey(t.entity)?' ms last send':' ms last response'))).join('\n\n')
}
function showPlayback(){
  modal('Playback details','<p>Release lets one dashboard light run independently until you resume it. Status updates on its next frame. Rates count Home Assistant acceptances or local sends. Govee UDP delivery is unconfirmed. Stop ends updates and requests release of DreamView.</p><div id="resumeLights"></div><pre id="playStats"></pre><div class="actions"><button class="secondary" onclick="diagnostics()">Logs</button><button class="danger" id="stopDetails" onclick="closeModal();stopPlayback()">Stop playback</button></div>')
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
  const m=state.motion,phase=m.phase
  const targets=selections.map(({entity,interval_ms,i})=>({
    entity,interval_ms,level:Math.round(output(i).v),frames:[],
    ...(lookup(entity)?.dashboard?{dashboard:lookup(entity).dashboard,rejoin:roomRule(state.lights[i])}:{}),
    ...(localKey(entity)&&interval_ms<500?{dreamview:true,zones:state.lights[i].zones}:{})
  }))
  try{
    for(let j=0;j<256;j++){
      m.phase=shifted(phase+(m.reverse?-1:1)*j/256)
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
  }finally{m.phase=phase}
  return {action:'start',scene:state.sceneKey||'draft',targets,duration,period_ms:Math.round(8500/m.speed)}
}
function playbackDialog(){
  if(!workspace||busy||starting||lanScanning)return
  if(workspace.preview)return modal('Play on lights','<p>Preview only is enabled. To run a scene after closing the editor, turn off preview_only in the app configuration, save, restart and reopen. Lights still default to Skip.</p>')
  if(!state.motion)return modal('Play on lights','<p>Choose a motion palette or select Animate my palette first.</p>')
  let linked=outputLinks()
  if(!linked)return
  if(!linked.length)return imports()
  const rates=[[0,'Skip'],[500,'Every 0.5 s'],[1000,'Every 1 s'],[2000,'Every 2 s'],[5000,'Every 5 s'],[15000,'Every 15 s'],[30000,'Every 30 s']]
  const rows=linked.map((t,index)=>{
    const {l,entity,i}=t,d=lookup(entity)
    const choices=localKey(entity)&&l.zones>=2&&l.zones<=64?
      [rates[0],[200,'Animate zones · 5 fps'],[100,'Animate zones · 10 fps'],[50,'Animate zones · 20 fps'],...rates.slice(1)]:rates
    let reason=!d?.available?'Unavailable':!['rgb','white'].includes(d.mode)?'Power or dimming only':
      d.mode!==data[l.id].mode?'Device capabilities changed':!Math.round(output(i).v)?'Off in scene':
      l.color||l.k?'Fixed color · choose Follow palette':''
    if(!reason)t.mode=d.mode
    const path=localKey(entity)?setupSummary(l.id):'Home Assistant · '+entity
    const possible=!localKey(entity)&&t.zone==null&&siblingController(d)
    const indexLan=possible?lanLights.indexOf(possible):-1
    const review=indexLan>=0&&scanEntry(possible,fixtureList()).review===l.id
    return '<label class="rateRow"><span>'+esc(label(l))+(t.zone==null?'':' · Zone '+(t.zone+1))+'<small>'+esc(path)+'</small><small>'+
      (reason||((d.mode==='white'?'White':'Color')+(d.transition?' · Smooth transitions':'')+(d.dashboard?' · '+rejoinLabels[roomRule(l)]:'')))+'</small></span>'+
      (reason?'':'<select id="rate'+index+'" aria-label="Update interval for '+esc(entity)+'">'+
        choices.map(([v,n])=>'<option value="'+v+'">'+n+'</option>').join('')+'</select>')+'</label>'+
      (review?'<button type="button" class="secondary full reviewRoute" onclick="scanAction('+indexLan+')">Review possible LAN match · '+esc(possible.model)+'</button>':'')
  }).join('')
  const publishable=linked.filter(t=>t.mode==='rgb'&&t.zone==null&&lookup(t.entity)?.dashboard)
  const publishing=publishable.length?
    '<details id="dashboardEffects"><summary>Save a dashboard effect</summary>'+
    '<p>Choose one local light and its update interval above. Save this animation to its Effects menu without turning it on. Reusing a name replaces that effect.</p>'+
    '<label class="field" for="effectTitle">Effect name</label><input id="effectTitle" maxlength="48">'+
    '<button class="secondary" id="publishEffect" disabled>Save to dashboard</button><p id="publishStatus" role="status"></p></details>':''
  modal('Play on lights','<p><b>'+esc(currentTitle())+'</b> · Runs on your HA server, even when you close the app. Only selected lights will turn on.</p>'+
    '<p>Choose local lights or mapped zones. Leave cloud devices on Skip. Repeated commands may override manual controls and automations.</p>'+
    (linked.some(t=>localKey(t.entity))?'<p>Choose Animate zones to try experimental DreamView. Start at 5 fps. Timed intervals send one color to the entire light.</p>':'')+
    '<div id="rateList">'+rows+'</div>'+publishing+'<label for="runTime" class="field">Stop after</label>'+
    '<select id="runTime"><option value="30">30 seconds · Test</option><option value="300">5 minutes</option><option value="900">15 minutes</option><option value="3600">1 hour</option><option value="0">Run until stopped</option></select>'+
    '<p id="rateTotal" role="status"></p><div class="actions"><button class="secondary" onclick="closeModal()">Cancel</button><button class="primary" id="playNow">Start playback</button></div>')
  const selectedTracks=()=>linked.map((t,index)=>({...t,interval_ms:t.mode?+elem('rate'+index).value:0})).filter(t=>t.interval_ms)
  function budget(){
    const tracks=selectedTracks()
    const total=list=>list.reduce((sum,t)=>sum+1000/t.interval_ms,0)
    const rate=total(tracks.filter(t=>t.interval_ms>=500)),fps=total(tracks.filter(t=>t.interval_ms<500))
    elem('rateTotal').textContent=tracks.length?tracks.length+' of 8 lights · Up to '+Number(rate.toFixed(2))+' of 6 calls/s'+(fps?' · '+fps+' of 80 fps':''):'Select an update interval for at least one light.'
    if(publishing){
      const canSave=tracks.length===1&&publishable.some(t=>t.entity===tracks[0].entity)
      elem('publishEffect').disabled=!canSave||!elem('effectTitle').value.trim()
      elem('publishStatus').textContent=canSave?'Save to '+lookup(tracks[0].entity).dashboard:'Select exactly one dashboard light above.'
    }
    elem('playNow').disabled=!tracks.length||tracks.length>8||rate>6.000001||fps>80
  }
  if(publishing){
    const title=elem('effectTitle'),button=elem('publishEffect'),status=elem('publishStatus')
    title.value=currentTitle().slice(0,48)
    title.oninput=budget
    button.onclick=async()=>{
      const {targets,period_ms}=sampleCycle(selectedTracks(),0)
      button.disabled=true
      status.textContent='Saving…'
      try{
        const r=await api('publish',{target:targets[0],period_ms,name:title.value.trim()})
        status.textContent='Saved Studio · '+r.name+' in Effects on '+r.dashboard
      }catch(e){status.textContent=e.message;button.disabled=false}
    }
  }
  elem('rateList').onchange=budget
  budget()
  elem('playNow').onclick=async()=>{
    const payload=sampleCycle(selectedTracks(),+elem('runTime').value)
    if(latestError.startsWith('Playback'))reportError('')
    starting=true;closeModal();renderPlayback()
    try{if(await checkPlayback(payload))toast(running.active?'Playback started. Check the command count above.':'Playback ended. Check Details.')}
    finally{starting=false;renderPlayback()}
  }
}

function confirmFrame(){
  if(!workspace||busy||lanScanning)return
  if(workspace.preview)return modal('Preview only','<p>You can link lights and edit layouts without sending commands.</p><p>To control a light, open LED Studio’s Configuration tab in Home Assistant. Turn off preview_only, save, restart the app and reopen the editor.</p><p>Use Apply frame for a single change or Play on lights for an animation.</p>')
  const links=outputLinks()
  if(!links)return
  if(links.length>32)return modal('Too many outputs','<p>Apply frame supports up to 32 lights including mapped zones.</p>')
  const targets=links.map(({i,entity,zone})=>{
    const o=output(i,zone)
    return {entity,level:Math.round(o.v),rgb:rgb(o.c),kelvin:o.k||3500}
  })
  if(!targets.length)return imports()
  const effects=targets.map(t=>t.level&&!lookup(t.entity)?.dashboard?directory.find(d=>d.entity===t.entity)?.effects||[]:[])
  const native=effects.some(e=>e.length)
  modal('Apply one frame','<p>Send the captured frame once. Off lights and zero brightness will turn off. Demo lights are skipped. '+(native?'Choose a device effect to send its name instead of the frame color. Playback depends on the integration.':'Each linked entity gets one color.')+'</p><div id="review">'+targets.map((t,i)=>'<div class="line"><small>'+(links[i].zone==null?'':'Zone '+(links[i].zone+1)+' · ')+esc(routeName(t.entity))+'</small><strong style="color:'+hex(t.rgb)+'">'+(t.level?t.level+'%':'Off')+'</strong></div>'+(effects[i].length?'<select id="native'+i+'" aria-label="Device effect for '+esc(t.entity)+'"><option value="">Frame color</option>'+effects[i].map((v,j)=>'<option value="'+j+'">'+esc(v)+'</option>').join('')+'</select>':'')).join('')+'</div><div class="actions"><button class="secondary" onclick="closeModal()">Cancel</button><button id="sendNow" class="primary">Apply to '+targets.length+' light'+(targets.length===1?'':'s')+'</button></div>')
  elem('sendNow').onclick=async()=>{
    targets.forEach((t,i)=>{
      const val=elem('native'+i)?.value
      if(effects[i].length&&val)t.effect=effects[i][+val]
    })
    busy=true;closeModal();updateStatus()
    try{
      let r=await api('apply',{targets}),bad=r.results.filter(x=>x.error)
      const sent=r.results.filter(x=>x.sent).length
      modal('Output results','<p>'+ (targets.length-bad.length)+' of '+targets.length+' processed. '+r.results.filter(x=>x.accepted).length+' accepted by Home Assistant.'+(sent?' '+sent+' sent via Govee LAN. Delivery unconfirmed.':'')+'</p>'+bad.map(x=>'<p>'+esc(x.entity)+' · '+esc(x.error)+'</p>').join('')+'<button class="secondary full" onclick="diagnostics()">Open logs</button>')
    }catch(e){reportError('Apply failed. '+e.message)}
    finally{busy=false;updateStatus()}
  }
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
