'use strict'
// LED Studio does two things. Room plays one animation across every light on
// the canvas. Light effect saves one animation to a single light.
const modeText={
  room:['Room','Arrange your lights, then play one animation across all of them.'],
  effect:['Light effect','Design an animation for one light and save it there. Turn it on and off later in Home Assistant.']
}
const kindOf=item=>item.kind==='effect'?'effect':'room'
const newId=()=>Date.now().toString(36)+'-'+Math.random().toString(36).slice(2)
for(const item of scenes)item.id||=newId()
let publishing=false,skippedLights=[]

function newDesign(){
  return {group:'My layout',lights:[],pal:-1,colors:effectStops(0),level:82,motion:{...optionsFor(0),paused:reduceMotion}}
}
// Each mode keeps its own unsaved design, so switching never loses work.
function setMode(next){
  clearTimeout(saveTimer)
  storeLayout()
  drafts[editorMode]=state
  editorMode=next
  state=drafts[next]||newDesign()
  back=[];forward=[]
  selected=null;activeBend=null;zoom=1
  shelf=state.motion?'motion':'still'
}
function switchMode(next){
  if(next===editorMode)return
  setMode(next)
  storeLayout()
  render()
}
function restoreEffect(){
  try{
    const saved=JSON.parse(workspaceStore.getItem('effectDraftV1'))
    const lights=saved.state.lights
    if(lights.length>1||!lights.every(l=>data[l.id]))return
    drafts.effect=tidy(saved.state)
    if(saved.open)setMode('effect')
  }catch{}
}
function modeUI(){
  $('modeSwitch').innerHTML=Object.entries(modeText).map(([mode,[name]])=>
    '<button data-mode="'+mode+'" class="'+(mode===editorMode?'active':'')+'" aria-pressed="'+(mode===editorMode)+'" onclick="switchMode(this.dataset.mode)">'+name+'</button>').join('')
  const problem=editorMode==='effect'&&state.lights.length&&!lanScanning&&connection!=='Connecting'?effectProblem():''
  $('modeHint').textContent=problem?problem+' You can still save the design in LED Studio.':modeText[editorMode][1]
  $('modeHint').classList.toggle('problem',!!problem)
  $('room').textContent=openItem()?.name||(editorMode==='room'?state.group:'New light effect')
}

