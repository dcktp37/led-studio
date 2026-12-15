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
function updateStatus(){
  if(!workspace)return
  elem('saved').textContent=conflict?'Save conflict':dirty?'Pending save':saving?'Saving…':connection
  elem('haLights').textContent='Home Assistant lights'+(directory.length?' · '+directory.length:'')
  elem('applyNow').hidden=typeof page!=='undefined'&&page!=='Studio'
  elem('applyNow').textContent=busy?'Applying…':workspace.preview?'Preview only':'Apply frame'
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
async function scan(){
  try{
    directory=await api('lights')
    connection=directory.length+' found · '+directory.filter(d=>d.available).length+' available'
    if(latestError.startsWith('Discovery'))reportError('')
  }catch(e){directory=[];connection='Offline';reportError('Discovery failed. '+e.message+' · Open Logs for details.')}
  updateStatus()
}
function imports(){
  if(!workspace)return location.reload()
  modal('Home Assistant lights','<p>Check one entity per physical light. If multiple integrations expose it, choose one. Checked lights join the current layout. Unchecking one removes it from this layout.</p><button class="secondary full" id="rescan">Refresh discovery</button><input id="findLight" type="text" placeholder="Search name or entity" aria-label="Search lights"><div id="rows"></div><div class="actions"><button class="secondary" onclick="closeModal()">Cancel</button><button id="addSelected" class="primary">Update layout</button></div>')
  let ids=new Map(Object.entries(bindings).map(([id,key])=>[key,+id]))
  elem('rows').innerHTML=directory.map((d,i)=>{
    let checked=state.lights.some(l=>ids.get(d.entity)===l.id)
    return '<label class="haLight"><input type="checkbox" value="'+i+'" '+(checked?'checked':'')+'><span>'+esc(d.name)+'<small>'+esc(d.entity)+'</small><small>'+modeNames[d.mode]+' · '+(!d.available?'Unavailable':d.on?'On':'Off')+'</small></span></label>'
  }).join('')||'<p>No lights returned. Check the app logs and refresh.</p>'
  elem('findLight').oninput=e=>{for(let row of elem('rows').children)row.hidden=!row.textContent.toLowerCase().includes(e.target.value.toLowerCase())}
  elem('rescan').onclick=async()=>{closeModal();await scan();imports()}
  elem('addSelected').onclick=()=>{
    let boxes=Array.from(elem('rows').querySelectorAll('input'))
    if(!boxes.length)return closeModal()
    record()
    for(let box of boxes){
      let d=directory[+box.value],id=ids.get(d.entity)
      if(!box.checked){if(id!==undefined)state.lights=state.lights.filter(l=>l.id!==id);continue}
      if(id===undefined){
        id=addModel(d.mode==='white'?2:1)
        bindings[id]=d.entity
        let p={...profileFor(id),name:d.name,mode:d.mode,kind:'point',leds:null,zones:1}
        profiles[id]=p;routes[id]='Home Assistant';useProfile(id,p)
      }
      if(!state.lights.some(l=>l.id===id)){
        let l=make(id);initLight(l,state.lights.length);state.lights.push(l)
        let j=state.lights.filter(f=>bindings[f.id]).length-1
        let pt=[.17+(j%3)*.33,.19+(Math.floor(j/3)%4)*.205],mid=center(l.path)
        l.path=translate(l.path,pt[0]-mid[0],pt[1]-mid[1])
      }
    }
    state.group='My layout'
    workspaceStore.setItem('bindings',JSON.stringify(bindings))
    workspaceStore.setItem('deviceProfilesV1',JSON.stringify(profiles))
    persist();closeModal();storeLayout();go('Studio');flushWorkspace()
  }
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
  elem('stream').hidden=active||page!=='Studio'
  elem('stream').disabled=busy||starting
  elem('applyNow').disabled=busy||active||starting
  elem('playStatus').hidden=!active
  elem('stopStream').disabled=running.stopping
  if(active){
    const failed=running.tracks.filter(t=>t.state==='failed').length
    const total=running.tracks.length
    let time=running.duration?Math.max(0,running.duration-running.elapsed)+'s left':'Until stopped'
    elem('playing').textContent=running.stopping?'Finishing pending commands…':
      'Playing · '+(total-failed)+' of '+total+' lights · '+time+(failed?' · '+failed+' failed':'')
  }
  const box=elem('playStats')
  if(box)box.textContent=playbackSummary()
}
function playbackSummary(){
  if(!running.tracks.length)return 'No playback yet.'
  return (running.active?'Current run':'Last run')+' · '+running.elapsed+'s\n'+running.tracks.map(t=>
    t.entity+' · '+t.state+'\n'+t.accepted+' accepted · '+t.failed+' errors · '+t.skipped+' skipped · '+t.unchanged+' unchanged\n'+
    t.hz+' calls/s · '+(t.latency_ms===null?'Waiting for response':t.latency_ms+' ms last response')).join('\n\n')
}
function showPlayback(){
  modal('Playback details','<p>Rates reflect commands accepted by Home Assistant. Stop ends updates and leaves lights at the last color.</p><pre id="playStats"></pre><div class="actions"><button class="secondary" onclick="diagnostics()">Logs</button><button class="danger" onclick="closeModal();stopPlayback()">Stop playback</button></div>')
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
    entity,interval_ms,level:Math.round(output(i).v),frames:[]
  }))
  try{
    for(let j=0;j<256;j++){
      m.phase=shifted(phase+(m.reverse?-1:1)*j/256)
      selections.forEach(({i,mode},k)=>{
        const o=output(i)
        targets[k].frames.push(mode==='white'?o.k:rgb(o.c))
      })
    }
  }finally{m.phase=phase}
  return {action:'start',targets,duration,period_ms:Math.round(8500/m.speed)}
}
function playbackDialog(){
  if(!workspace||busy||starting)return
  if(workspace.preview)return modal('Play on lights','<p>Preview only is enabled. To run a scene after closing the editor, turn off preview_only in the app configuration, save, restart and reopen. Lights still default to Skip.</p>')
  if(!state.motion)return modal('Play on lights','<p>Choose a motion palette or select Animate my palette first.</p>')
  let linked=state.lights.map((l,i)=>({i,l,entity:bindings[l.id]})).filter(t=>t.entity)
  if(!linked.length)return imports()
  const rates=[[0,'Skip'],[500,'Every 0.5 s'],[1000,'Every 1 s'],[2000,'Every 2 s'],[5000,'Every 5 s'],[15000,'Every 15 s'],[30000,'Every 30 s']]
  const rows=linked.map(t=>{
    const {l,entity,i}=t,d=directory.find(x=>x.entity===entity)
    let reason=!d?.available?'Unavailable':!['rgb','white'].includes(d.mode)?'Power or dimming only':
      d.mode!==data[l.id].mode?'Device capabilities changed':!Math.round(output(i).v)?'Off in scene':
      l.color||l.k?'Fixed color · choose Follow palette':''
    if(!reason)t.mode=d.mode
    return '<label class="rateRow"><span>'+esc(label(l))+'<small>'+esc(entity)+'</small><small>'+
      (reason||((d.mode==='white'?'White':'Color')+(d.transition?' · Smooth transitions':'')))+'</small></span>'+
      (reason?'':'<select id="rate'+i+'" aria-label="Update interval for '+esc(entity)+'">'+
        rates.map(([v,n])=>'<option value="'+v+'">'+n+'</option>').join('')+'</select>')+'</label>'
  }).join('')
  modal('Play on lights','<p><b>'+esc(currentTitle())+'</b> · Runs on your HA server, even when you close the app. Only selected lights will turn on.</p>'+
    '<p>Choose one local entity per fixture. Leave cloud devices on Skip. Repeated commands may override manual controls and automations.</p>'+
    '<div id="rateList">'+rows+'</div><label for="runTime" class="field">Stop after</label>'+
    '<select id="runTime"><option value="30">30 seconds · Test</option><option value="300">5 minutes</option><option value="900">15 minutes</option><option value="3600">1 hour</option><option value="0">Run until stopped</option></select>'+
    '<p id="rateTotal" role="status"></p><div class="actions"><button class="secondary" onclick="closeModal()">Cancel</button><button class="primary" id="playNow">Start playback</button></div>')
  const selectedTracks=()=>linked.filter(t=>t.mode).map(t=>({...t,interval_ms:+elem('rate'+t.i).value})).filter(t=>t.interval_ms)
  function budget(){
    const tracks=selectedTracks(),rate=tracks.reduce((sum,t)=>sum+1000/t.interval_ms,0)
    elem('rateTotal').textContent=tracks.length?tracks.length+' of 8 lights · Up to '+Number(rate.toFixed(2))+' of 6 calls/s':'Select an update interval for at least one light.'
    elem('playNow').disabled=!tracks.length||tracks.length>8||rate>6.000001
  }
  elem('rateList').onchange=budget
  budget()
  elem('playNow').onclick=async()=>{
    const payload=sampleCycle(selectedTracks(),+elem('runTime').value)
    if(latestError.startsWith('Playback'))reportError('')
    starting=true;closeModal();renderPlayback()
    try{if(await checkPlayback(payload))toast('Playback started on Home Assistant')}
    finally{starting=false;renderPlayback()}
  }
}

