'use strict'
// LED Studio does two things. Room plays one animation across every light on
// the canvas. Light effect saves one animation for a single light. The app
// plays both, so this page only has to hand over a sampled animation.
const modeText={
  room:['Room','Arrange your lights, then play one animation across all of them.'],
  effect:['Light effect','Design an animation for one light and save it. Turn it on and off here or in Home Assistant.']
}
const kindOf=item=>item.kind==='effect'?'effect':'room'
const newId=()=>Date.now().toString(36)+'-'+Math.random().toString(36).slice(2)
for(const item of scenes)item.id||=newId()
let publishing=false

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
    if(saved.state.lights.length>1)return
    drafts.effect=tidy(saved.state)
    if(saved.open)setMode('effect')
  }catch{}
}
function modeUI(){
  $('modeSwitch').innerHTML=Object.entries(modeText).map(([mode,[name]])=>
    '<button data-mode="'+mode+'" class="'+(mode===editorMode?'active':'')+'" aria-pressed="'+(mode===editorMode)+'" onclick="switchMode(this.dataset.mode)">'+name+'</button>').join('')
  modeHint()
  $('room').textContent=openItem()?.name||(editorMode==='room'?state.group:'New light effect')
}
function modeHint(){
  const ready=!lanScanning&&connection!=='Connecting'
  const problem=ready&&editorMode==='effect'&&state.lights.length?playPlan().problem||companionNote():''
  $('modeHint').textContent=problem||modeText[editorMode][1]
  $('modeHint').classList.toggle('problem',!!problem)
}
// Playing works without the integration, but nothing shows up in Home Assistant.
function companionNote(){
  if(!running.items||workspace.preview)return ''
  return !running.companion?'Install the LED Studio integration to turn saved designs on and off in Home Assistant.':
    running.companion!==workspace.version?'The LED Studio integration is version '+running.companion+' and this app is '+workspace.version+'. Update both, then restart Home Assistant.':''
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
  const {problem}=playPlan(),draft='draft-'+editorMode,room=editorMode==='room'
  const target=room?'':label(state.lights[0])
  publishing=true
  storeLayout();persist();render()
  try{
    if(!await flushWorkspace())return toast('Save failed. See Logs.')
    if(!await syncItems(item))return
    if(problem)return modal('Saved in LED Studio only','<p>'+esc(problem)+'</p><p>Your design is safe, but it cannot play yet. Save it again once this is fixed.</p><div class="actions"><button class="primary" onclick="closeModal()">OK</button></div>')
    // Keep playing under the new name.
    if(isPlaying(draft))await checkPlayback({action:'start',id:item.id})
    toast(room?'Room saved':'Saved for '+target)
  }finally{
    publishing=false
    if(page==='Studio')render()
  }
}