// An effect belongs to its light. Choosing another light starts a new one.
function openItem(){
  const item=scenes.find(s=>s.id===state.savedId)
  if(!item||kindOf(item)!==editorMode)return
  if(editorMode==='effect'&&item.state.lights[0]?.id!==state.lights[0]?.id)return
  return item
}
// Undo snapshots of this design must keep pointing at its new saved item.
function adopt(id){
  const old=state.savedId
  for(const stack of [back,forward]){
    for(let i=stack.length-1;i>=0;i--){
      const past=JSON.parse(stack[i])
      if(past.savedId!==old)break
      stack[i]=JSON.stringify({...past,savedId:id})
    }
  }
  state.savedId=id
}
function nameTaken(name,except){
  return scenes.some(s=>s!==except&&kindOf(s)===editorMode&&s.name.toLowerCase()===name.toLowerCase()&&
    (editorMode==='room'||s.state.lights[0]?.id===state.lights[0].id))
}
function saveDesign(){
  if(!state.lights.length)return toast(editorMode==='room'?'Place a light before saving':'Choose a light before saving')
  if(publishing)return toast('Still saving…')
  const item=openItem()
  if(item)return storeItem(item,item.name)
  nameDialog()
}
function nameDialog(){
  if(publishing)return toast('Still saving…')
  const item=openItem(),room=editorMode==='room'
  let name=item?.name||scenes.find(s=>s.id===state.savedId)?.name||(room?currentTitle()+' · '+state.group:currentTitle()).slice(0,48)
  if(!item&&nameTaken(name)){
    const base=name.slice(0,48)
    let n=2
    while(nameTaken(base+' '+n))n++
    name=base+' '+n
  }
  modal(item?'Rename or save as new':room?'Save room':'Save light effect',
    (item?'':'<p>'+(room?'Save this layout and animation. Background photos stay in this browser.':
      'Save this animation to '+esc(label(state.lights[0]))+'. Saving does not turn the light on.')+'</p>')+
    '<form id="saveForm"><label class="field" for="name">'+(room?'Room name':'Effect name')+'</label>'+
    '<input id="name" type="text" required maxlength="52" value="'+esc(name)+'">'+
    '<div id="nameError" class="ledError" role="alert"></div><div class="actions">'+
    (item?'<button class="secondary" type="button" id="saveNew">Save as new</button>':'')+
    '<button class="primary" type="submit">'+(item?'Rename':'Save')+'</button></div></form>')
  $('name').select()
  const submit=target=>{
    const value=$('name').value.trim()
    if(!value)return $('name').focus()
    if(nameTaken(value,target)){
      $('nameError').textContent='"'+value+'" is already used'+(room?'.':' on this light.')+' Choose another name.'
      return $('name').focus()
    }
    closeModal()
    if(target)return storeItem(target,value)
    adopt(newId())
    const created={id:state.savedId,name:value,...(room?{}:{kind:'effect'})}
    scenes.unshift(created)
    return storeItem(created,value)
  }
  $('saveForm').onsubmit=e=>{e.preventDefault();return submit(item)}
  if(item)$('saveNew').onclick=()=>submit()
}
async function storeItem(item,name){
  item.name=name
  item.state=JSON.parse(snapshot())
  const problem=editorMode==='effect'?effectProblem():'',room=editorMode==='room'
  // Sample now, in case the canvas changes while the workspace is saving.
  const cycle=room||problem?null:sampleCycle(playPlan(outputLinks()).tracks,0)
  if(!room&&item.light)item.light.stale=true
  publishing=true
  storeLayout();persist();render()
  try{
    if(!await flushWorkspace())return toast('Save failed. See Logs.')
    if(room)return toast('Room saved')
    if(problem)return modal('Saved in LED Studio only','<p>'+esc(problem)+'</p><p>Your design is safe. Save it again once this is fixed to add it to the light.</p><div class="actions"><button class="primary" onclick="closeModal()">OK</button></div>')
    await publishEffect(item,cycle)
  }finally{
    publishing=false
    if(page==='Studio')toolbar()
  }
}
async function publishEffect(item,{targets,period_ms}){
  const target=targets[0],previous=item.light
  try{
    await api('publish',{name:item.name,period_ms,target})
  }catch(e){
    return reportError('Effect saved in LED Studio, but not on the light. '+e.message)
  }
  if(latestError.startsWith('Effect'))reportError('')
  item.light={entity:target.entity,name:item.name}
  persist()
  await flushWorkspace()
  toast('Saved to '+(lookup(target.entity)?.name||target.entity))
  if(previous&&(previous.entity!==target.entity||previous.name!==item.name)){
    try{await unpublish(previous)}
    catch(e){reportError('Effect saved, but the old "'+previous.name+'" is still on '+previous.entity+'. '+e.message)}
  }
}
function unpublish({entity,name}){return api('publish',{name,remove:true,target:{entity}})}
function effectProblem(){
  const l=state.lights[0]
  if(!l)return 'Choose a light first.'
  const name=label(l),key=bindings[l.id],d=lookup(key)
  if(workspace.preview)return 'Preview only is on, so nothing is sent to your lights.'
  if(!key)return name+' is a virtual light.'
  if(lanScanning)return 'Lights are still loading.'
  if(localKey(routed(l.id)))return name+' is controlled directly over Govee LAN. Saving effects to these lights is not supported yet.'
  if(profileFor(l.id).zoneLinks)return name+' uses a separate output for each zone. Saving effects to these lights is not supported yet.'
  if(!d?.available)return name+' is unavailable in Home Assistant.'
  if(!d.companion)return 'Install or update the LED Studio integration in Home Assistant to save effects to '+name+'.'
  if(d.mode!=='rgb')return name+' does not support color.'
  if(!Math.round(output(0).v))return name+' is off in this design.'
  return ''
}

