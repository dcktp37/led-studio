'use strict'
// The path lives in canvas coordinates. Measure distances in a fixed aspect
// ratio so opening the same design on a desktop doesn't move LEDs around bends.
function lightMap(l,i){
  const ratio=state.photo?.ratio||l.pathRatio||1.6
  const path=orderedPath(l,l.path).map(([x,y])=>[x*ratio,y])
  if(l.flip&&l.kind!=='wall')path.reverse()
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
    if(l.kind==='wall')return at(.16+.84*((l.flip?n-1-z:z)+.5)/n)
    if(n===l.leds&&n>1&&l.kind!=='tv4')return at(z/(n-1))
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
    // Large virtual strips get bounded downsampling for the whole-light fallback.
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
function outputLinks(){
  const targets=[],seen=new Set()
  for(const [i,l] of state.lights.entries()){
    const parent=routed(l.id)
    if(!parent)continue
    const links=localKey(parent)?null:profileFor(l.id).zoneLinks
    if(links&&(!Array.isArray(links)||links.length!==l.zones||links.includes(parent)||
       links.some(key=>directory.find(d=>d.entity===key)?.mode!=='rgb'))){
      modal('Check zone assignments','<p>'+esc(label(l))+' has missing or incompatible color entities. Open Shape to review its outputs.</p>')
      return null
    }
    for(const [index,entity] of (links||[parent]).entries()){
      if(seen.has(entity)){
        modal('Duplicate output','<p>'+esc(entity)+' is assigned twice. Remove the extra fixture or change its zone assignment.</p>')
        return null
      }
      seen.add(entity)
      targets.push({l,i,entity,zone:links?index:undefined})
    }
  }
  return targets
}

const shapeLabels={point:'Bulb',wall:'Wall light',bar:'Light bar',strip:'Strip',tv3:'TV · 3 sides',tv4:'TV · 4 sides'}
const shapeIcons={point:'Lights',wall:'wall',bar:'floor',strip:'straight',tv3:'openTV',tv4:'tv'}
Object.assign(shapes,{
  wall:'M7 3h10v18H7zM7 7h10M7 12h10M7 17h10',
  straight:'M2 10h20v4H2zM6 10v4m4-4v4m4-4v4m4-4v4',
  openTV:'M3 19V5h18v14'
})
function defaultSamples(kind){return {point:1,wall:3,strip:12,bar:8,tv3:12,tv4:16}[kind]||1}
function shapeChoices(){
  return Object.entries(shapeLabels).map(([kind,name])=>'<button type="button" data-shape="'+kind+'">'+icon(shapeIcons[kind])+name+'</button>').join('')
}
function mappingFields(id,p){
  if(!bindings[id])return
  const selector=$('sendMode'),rows=$('zoneRows')
  const selected=(p.zoneLinks||actualSegments(lookup(bindings[id]))||[]).slice()
  let previous='',key=''
  function refreshOutputs(a){
    const enabled=Number.isInteger(a.zones)&&a.zones>1&&a.zones<=10000&&a.mode==='rgb'
    $('outputFields').hidden=!enabled
    if(!enabled){key='';return}
    const n=a.zones
    const lan=localKey($('source').value),device=lookup(bindings[id])
    const segments=actualSegments(device)
    const known=!!(modelCode(device)||p.sku)
    const canSplit=!lan&&n<=32&&(!known||segments?.length===n||p.zoneLinks?.length===n)
    if(key!==n+':'+lan){
      const old=key?selector.value:null
      key=n+':'+lan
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
      lan?'Standard LAN sends one color. '+(n<=64?'Turn on Animate zones above to try streaming a color to each zone.':'Zone streaming supports up to 64 zones.'):
      'This entity receives one color. The numbered zones show where it samples the canvas.'+(n>32?' Separate outputs support up to 32 zones.':'')
    if(!split||previous===n)return
    previous=n
    const available=directory.filter(d=>d.mode==='rgb'&&d.entity!==bindings[id]&&(!known||selected.includes(d.entity)))
    rows.innerHTML=Array.from({length:n},(_,z)=>{
      const choices={'':'Select a color entity'}
      if(selected[z])choices[selected[z]]=selected[z]+' · Missing'
      for(const d of available)choices[d.entity]=d.entity+(d.available?'':' · Unavailable')
      return '<label class="field">Zone '+(z+1)+'<select data-zone="'+z+'">'+opts(choices,selected[z]||'')+'</select></label>'
    }).join('')
    rows.onchange=e=>{selected[+e.target.dataset.zone]=e.target.value}
  }
  function save(a){
    if(a.zones<=1||a.mode!=='rgb')return ''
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

// Draw a ribbed head and an illuminated diffuser along the same axis that
// the sampler uses. Endpoint 0 is the housing, independent of wiring order.
function drawWall(pts,map,base,l,selected,text,level){
  let [a,b]=pts,len=dist(a,b),width=clamp(len*.37,18,78)
  ctx.save()
  ctx.translate(...a);ctx.rotate(Math.atan2(b[1]-a[1],b[0]-a[0])-Math.PI/2)
  function body(x,y,w,h,r,fill){
    ctx.beginPath();ctx.roundRect(x,y,w,h,r);ctx.fillStyle=fill;ctx.fill()
  }
  body(-width/2-2,-2,width+4,len+4,6,selected?'#e6dbff':'#646578')
  body(-width/2,0,width,len,5,'#14141c')
  for(let x=-width/2+4;x<width/2-2;x+=3)body(x,3,1,Math.max(1,len*.16-6),.5,'#494954')
  const step=len*.84/l.zones
  for(let j=0;j<l.zones;j++){
    const z=l.flip?l.zones-j-1:j
    const color=level&&l.zones>1?map.color(z):base
    const top=len*.16+j*step
    ctx.shadowColor=color;ctx.shadowBlur=12
    body(-width/2+2,top,width-4,Math.max(1,step-2),3,color)
    ctx.shadowBlur=0
    const sheen=ctx.createLinearGradient(-width/2,0,width/2,0)
    sheen.addColorStop(0,'#0004');sheen.addColorStop(.4,'#ffffff44');sheen.addColorStop(1,'#0003')
    body(-width/2+2,top,width-4,Math.max(1,step-2),3,sheen)
  }
  ctx.restore()
  if(selected&&len>=72)for(let z=0;z<l.zones;z++){
    const [x,y]=map.position(z)
    ctx.save();ctx.beginPath();ctx.arc(x*board.clientWidth,y*board.clientHeight,8,0,7)
    ctx.fillStyle='#131320b8';ctx.fill();text(z+1,x*board.clientWidth,y*board.clientHeight,'white',11);ctx.restore()
  }
  return width
}