// The app plays saved designs by itself, so it needs its own sampled copy.
// A fingerprint tells when a design, a device profile, a light or its entry in
// the light library has changed.
const PLAN_VERSION=2
function fingerprint(item){
  const lights=item.state.lights.map(l=>[data[l.id].mode,profiles[l.id],linkKeys(l).map(key=>{
    const d=lookup(key)
    return [key,d?.mode,d?.source,d?.transition,d?.minK,d?.maxK,streamCount(l.id,key),separate(l.id,key)]
  })])
  const text=JSON.stringify([PLAN_VERSION,item.name,kindOf(item),item.state,lights])
  let a=0xdeadbeef,b=0x41c6ce57
  for(let i=0;i<text.length;i++){
    const c=text.charCodeAt(i)
    a=Math.imul(a^c,2654435761);b=Math.imul(b^c,1597334677)
  }
  return (a>>>0).toString(36)+(b>>>0).toString(36)
}
function linkKeys(l){return [...new Set([routed(l.id),bindings[l.id],...(profiles[l.id]?.zoneLinks||[])])].filter(Boolean)}
// After a partial scan, an incomplete copy must not replace a good one.
function fullyKnown(item){
  const sources=directory.some(d=>d.source)
  return item.state.lights.every(l=>linkKeys(l).every(key=>lookup(key)&&(localKey(key)||sources)))
}
const unplayable={}
let syncQueue=Promise.resolve(true)
function syncItems(saved){return syncQueue=syncQueue.then(()=>sendItems(saved))}
async function sendItems(saved){
  if(!running.items||!homeFound||lanScanning||conflict)return !saved||(toast('Saved. Scan lights to finish.'),false)
  const changed=scenes.filter(item=>item.state?.lights.every(l=>data[l.id])&&
    (item===saved||!running.items[item.id]||fullyKnown(item))&&
    ![running.items[item.id],unplayable[item.id]].includes(fingerprint(item)))
  const gone=Object.keys(running.items).filter(id=>!scenes.some(item=>item.id===id))
  if(!changed.length&&!gone.length)return true
  try{
    // Never let a page that was left open undo what another one saved.
    if(saving)await saving
    if((await api('workspace')).rev!==workspace.rev)return !saved
    for(const id of gone)await checkPlayback({id,remove:true},'items')
    for(const item of changed){
      const hash=fingerprint(item),plan=planFor(item.state)
      if(plan)await checkPlayback({id:item.id,name:item.name,kind:kindOf(item),hash,plan},'items')
      else{
        unplayable[item.id]=hash
        if(running.items[item.id])await checkPlayback({id:item.id,remove:true},'items')
      }
    }
    if(latestError.startsWith('Saved design'))reportError('')
    return true
  }catch(e){
    reportError('Saved design could not be handed to the player. '+e.message)
    return false
  }
}
function planFor(design){
  const open=state
  state=structuredClone(design)
  try{
    state.lights.forEach(initLight)
    const {tracks,problem}=playPlan()
    return problem?null:samplePlan(tracks)
  }finally{state=open}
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
  modal(kindOf(item)==='room'?'Delete room?':'Delete light effect?','<p>'+esc(item.name)+' will also disappear from Home Assistant.</p>'+
    '<div class="actions"><button class="secondary" onclick="closeModal()">Cancel</button><button class="danger" id="delete">Delete</button></div>')
  $('delete').onclick=()=>{
    if(publishing)return
    scenes.splice(scenes.indexOf(item),1)
    persist();closeModal();render()
    return flushWorkspace()
  }
}
function itemCard(item,i){
  const {state:s}=item
  const detail=kindOf(item)==='room'?plural(s.lights.length,'light'):data[s.lights[0]?.id]?.name||'No light'
  return '<div class="card"><button class="tile" onclick="loadScene('+i+')"><canvas data-item="'+i+'"></canvas>'+esc(item.name)+'</button>'+
    '<div class="line"><small>'+esc(detail)+'</small><div class="row"><button class="bare" onclick="removeScene('+i+')">Delete</button>'+
    '<button class="secondary" data-play="'+esc(item.id)+'" aria-label="Play or stop '+esc(item.name)+'" onclick="playItem(this.dataset.play)" hidden></button></div></div></div>'
}
function collection(){
  const group=(mode,title,empty)=>{
    const cards=scenes.map((item,i)=>kindOf(item)===mode?itemCard(item,i):'').join('')
    return '<h2>'+title+'</h2>'+(cards?'<div class="collection">'+cards+'</div>':'<p>'+empty+'</p>')
  }
  $('other').innerHTML='<div class="line title"><h1>Saved</h1></div>'+(scenes.length&&companionNote()?'<p>'+esc(companionNote())+'</p>':'')+
    '<section class="savedGroup">'+group('room','Rooms','No saved rooms yet. Arrange lights in Room and choose Save.')+'</section>'+
    '<section class="savedGroup">'+group('effect','Light effects','No saved effects yet. Design one in Light effect and choose Save.')+'</section>'
  $('other').querySelectorAll('canvas').forEach(c=>sceneThumbnail(c,scenes[+c.dataset.item].state))
  renderPlayback()
}

