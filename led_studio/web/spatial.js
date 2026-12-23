'use strict'
// The path lives in canvas coordinates. Measure distances in a fixed aspect
// ratio so opening the same design on a desktop doesn't move LEDs around bends.
function lightMap(l,i){
  const ratio=state.photo?.ratio||l.pathRatio||1.6
  const path=l.path.map(([x,y])=>[x*ratio,y])
  if(l.flip)path.reverse()
  const n=l.zones||1, length=[0]
  for(let j=1;j<path.length;j++)length.push(length[j-1]+dist(path[j-1],path[j]))
  const size=length.at(-1)
  function at(t){
    const d=size*t
    let a=0,b=length.length-1
    while(b-a>1){const m=(a+b)>>1;if(length[m]<d)a=m;else b=m}
    const f=(d-length[a])/(length[b]-length[a]||1)
    return [(path[a][0]*(1-f)+path[b][0]*f)/ratio,path[a][1]*(1-f)+path[b][1]*f]
  }
  function position(z){
    if(n===l.leds&&n>1&&!isLoop(l.path))return at(z/(n-1))
    return at((z+.5)/n)
  }
  if(state.motion)currentTable()
  function color(z){
    if(l.color)return l.color
    let [x,y]=position(z)
    if(l.lengthMode||state.byOrder){
      const u=(z+.5)/n
      x=l.lengthMode?u:(i+u)/state.lights.length
      y=.5
    }
    return state.motion?colorAt(state.motion,x,y):sample(l.lengthMode||state.byOrder?x:fieldAt([x,y],1,1))
  }
  function blend(){
    // Long strips get bounded downsampling for the whole-light fallback.
    const count=Math.min(n,128),sum=[0,0,0]
    for(let k=0;k<count;k++){
      let c=rgb(color(Math.floor((k+.5)*n/count)))
      for(let a=0;a<3;a++)sum[a]+=c[a]/count
    }
    return hex(sum)
  }
  return {at,position,color,blend}
}
function fixtureOutput(l,i,z){
  const map=lightMap(l,i),p=profileFor(l.id)
  const index=z??p.sampleZone
  return Number.isInteger(index)&&index>=0&&index<l.zones?map.color(index):map.blend()
}
// Every Home Assistant or LAN light that this design controls.
function outputLinks(){
  const links=[],seen=new Set()
  for(const [i,l] of state.lights.entries()){
    const parent=routed(l.id)
    if(!parent)continue
    const zones=localKey(parent)?null:profileFor(l.id).zoneLinks
    if(zones&&(!Array.isArray(zones)||zones.length!==l.zones||zones.includes(parent)||
       zones.some(key=>directory.find(d=>d.entity===key)?.mode!=='rgb'))){
      return {links,problem:label(l)+' has missing or incompatible zone outputs. Open Shape to review them.'}
    }
    for(const [index,entity] of (zones||[parent]).entries()){
      if(seen.has(entity)){
        return {links,problem:entity+' is assigned twice. Remove the extra light or change its zone assignment.'}
      }
      seen.add(entity)
      links.push({l,i,entity,zone:zones?index:undefined})
    }
  }
  return {links}
}

const shapeLabels={point:'Point',strip:'Strip'}
shapes.line='M2 10h20v4H2zM6 10v4m4-4v4m4-4v4m4-4v4'
function defaultSamples(kind){return kind==='strip'?SAFE_STREAM:1}
function shapeChoices(){
  return Object.entries(shapeLabels).map(([kind,name])=>'<button type="button" data-shape="'+kind+'">'+icon(kind==='strip'?'line':'Lights')+name+'</button>').join('')
}
function mappingFields(id,p){
  if(!bindings[id])return
  const selector=$('sendMode'),rows=$('zoneRows')
  const selected=(p.zoneLinks||actualSegments(lookup(bindings[id]))||[]).slice()
  let previous='',key=0
  function refreshOutputs(a){
    // LAN lights get the colors of their zones. There is nothing to choose.
    const enabled=Number.isInteger(a.zones)&&a.zones>1&&a.zones<=10000&&a.mode==='rgb'&&!localKey($('source').value)
    $('outputFields').hidden=!enabled
    if(!enabled){key=0;return}
    const n=a.zones
    const canSplit=n<=32
    if(key!==n){
      const old=key?selector.value:null
      key=n
      selector.innerHTML='<option value="blend">One color · blend all zones</option><option value="sample">One color · follow one zone</option>'+
        (canSplit?'<option value="split">Separate color entities</option>':'')
      selector.value=old&&!(old==='split'&&!canSplit)?old:p.zoneLinks&&canSplit?'split':p.sampleZone!=null?'sample':'blend'
      $('pickZone').max=n
      $('pickZone').value=Math.min(n,(p.sampleZone||0)+1)
    }
    const split=selector.value==='split'
    $('sampleBox').hidden=selector.value!=='sample'
    $('pickZone').disabled=selector.value!=='sample'
    rows.hidden=!split
    $('outputHint').textContent=split?'The linked segments receive one color each. The whole light receives no commands.':
      'This entity receives one color. The numbered zones show where it samples the canvas.'+(n>32?' Separate outputs support up to 32 zones.':'')
    if(!split||previous===n)return
    previous=n
    const available=directory.filter(d=>d.mode==='rgb'&&d.entity!==bindings[id])
    rows.innerHTML=Array.from({length:n},(_,z)=>{
      const choices={'':'Select a color entity'}
      if(selected[z])choices[selected[z]]=selected[z]+' · Missing'
      for(const d of available)choices[d.entity]=d.entity+(d.available?'':' · Unavailable')
      return '<label class="field">Zone '+(z+1)+'<select data-zone="'+z+'">'+opts(choices,selected[z]||'')+'</select></label>'
    }).join('')
    rows.onchange=e=>{selected[+e.target.dataset.zone]=e.target.value}
  }
  function save(a){
    if(a.zones<=1||a.mode!=='rgb'||localKey($('source').value))return ''
    if(selector.value==='sample')a.sampleZone=+$('pickZone').value-1
    if(selector.value!=='split')return ''
    const links=Array.from({length:a.zones},(_,z)=>selected[z])
    if(links.some(key=>!key)||new Set(links).size!==a.zones)return 'Choose a different color entity for each zone.'
    if(links.some(key=>!directory.some(d=>d.entity===key&&d.mode==='rgb')))return 'One or more zone lights are missing. Refresh discovery.'
    a.zoneLinks=links
    return ''
  }
  return {refreshOutputs,save}
}