function confirmFrame(){
  if(!workspace||busy)return
  if(workspace.preview)return modal('Preview only','<p>Discovery and editing are enabled. To control lights, turn off preview_only in LED Studio’s Home Assistant Configuration tab, save and restart the app.</p>')
  let targets=[]
  state.lights.forEach((l,i)=>{
    let entity=bindings[l.id]
    if(!entity)return
    let o=output(i)
    targets.push({entity,level:Math.round(o.v),rgb:rgb(o.c),kelvin:o.k||3500})
  })
  if(!targets.length)return imports()
  const effects=targets.map(t=>t.level?directory.find(d=>d.entity===t.entity)?.effects||[]:[])
  const native=effects.some(e=>e.length)
  modal('Apply one frame','<p>Send the captured frame once. Off lights and zero brightness will turn off. Demo lights are skipped. '+(native?'Choose a device effect to send its name instead of the frame color. Playback depends on the integration.':'Each linked entity gets one color.')+'</p><div id="review">'+targets.map((t,i)=>'<div class="line"><small>'+esc(t.entity)+'</small><strong style="color:'+hex(t.rgb)+'">'+(t.level?t.level+'%':'Off')+'</strong></div>'+(effects[i].length?'<select id="native'+i+'" aria-label="Device effect for '+esc(t.entity)+'"><option value="">Frame color</option>'+effects[i].map((v,j)=>'<option value="'+j+'">'+esc(v)+'</option>').join('')+'</select>':'')).join('')+'</div><div class="actions"><button class="secondary" onclick="closeModal()">Cancel</button><button id="sendNow" class="primary">Apply to '+targets.length+' light'+(targets.length===1?'':'s')+'</button></div>')
  elem('sendNow').onclick=async()=>{
    targets.forEach((t,i)=>{
      const val=elem('native'+i)?.value
      if(effects[i].length&&val)t.effect=effects[i][+val]
    })
    busy=true;closeModal();updateStatus()
    try{
      let r=await api('apply',{targets}),bad=r.results.filter(x=>x.error)
      modal('Home Assistant response','<p>'+ (targets.length-bad.length)+' of '+targets.length+' commands accepted. Physical light state may take time to update.</p>'+bad.map(x=>'<p>'+esc(x.entity)+' · '+esc(x.error)+'</p>').join('')+'<button class="secondary full" onclick="diagnostics()">Open logs</button>')
    }catch(e){reportError('Apply failed. '+e.message)}
    finally{busy=false;updateStatus()}
  }
}
async function startStudio(){
  try{
    workspace=await api('workspace')
    bindings=JSON.parse(workspace.data.bindings||'{}')
    for(let name of ['studio','layout','devices','effects','wled']){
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
