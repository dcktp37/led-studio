'use strict'
// Dashboard effects are independent copies. Saving never starts playback.
const rejoinLabels={
  manual:'Until I choose Follow room', power:'After off, then on', next:'When a different scene starts',
  '15':'After 15 minutes', '30':'After 30 minutes', '60':'After 1 hour', always:'On the next frame'
}
const automation=JSON.parse(workspaceStore.getItem('automationV1')||'{}')
function ruleSelect(id,title,rule,inherit){
  const labels=inherit?{'':inherit,...rejoinLabels}:rejoinLabels
  return '<label class="field" for="'+id+'">'+esc(title)+'</label><select id="'+id+'">'+opts(labels,rule||'')+'</select>'
}
function roomRule(light){
  return light.rejoin||profileFor(light.id).rejoin||state.rejoin||automation.rejoin||'manual'
}
function dashboardChoices(){
  if(!state.motion||workspace.preview)return []
  return directory.filter(d=>d.dashboard&&d.available&&d.mode==='rgb').map(d=>{
    const i=state.lights.findIndex(l=>bindings[l.id]===d.entity)
    const l=state.lights[i]
    const scene=!!(l&&l.on&&!l.color&&!l.k&&Math.round(output(i).v)>0)
    const profileId=Object.keys(bindings).find(id=>bindings[id]===d.entity)
    if(profileId!==undefined&&(localKey(routed(profileId))||profileFor(profileId).zoneLinks))return null
    return {...d,i,scene}
  }).filter(Boolean)
}
function dashboardFields(choices){
  if(!choices.length)return ''
  const count=choices.filter(d=>d.scene).length
  const controls=choices.map((d,j)=>'<label class="otherModes"><input type="checkbox" id="publishTo'+j+'" '+
    (d.scene?'checked':'')+'><span>'+esc(d.name)+'<small>'+esc(d.entity)+'</small></span></label>').join('')
  const overrides=choices.filter(d=>d.i>=0).map(d=>{
    const light=state.lights[d.i]
    return ruleSelect('rule'+d.i,d.name,light.rejoin,'Inherit device or scene')
  }).join('')
  return '<div class="dashboardSettings"><label class="field" for="scope">Show on LED Studio cards</label>'+
    '<select id="scope"><option value="scene">Scene devices only ('+count+')</option>'+
    '<option value="all">All compatible HA lights ('+choices.length+')</option>'+
    '<option value="selected">Selected devices</option><option value="none">Keep in Studio only</option></select>'+
    '<div id="destinations" hidden>'+controls+'</div><small id="scopeHint"></small>'+
    '<details><summary>Playback and rejoin rules</summary>'+
    '<label class="field" for="effectRate">Dashboard effect updates</label><select id="effectRate">'+
    opts({500:'Every 0.5 s',1000:'Every second',2000:'Every 2 s',5000:'Every 5 s',15000:'Every 15 s',30000:'Every 30 s'},1000)+'</select>'+
    '<small>Use local lights for frequent updates. Manual changes pause room playback for that light. Off stays off.</small>'+
    ruleSelect('globalRule','Default for all rooms',automation.rejoin||'manual')+
    ruleSelect('sceneRule','This scene',state.rejoin,'Use global default')+
    '<small>A card override takes priority over these rules. A device default takes priority over the scene. Set an individual rule below to override both.</small>'+
    overrides+'</details></div>'
}
function chosenDevices(choices){
  const scope=$('scope').value
  return choices.filter((d,j)=>scope==='all'||(scope==='scene'&&d.scene)||(scope==='selected'&&$('publishTo'+j).checked))
}
function bindDashboardFields(choices){
  if(!choices.length)return
  const update=()=>{
    $('destinations').hidden=$('scope').value!=='selected'
    const selected=chosenDevices(choices)
    $('scopeHint').textContent=selected.length?
      selected.length+' effect menu'+(selected.length===1?'':'s')+' will update. Existing effects with this name will be replaced.'+
      (selected.some(d=>!d.scene)?' Extra lights sample the center of the canvas.':''):
      'This save stays in LED Studio. Choose an available Home Assistant color light.'
  }
  $('scope').onchange=update
  $('destinations').onchange=update
  update()
}
function dashboardCopies(choices){
  if(!choices.length)return []
  automation.rejoin=$('globalRule').value
  workspaceStore.setItem('automationV1',JSON.stringify(automation))
  state.rejoin=$('sceneRule').value
  for(const d of choices)if(d.i>=0)state.lights[d.i].rejoin=$('rule'+d.i).value
  const interval_ms=+$('effectRate').value
  const selected=chosenDevices(choices)
  if(!selected.length)return []
  const samples=selected.filter(d=>d.scene).map(({entity,i})=>({entity,i,interval_ms,mode:'rgb'}))
  const {targets,period_ms}=sampleCycle(samples,0)
  const byEntity=new Map(targets.map(t=>[t.entity,t]))
  let centerFrames
  return selected.map(({entity})=>{
    let target=byEntity.get(entity)
    if(!target){
      if(!centerFrames){
        currentTable()
        const m=state.motion
        centerFrames=Array.from({length:256},(_,j)=>rgb(colorAt(
          {...m,phase:shifted(m.phase+(m.reverse?-1:1)*j/256)},.5,.5)))
      }
      target={entity,level:Math.max(1,Math.round(state.level)),interval_ms,frames:centerFrames}
    }
    return {period_ms,target}
  })
}
async function distribute(name,copies){
  const failures=[]
  for(const item of copies){
    try{await api('publish',{name,...item})}
    catch(e){failures.push(item.target.entity+' · '+e.message)}
  }
  if(failures.length){
    reportError('Scene saved. '+(copies.length-failures.length)+' of '+copies.length+' dashboard effects saved. '+failures.join(' / '))
  }else{
    if(latestError.startsWith('Scene saved.'))reportError('')
    toast('Scene saved · '+copies.length+' dashboard effect'+(copies.length===1?'':'s'))
  }
}
function saveDialog(){
  if(!state.lights.length)return toast('Place a light before saving')
  const choices=dashboardChoices()
  modal('Save scene','<p>Save this layout in LED Studio. Background photos stay in this browser.</p>'+
    '<form id="saveForm"><label class="field" for="name">Scene name</label>'+
    '<input id="name" type="text" required maxlength="52" value="'+esc((currentTitle()+' · '+state.group).slice(0,52))+'">'+
    dashboardFields(choices)+'<div class="actions"><button class="primary" type="submit">Save scene</button></div></form>')
  bindDashboardFields(choices)
  $('name').select()
  $('saveForm').onsubmit=async e=>{
    e.preventDefault()
    const name=$('name').value.trim()
    if(!name)return $('name').focus()
    const copies=dashboardCopies(choices)
    state.sceneKey=Date.now().toString(36)+'-'+Math.random().toString(36).slice(2)
    scenes.unshift({name,state:JSON.parse(snapshot())})
    closeModal()
    storeLayout()
    persist()
    if(!await flushWorkspace())return toast('Save failed. See Logs.')
    if(!copies.length)return toast('Scene saved to Home Assistant app storage')
    toast('Scene saved · Adding effects…')
    await distribute(name,copies)
  }
}
