'use strict'
// The sample count describes the preview and experimental stream. It is
// independent of the LED count and never creates Home Assistant entities.
const fixtureLibrary={
  H7075:{title:'Outdoor wall light',kind:'wall',zones:3},
  H707C:{title:'Prism roofline',kind:'strip',zones:24},
  H61E0:{title:'M1 strip',kind:'strip',zones:15},
  H6167:{title:'TV backlight',kind:'tv4',zones:10},
  H6199:{title:'TV backlight',kind:'tv4',zones:16},
  H6076:{title:'Floor lamp',kind:'bar',zones:8}
}
function modelCode(d){
  return (d?.model||'').toUpperCase().match(/\bH[A-Z0-9]{4,6}\b/g)?.find(s=>fixtureLibrary[s])
}
function suggestedKind(d){
  return fixtureLibrary[modelCode(d)]?.kind||(d?.segments?'strip':null)
}
function actualSegments(d){
  if(modelCode(d)==='H7075'&&d?.segments?.length!==3)return null
  return d?.segments||null
}
function knownRoute(d){
  return localKey(d?.entity)?d.entity:d?.lanKey&&lookup(d.lanKey)?d.lanKey:null
}
function fixtureDescription(d){
  const model=modelCode(d)
  const path=knownRoute(d)?'Govee LAN':actualSegments(d)?actualSegments(d).length+' linked zones':'Home Assistant'
  return model?fixtureLibrary[model].title+' · '+model+' · '+path:capability(d)+' · '+path
}
function setupSummary(id){
  const p=profileFor(id),key=routed(id),local=localKey(key)
  const model=modelCode(lookup(key))||p.sku||modelCode(lookup(bindings[id]))
  const form=model?fixtureLibrary[model].title+' · '+model:shapeLabels[p.kind]
  const route=local?(lookup(key)?'Govee LAN':'LAN offline'):p.zoneLinks?'Home Assistant · '+p.zoneLinks.length+' outputs':'Home Assistant · one color'
  return form+' · '+route
}
// Preserve existing bindings, including disconnected controllers. Never assign
// a LAN address by the model, friendly name, scan order or four-digit suffix.
function fixtureList(){
  const linked=new Set(Object.values(bindings)),claimed=new Set()
  const devices=[]
  // If several integrations share an exact controller key, prefer the saved
  // binding, then an available entry, even if the other name sorts first.
  const preferred=new Map()
  for(const d of directory){
    if(!d.lanKey)continue
    const prev=preferred.get(d.lanKey)
    if(!prev||linked.has(d.entity)||(!linked.has(prev.entity)&&!prev.available&&d.available)){
      preferred.set(d.lanKey,d)
    }
  }
  for(const key of Object.keys(bindings)){
    const dest=routed(key)
    if(localKey(dest))claimed.add(dest)
  }
  for(const d of directory){
    if(d.segmentOf&&!linked.has(d.entity)&&actualSegments(lookup(d.segmentOf)))continue
    if(d.lanKey&&(preferred.get(d.lanKey)!==d||claimed.has(d.lanKey))&&!linked.has(d.entity))continue
    if(d.lanKey)claimed.add(d.lanKey)
    devices.push(knownRoute(d)?{...d,available:true,on:lookup(d.lanKey).on}:d)
  }
  for(const d of lanLights)if(!claimed.has(d.entity)||linked.has(d.entity))devices.push(d)
  return devices.sort((a,b)=>Number(!!knownRoute(b))-Number(!!knownRoute(a)))
}
function autoProfile(id,d){
  const p=profiles[id]
  if(!p||!d||d.mode!=='rgb'||p.mode!=='rgb')return
  const lan=knownRoute(d)
  if(!p.lan&&!localKey(d.entity)&&lan&&!p.manualRoute&&(!p.zoneLinks||p.autoSegments)&&
     !Object.keys(bindings).some(k=>+k!==id&&routed(k)===lan)){
    p.lan=lan
    if(p.autoSegments){delete p.zoneLinks;delete p.autoSegments}
  }
  const local=localKey(routed(id))
  const item=lookup(p.lan)||d
  const sku=modelCode(item)||p.sku
  if(sku)p.sku=sku
  const spec=fixtureLibrary[sku]
  const parts=local?null:actualSegments(d)
  // Existing custom paths and explicit output maps take precedence.
  const simple=p.kind==='point'&&!p.leds&&p.zones===1
  if(!p.manualShape&&!p.zoneLinks&&p.sampleZone==null&&(simple||p.automatic)){
    if(spec||parts){
      p.kind=spec?.kind||'strip'
      p.zones=parts?.length||spec.zones
      p.automatic=true
    }
  }
  if(parts&&!p.manualOutput&&!p.zoneLinks&&p.sampleZone==null&&p.zones===parts.length){
    p.zoneLinks=[...parts]
    p.autoSegments=true
  }
  routes[id]=local?'Govee LAN':'Home Assistant'
  useProfile(id,p)
}
function reconcileFixtures(){
  const before=JSON.stringify(profiles)
  for(const [id,key] of Object.entries(bindings))autoProfile(+id,lookup(key)||lookup(routed(id)))
  if(before!==JSON.stringify(profiles)){
    prepareLayout()
    workspaceStore.setItem('deviceProfilesV1',JSON.stringify(profiles))
    workspaceStore.setItem('ledPathsV1',JSON.stringify(routes))
    storeLayout()
  }
}
