'use strict'
// The zone count describes the preview. It is independent of the LED count and
// never creates Home Assistant entities. The light library is in models.js.
// A light can ignore every packet with more colors than it takes. Govee's desktop
// app sends 10, so models without a known count never get more.
const SAFE_STREAM=10
function modelCode(d){
  return (d?.model||'').toUpperCase().replaceAll('_',' ').match(/\b[BHR][A-Z0-9]{4,6}\b/g)?.find(s=>fixtureLibrary[s])
}
// ZHA and deCONZ report the radio's model ID and its maker. A Hue bridge puts
// the ID after the product name. Zigbee2MQTT sends a description that needs no
// lookup.
function zigbeeName(d){
  const model=(d?.model||'').replace(/\s+/g,' ').trim(),find=key=>zigbeeLibrary.get(key)
  return find(model+'|'+(d?.manufacturer||'').trim())||find(model)||
    model.split(' ').filter(word=>word.length>4&&/\d/.test(word)).map(find).find(Boolean)
}
// Resolve missing registry models only against full controller IDs. A
// second controller with the same ID but another SKU makes this ambiguous.
function resolveControllers(){
  for(const d of directory){
    if(!d.lanId)continue
    const matches=lanLights.filter(l=>l.lanId===d.lanId)
    if(matches.length===1)d.lanKey=matches[0].entity
    else delete d.lanKey
  }
}
function exactModel(d){
  return modelCode(lookup(d?.lanKey))||modelCode(d)
}
// Lights made of separate pieces take one color per piece, without a blend.
function separate(id,key,count){
  const spec=fixtureLibrary[exactModel(lookup(key))||profileFor(id).sku]
  return !!spec?.separate&&count===spec.stream
}
// How many colors to stream to a light over LAN. Zero sends one color. Where the
// light sits on the canvas decides whether they differ. The library gives several
// zones only to models that are known to take several colors.
function streamCount(id,key){
  const p=profileFor(id),spec=fixtureLibrary[exactModel(lookup(key))||p.sku]
  if(!localKey(key)||p.mode!=='rgb'||p.zones<2)return 0
  const most=spec?.stream||SAFE_STREAM
  return p.zones===spec?.zones?most:Math.min(p.zones,most)
}
// The server links entries that several integrations made for one light.
function twins(d){
  return (d?.twins||[]).map(lookup).filter(Boolean)
}
// An entry can lack the model that its twin reports. Use the twin for the
// shape, even while its controller is offline. Never use this for routing.
function twinModel(d){
  if(!d||d.mode!=='rgb'||/\b[BHR]\d[A-Z0-9]{3,5}\b/i.test((d.model||'').replaceAll('_',' '))||d.segments)return
  const models=new Set(twins(d).filter(t=>t!==d).map(exactModel).filter(Boolean))
  if(models.size===1)return [...models][0]
}
function twinController(d){
  if(d?.lanKey||d?.lanId)return
  const found=twins(d).map(t=>lookup(t.lanKey)).filter(Boolean)
  if(found.length===1)return found[0]
}
// A Govee light that did not answer the scan. Home Assistant can report "on"
// long after a wall switch cuts the power. If no controller answers, LAN Control
// is probably not in use, and Home Assistant is the only source.
function silent(d){
  return !!lanLights.length&&!!(d.lanKey||d.lanId)&&!knownRoute(d)&&!actualSegments(d)
}
// Why an entry is not ready to use.
function notReady(d){
  const id=Object.keys(bindings).find(k=>bindings[k]===d.entity)
  const missing=id!=null&&localKey(routed(id))&&!lookup(routed(id))
  return !d.available?'Unavailable':
    missing||silent(d)?'No LAN reply. Check its power and LAN Control in Govee Home.':
    d.source==='Hue'&&/^(room|zone)$/i.test(d.model||'')?'Hue room or zone, not a single light.':
    !d.source?'Home Assistant does not say which integration it uses.':''
}
// Why the scan leaves out an entry that would control the same light twice.
function duplicateReason(d){
  if(d.hidden)return 'Hidden in Home Assistant'
  if(d.members)return 'Group of '+d.members.map(key=>lookup(key)?.name||key).join(', ')
  const linked=Object.values(bindings),all=twins(d)
  // Prefer an entry that works now. The server sorts the rest.
  const main=all.find(t=>linked.includes(t.entity))||all.find(knownRoute)||all.find(t=>!t.hidden&&!notReady(t))||all[0]
  if(main&&main!==d)return 'Same light as '+main.name+' · '+(knownRoute(main)?'Govee LAN':main.source)
  return ''
}
function manualReason(d){
  const saved=Object.values(bindings).includes(d.entity)
  return !saved&&duplicateReason(d)||notReady(d)
}
function inferredShape(d){
  if(!d)return
  const title=zigbeeName(d),layout=layoutOf(title||d.model)||(d.segments?'line':undefined)
  if(title||layout)return {title,kind:layout?'strip':'point',layout,zones:1}
}
function suggestedKind(d){
  return (fixtureLibrary[modelCode(d)]||inferredShape(d))?.kind||null
}
// How a new strip starts on the canvas.
function startLayout(id){
  const p=profileFor(id),d=lookup(bindings[id])
  const sku=exactModel(lookup(p.lan)||d)||p.sku||p.suggestedSku||twinModel(d)
  return (fixtureLibrary[sku]||inferredShape(d))?.layout
}
function actualSegments(d){
  return d?.segments||null
}
function knownRoute(d){
  return localKey(d?.entity)?d.entity:d?.lanKey&&lookup(d.lanKey)?d.lanKey:null
}
function fixtureDescription(d){
  const id=Object.keys(bindings).find(k=>bindings[k]===d.entity)
  if(id!=null&&profiles[id])return setupSummary(id)
  const model=exactModel(d)
  const path=knownRoute(d)?'Govee LAN':actualSegments(d)?actualSegments(d).length+' linked zones':d.source||'Home Assistant'
  const hint=twinModel(d)
  if(hint)return fixtureLibrary[hint].title+' (suggested) · '+path
  return model?fixtureLibrary[model].title+' · '+model+' · '+path:(zigbeeName(d)||capability(d))+' · '+path
}
function setupSummary(id){
  const p=profileFor(id),key=routed(id),local=localKey(key)
  const model=exactModel(lookup(key))||p.sku||modelCode(lookup(bindings[id]))
  const form=model?fixtureLibrary[model].title+' · '+model:p.suggestedSku?shapeLabels[p.kind]+' (suggested)':zigbeeName(lookup(key))||shapeLabels[p.kind]
  const source=lookup(key)?.source||'Home Assistant'
  const route=local?(lookup(key)?'Govee LAN':'LAN offline'):source+' · '+(p.zoneLinks?p.zoneLinks.length+' outputs':p.mode==='rgb'?'one color':modeNames[p.mode])
  return form+' · '+route
}
// Preserve existing bindings, including disconnected controllers. Never assign
// a LAN address by the model, friendly name, scan order or four-digit suffix.
function fixtureList(){
  const linked=new Set(Object.values(bindings)),claimed=new Set()
  const assigned=new Map(Object.entries(bindings).map(([id,key])=>[key,routed(id)]))
  const devices=[]
  // A saved LAN assignment can differ from an identity later reported
  // by HA. Reserve that profile for its actual destination. The other
  // controller must remain independently selectable in both pickers.
  const choices=directory.map(d=>{
    const dest=assigned.get(d.entity)
    return localKey(dest)&&d.lanKey&&dest!==d.lanKey?{...d,lanKey:dest}:d
  })
  // If several integrations share an exact controller key, prefer the saved
  // binding, then an available entry, even if the other name sorts first.
  const preferred=new Map()
  for(const d of choices){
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
  for(const d of choices){
    if(d.segmentOf&&!linked.has(d.entity)&&actualSegments(lookup(d.segmentOf)))continue
    if(d.lanKey&&(preferred.get(d.lanKey)!==d||claimed.has(d.lanKey))&&!linked.has(d.entity))continue
    if(d.lanKey)claimed.add(d.lanKey)
    const source=assigned.get(d.entity)
    const lan=source?localKey(source)&&lookup(source):lookup(knownRoute(d))
    devices.push(lan?{...d,available:true,on:lan.on}:d)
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
  const sku=exactModel(item)||p.sku
  if(sku){p.sku=sku;delete p.suggestedSku}
  const hint=!sku&&twinModel(d)
  const spec=fixtureLibrary[sku||hint]||inferredShape(d)
  const parts=local?null:actualSegments(d)
  // Existing custom paths and explicit output maps take precedence.
  const simple=p.kind==='point'&&!p.leds&&p.zones===1
  if(!p.manualShape&&!p.zoneLinks&&p.sampleZone==null&&(simple||p.automatic)){
    if(spec||parts){
      p.kind=spec?.kind||'strip'
      p.zones=parts?.length||spec.zones
      p.automatic=true
      if(hint)p.suggestedSku=hint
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
  resolveControllers()
  const before=JSON.stringify(profiles)
  for(const [id,key] of Object.entries(bindings))autoProfile(+id,lookup(key)||lookup(routed(id)))
  if(before!==JSON.stringify(profiles)){
    prepareLayout()
    workspaceStore.setItem('deviceProfilesV1',JSON.stringify(profiles))
    workspaceStore.setItem('ledPathsV1',JSON.stringify(routes))
    storeLayout()
  }
}