// Cloud integrations have tight daily limits, so the app updates them slowly.
const cloudSources=['Govee','GoveeLife','Tuya']
const MAX_LIGHTS=24
const designId=()=>openItem()?.id||'draft-'+editorMode
// Decide which lights of the open design can play. Lights that are unavailable
// right now are included, because the app keeps trying them.
function playPlan(){
  const {links,problem}=outputLinks(),tracks=[],skipped=[]
  if(problem)return {links,tracks,skipped,problem}
  for(const {l,i,entity,zone} of links){
    const d=lookup(entity),mode=data[l.id].mode,local=localKey(entity)
    const reason=!d&&!local?'not found in Home Assistant':!['rgb','white'].includes(mode)?'no color control':
      d&&d.mode!==mode?'its color support changed':!Math.round(output(i).v)?'off in this design':''
    if(reason){skipped.push(label(l)+(zone==null?'':' · Zone '+(zone+1))+' · '+reason);continue}
    tracks.push({l,i,entity,zone,mode,d,local})
  }
  return {links,tracks,skipped,problem:!links.length?'Add a light first.':
    !tracks.length?'Nothing to play. '+skipped.join('. ')+'.':
    tracks.length>MAX_LIGHTS?'LED Studio can play up to '+MAX_LIGHTS+' lights at once and this design has '+tracks.length+'. Separate zones count as one light each. Turn some off to leave them out.':''}
}
// One frame for a fixed color. Otherwise a full cycle that repeats seamlessly.
// It starts at phase 0, so the preview can follow what is playing.
function samplePlan(tracks){
  const m=state.motion,phase=m?.phase
  const targets=tracks.map(({l,i,entity,mode,d,local})=>{
    const zones=l.color?0:streamCount(l.id,entity)
    const alias=local&&bindings[l.id]?.startsWith('light.')?bindings[l.id]:null
    return {entity,level:Math.round(output(i).v),frames:[],
      ...(zones?{zones}:{}),...(zones&&separate(l.id,entity)?{separate:true}:{}),...(mode==='white'?{white:true}:{}),...(alias?{alias}:{}),
      ...(!local&&d.transition?{transition:true}:{}),...(!local&&cloudSources.includes(d.source)?{cloud:true}:{})}
  })
  const count=m?256:1
  try{
    for(let j=0;j<count;j++){
      if(m)m.phase=shifted((m.reverse?-1:1)*j/count)
      tracks.forEach(({l,i,zone,mode,d},k)=>{
        const target=targets[k]
        if(j&&(l.color||mode==='white'&&l.k))return
        if(target.zones){
          const map=lightMap({...l,zones:target.zones},i)
          target.frames.push(Array.from({length:target.zones},(_,z)=>rgb(map.color(z))))
        }else{
          const o=output(i,zone)
          target.frames.push(mode==='white'?clamp(o.k,d?.minK??2700,d?.maxK??6500):rgb(o.c))
        }
      })
    }
  }finally{if(m)m.phase=phase}
  return {period_ms:m?Math.round(8500/m.speed):8500,targets}
}
function previewOnly(){
  modal('Preview only','<p>You can design and save without sending anything to your lights.</p><p>To control them, open LED Studio’s Configuration tab in Home Assistant, turn off preview_only, save, restart the app and reopen the editor.</p>')
}
async function playDesign(){
  if(!workspace||busy||starting||lanScanning)return
  if(workspace.preview)return previewOnly()
  const {links,tracks,skipped,problem}=playPlan()
  if(problem)return links.length?modal('This cannot play yet','<p>'+esc(problem)+'</p>'):imports()
  const id=designId(),name=(openItem()?.name||(editorMode==='room'?state.group:currentTitle())).trim().slice(0,52)
  starting=true;renderPlayback()
  try{
    if(await checkPlayback({action:'start',id,name,kind:editorMode,plan:samplePlan(tracks)}))
      toast((editorMode==='room'?'Playing on ':'On for ')+plural(tracks.length,'light')+(skipped.length?' · '+skipped.length+' left out':''))
  }finally{starting=false;renderPlayback()}
}
function playItem(id){
  if(isPlaying(id))return stopPlayback(id)
  if(workspace.preview)return previewOnly()
  return checkPlayback({action:'start',id})
}