function loadScene(i){
  const item=scenes[i]
  if(kindOf(item)!==editorMode)setMode(kindOf(item))
  record()
  state=tidy(structuredClone(item.state))
  state.savedId=item.id
  shelf=state.motion?'motion':'still'
  selected=null;zoom=1
  persist()
  go('Studio')
}
function removeScene(i){
  const item=scenes[i]
  modal(kindOf(item)==='room'?'Delete room?':'Delete light effect?','<p>'+esc(item.name)+(item.light?' will also be removed from '+esc(lookup(item.light.entity)?.name||item.light.entity)+'.':'')+'</p>'+
    '<div id="deleteError" class="ledError" role="alert"></div><div class="actions"><button class="secondary" onclick="closeModal()">Cancel</button><button class="danger" id="delete">Delete</button></div>')
  let localOnly=false
  $('delete').onclick=async()=>{
    if(publishing)return
    if(item.light&&!localOnly){
      publishing=true;$('delete').disabled=true
      try{await unpublish(item.light)}
      catch(e){
        localOnly=true
        $('deleteError').textContent='Could not remove it from the light. '+e.message
        $('delete').textContent='Delete here only'
        return
      }finally{publishing=false;$('delete').disabled=false}
    }
    scenes.splice(scenes.indexOf(item),1)
    persist();closeModal();render()
  }
}
function itemCard(item,i){
  const {state:s,light}=item
  const detail=kindOf(item)==='room'?s.lights.length+' light'+(s.lights.length===1?'':'s'):
    (data[s.lights[0]?.id]?.name||'No light')+' · '+(!light?'LED Studio only':light.stale?'Light has an older version':'Saved to light')
  return '<div class="card"><button class="tile" onclick="loadScene('+i+')"><canvas data-item="'+i+'"></canvas>'+(s.motion?icon('play'):'')+esc(item.name)+'</button>'+
    '<div class="line"><small>'+esc(detail)+'</small><button class="bare" onclick="removeScene('+i+')">Delete</button></div></div>'
}
function collection(){
  const group=(mode,title,empty)=>{
    const cards=scenes.map((item,i)=>kindOf(item)===mode?itemCard(item,i):'').join('')
    return '<h2>'+title+'</h2>'+(cards?'<div class="collection">'+cards+'</div>':'<p>'+empty+'</p>')
  }
  $('other').innerHTML='<div class="line title"><h1>Saved</h1></div>'+
    '<section class="savedGroup">'+group('room','Rooms','No saved rooms yet. Arrange lights in Room and choose Save.')+'</section>'+
    '<section class="savedGroup">'+group('effect','Light effects','No saved effects yet. Design one in Light effect and choose Save.')+'</section>'
  $('other').querySelectorAll('canvas').forEach(c=>sceneThumbnail(c,scenes[+c.dataset.item].state))
}

// Pick the fastest safe rate for each light, within the limits in server.py.
const cloudSources=['Govee','GoveeLife','Tuya']
function playPlan(links){
  const tracks=[],skipped=[]
  for(const {l,i,entity,zone} of links){
    const d=lookup(entity)
    const reason=!d?.available?'unavailable':!['rgb','white'].includes(d.mode)?'no color control':
      d.mode!==data[l.id].mode?'capabilities changed':!Math.round(output(i).v)?'off in this design':''
    if(reason){skipped.push(label(l)+(zone==null?'':' · Zone '+(zone+1))+' · '+reason);continue}
    const fixed=!!(l.color||l.k),moving=!!state.motion&&!fixed
    const stream=localKey(entity)&&profileFor(l.id).animateZones&&!fixed&&l.zones>=2&&l.zones<=64
    const interval_ms=stream?(moving?100:200):!moving?5000:cloudSources.includes(d.source)?15000:0
    tracks.push({i,entity,zone,mode:d.mode,interval_ms})
  }
  const shared=tracks.filter(t=>!t.interval_ms)
  const used=tracks.filter(t=>t.interval_ms>=500).reduce((sum,t)=>sum+1000/t.interval_ms,0)
  const rate=[500,1000,2000].find(ms=>used+shared.length*1000/ms<=6)||5000
  for(const t of shared)t.interval_ms=rate
  return {tracks,skipped}
}
async function playDesign(){
  if(!workspace||busy||starting||lanScanning||running.active)return
  if(workspace.preview)return modal('Preview only','<p>You can design and save without sending anything to your lights.</p><p>To control them, open LED Studio’s Configuration tab in Home Assistant, turn off preview_only, save, restart the app and reopen the editor.</p>')
  const links=outputLinks()
  if(!links)return
  if(!links.length)return imports()
  const {tracks,skipped}=playPlan(links)
  const reasons=skipped.map(s=>'<p>'+esc(s)+'</p>').join('')
  if(!tracks.length)return modal('Nothing to play','<p>None of these lights can play right now.</p>'+reasons)
  if(tracks.length>8)return modal('Too many lights','<p>LED Studio can play up to 8 lights at once. Separate zones count as one light each. This room has '+tracks.length+'.</p><p>Turn some off in the Lights list to leave them out.</p>')
  if(latestError.startsWith('Playback'))reportError('')
  starting=true;skippedLights=skipped;renderPlayback()
  try{
    if(await checkPlayback(sampleCycle(tracks,0)))toast(!running.active?'Playback ended. Check Details.':
      'Playing on '+tracks.length+' light'+(tracks.length===1?'':'s')+(skipped.length?' · '+skipped.length+' skipped':''))
  }finally{starting=false;renderPlayback()}
}
