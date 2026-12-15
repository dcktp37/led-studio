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
  elem('applyNow').disabled=busy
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
    stats.textContent='v'+r.version+' · '+r.level+' · '+(r.preview?'Preview only':'Manual apply')+' · '+r.uptime+' s uptime · '+r.lights+' lights · '+(r.discovery||'No scan')
    log.textContent=r.events.map(e=>e.time+' '+e.level+' '+e.event+' '+Object.entries(e).filter(([k])=>!['time','level','event'].includes(k)).map(([k,v])=>k+'='+v).join(' ')).join('\n')||'No entries at this log level.'
    log.scrollTop=log.scrollHeight
    if(!elem('copyLogs'))return
    elem('copyLogs').onclick=async e=>{try{await navigator.clipboard.writeText(stats.textContent+'\n'+log.textContent);e.target.textContent='Copied'}catch{let range=document.createRange();range.selectNodeContents(log);window.getSelection().removeAllRanges();window.getSelection().addRange(range)}}
  }catch(e){stats.textContent=e.message}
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
  modal('Apply one frame','<p>Send the captured frame once. Off lights and zero brightness will turn off. Demo lights are skipped. Each linked entity gets one color.</p><div id="review">'+targets.map(t=>'<div class="line"><small>'+esc(t.entity)+'</small><strong style="color:'+hex(t.rgb)+'">'+(t.level?t.level+'%':'Off')+'</strong></div>').join('')+'</div><div class="actions"><button class="secondary" onclick="closeModal()">Cancel</button><button id="sendNow" class="primary">Apply to '+targets.length+' light'+(targets.length===1?'':'s')+'</button></div>')
  elem('sendNow').onclick=async()=>{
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
    await scan()
  }catch(e){reportError('LED Studio could not start. '+e.message+' · Reload the app or check the Supervisor log.')}
}
startStudio()
