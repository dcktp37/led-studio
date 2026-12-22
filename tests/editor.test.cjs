// Exercise actual editor startup, storage and service payloads without a browser.
const fs = require('node:fs')
const vm = require('node:vm')
const assert = require('node:assert/strict')

let workspace = {rev:0,data:{},preview:true}, calls=[], published=[], publishError='', companion=false
function editor(){
  const elements = new Map()
  const noop = ()=>{}
  const make = ()=>({
    style:{setProperty:noop},classList:{toggle:noop},clientWidth:360,clientHeight:220,
    querySelector:()=>({classList:{toggle:noop}}),querySelectorAll:()=>[],
    getContext:()=>({createImageData:()=>({})}),parentNode:{},addEventListener:noop,
    showModal(){this.open=true}, close(){this.open=false},select:noop,focus:noop
  })
  const get = id=>{
    if(!elements.has(id))elements.set(id,make())
    return elements.get(id)
  }
  const document = {
    getElementById:get,createElement:make,querySelectorAll:()=>[],addEventListener:noop,
    body:{append(script){load(script.src);script.onload()}}
  }
  const send = async (path,opts)=>{
    const payload = opts.body && JSON.parse(opts.body)
    assert.equal(opts.headers['X-LED-Studio'],'1')
    let result
    switch(path){
      case './api/workspace':
        if(payload){
          assert.equal(payload.rev,workspace.rev)
          workspace.data=payload.data
          workspace.rev++
        }
        result=structuredClone(workspace)
        break
      case './api/playback':
        if(payload)calls.push(payload)
        result=payload?.action==='start'?{active:true,sent:0,failed:0,late:0,
          tracks:payload.targets.map(t=>({entity:t.entity,state:'running',sent:0,failed:0,accepted:0,late:0}))}:{active:false,tracks:[]}
        break
      case './api/govee': result=[];break
      case './api/lights':
        result=[{entity:'light.wall',name:'Wall <test>',mode:'rgb',available:true,...(companion?{companion:true}:{})}]
        break
      case './api/publish':
        if(publishError)return {ok:false,json:async()=>({error:publishError})}
        published.push(payload)
        result=payload.remove?{removed:true}:{name:payload.name}
        break
      case './api/apply':
        calls.push(payload)
        result={results:[{entity:'light.wall',accepted:true}]}
        break
      default:throw Error('Unexpected request')
    }
    return {ok:true,json:async()=>result}
  }
  const ctx = vm.createContext({window:{addEventListener:noop,scrollTo:noop},document,
    console,structuredClone,matchMedia:()=>({matches:true}),ResizeObserver:class{observe(){}},
    requestAnimationFrame:()=>1,setTimeout:noop,clearTimeout:noop,AbortSignal,fetch:send})
  const run = src=>vm.runInContext(src,ctx)
  const load = src=>run(fs.readFileSync('led_studio/web/'+src,'utf8'))
  return {run,get,start:()=>load('ha.js')}
}
// One light, saved to that light, without disturbing the room.
async function effects(){
  const other={entity:'light.desk',name:'Desk',mode:'rgb',available:true}
  workspace={rev:0,data:{},preview:false}
  companion=false
  let app=editor()
  await app.start()
  app.run('updateLayout([{device:directory[0],checked:true}])')
  const room=app.run('snapshot()')
  app.run("switchMode('effect')")
  assert.equal(app.run('state.lights.length'),0)
  assert.match(app.get('modeHint').textContent,/one light/)
  app.run('saveDesign()')
  assert.match(app.get('toast').textContent,/Choose a light/)
  const save=async name=>{
    app.get('name').value=name
    await app.get('saveForm').onsubmit({preventDefault(){}})
  }
  // Only one light, whichever way it is added.
  app.run('directory.push('+JSON.stringify(other)+');updateLayout(directory.map(device=>({device,checked:true})))')
  assert.equal(app.run('state.lights.length'),1)
  assert.equal(app.run('bindings[state.lights[0].id]'),'light.desk')
  app.run("place(+Object.keys(bindings).find(k=>bindings[k]==='light.wall'))")
  assert.equal(app.run('state.lights.length+bindings[state.lights[0].id]'),'1light.wall')
  // Without the integration the design is kept, and nothing is sent.
  assert.match(app.get('modeHint').textContent,/integration/)
  app.run('saveDesign()')
  await save('Glow')
  assert.match(app.get('modal').innerHTML,/Saved in LED Studio only/)
  assert.equal(published.length,0)
  app.run('directory.forEach(d=>d.companion=true)')
  await app.run('saveDesign()')
  assert.equal(published.length,1)
  const [first]=published
  assert.equal(first.name,'Glow')
  assert.equal(first.period_ms,8500)
  assert.equal(first.target.entity,'light.wall')
  assert.equal(first.target.interval_ms,500)
  assert.equal(first.target.frames.length,256)
  assert.equal(app.run("scenes.length+openItem().light.entity"),'1light.wall')
  // A failed update says so, and the saved card stays honest until retried.
  publishError='Offline'
  await app.run('change(()=>state.level=20);saveDesign()')
  assert.match(app.run('latestError'),/not on the light. Offline/)
  assert.match(app.run('itemCard(scenes[0],0)'),/older version/)
  publishError=''
  await app.run('saveDesign()')
  assert.equal(app.run('latestError'),'')
  assert.equal(published.at(-1).target.level,20)
  assert.match(app.run('itemCard(scenes[0],0)'),/Saved to light/)
  // Renaming adds the new name before removing the old one.
  app.run('nameDialog()')
  await save('Ember')
  assert.deepEqual(published.slice(-2).map(p=>[p.name,!!p.remove]),[['Ember',false],['Glow',true]])
  assert.equal(app.run('scenes.length'),1)
  // Another light starts a new effect. The same name is fine there.
  app.run("place(+Object.keys(bindings).find(k=>bindings[k]==='light.desk'))")
  assert.equal(app.run('openItem()'),undefined)
  app.run('saveDesign()')
  await save('Ember')
  assert.equal(app.run('scenes.length'),2)
  assert.equal(published.at(-1).target.entity,'light.desk')
  assert.equal(published.filter(p=>p.remove).length,1)
  // Direct lights and separate zones cannot hold effects yet.
  app.run("profiles[state.lights[0].id].lan='govee.test'")
  assert.match(app.run('effectProblem()'),/directly over Govee LAN/)
  app.run("delete profiles[state.lights[0].id].lan")
  // Both drafts survive a mode change and a reload.
  app.run("switchMode('room')")
  assert.equal(app.run('snapshot()'),room)
  app.run("switchMode('effect')")
  await app.run('flushWorkspace()')
  companion=true
  app=editor()
  await app.start()
  assert.equal(app.run('editorMode+state.lights.length'),'effect1')
  assert.equal(app.run('openItem().name'),'Ember')
  app.run("switchMode('room')")
  assert.equal(app.run('snapshot()'),room)
  // Deleting removes it from the light first, and never strands it silently.
  app.run("go('Saved')")
  assert.match(app.get('other').innerHTML,/Rooms[^]*No saved rooms[^]*Light effects[^]*Ember/)
  publishError='Offline'
  app.run('removeScene(0)')
  await app.get('delete').onclick()
  assert.equal(app.run('scenes.length'),2)
  assert.equal(app.get('delete').textContent,'Delete here only')
  await app.get('delete').onclick()
  assert.equal(app.run('scenes.length'),1)
  publishError=''
  app.run('removeScene(0)')
  await app.get('delete').onclick()
  assert.equal(app.run('scenes.length'),0)
  assert.equal(published.at(-1).remove&&published.at(-1).target.entity,'light.wall')
}
;(async()=>{
  let app=editor()
  await app.start()
  assert.equal(app.run('latestError'),'')
  assert.equal(app.run('directory.length'),1)
  assert.equal(app.run('state.lights.length'),0)
  assert.equal(app.run('myDevices().length'),0)
  assert.equal(app.get('linkIntro').hidden,false)
  assert.equal(app.get('stream').hidden,true)
  app.run("go('Devices')")
  assert.match(app.get('other').innerHTML,/Choose manually · 1/)
  app.run('manualPicker()')
  assert.match(app.get('rows').innerHTML,/light.wall/)
  assert.doesNotMatch(app.get('other').innerHTML,/Floor lamp|TV backlight/)
  app.run("directory.push({entity:'light.switch',mode:'binary',available:true,name:'RGB strip'},{entity:'light.dimmer',mode:'dim',available:true,name:'Dimmer'})")
  app.run("manualPicker()")
  assert.doesNotMatch(app.get('rows').innerHTML,/light.switch|light.dimmer/)
  app.run("setWhiteFilter(true);manualPicker()")
  assert.match(app.get('rows').innerHTML,/light.dimmer/)
  assert.doesNotMatch(app.get('rows').innerHTML,/light.switch/)
  app.run('homeScanAction(1);setWhiteFilter(false);homeScanAction(2)')
  assert.equal(app.run("state.lights.length"),0)
  app.run('updateLayout([{device:directory[0],checked:true}])')
  await app.run('flushWorkspace()')
  assert.equal(app.run('bindings[state.lights[0].id]'),'light.wall')
  assert.equal(app.get('linkIntro').hidden,true)
  assert.equal(calls.length,0)
  // An older, unedited animation was saved automatically in alpha.3.
  const draft=JSON.parse(fs.readFileSync('tests/legacy-draft.json','utf8'))
  workspace={rev:0,data:{ledDraft2:JSON.stringify(draft),ledScenesV1:JSON.stringify([{name:'Example',state:draft}])},preview:true}
  app=editor()
  await app.start()
  assert.equal(app.run('state.lights.length'),0)
  assert.equal(app.run('scenes[0].state.lights.length'),5)
  // A user moved one placeholder. Keep the edited layout and offer removal.
  draft.lights[0].path[0][0]=.43
  workspace.data.ledDraft2=JSON.stringify(draft)
  app=editor()
  await app.start()
  assert.equal(app.run('state.lights.length'),5)
  assert.equal(app.get('oldExamples').hidden,false)
  app.run('removeExamples();manualPicker()')
  app.get('rows').onchange({target:{checked:true,value:'0'}})
  app.get('addSelected').onclick()
  await app.run('flushWorkspace()')
  assert.match(app.get('members').innerHTML,/Wall &lt;test&gt;/)
  await app.run('playDesign()')
  assert.match(app.get('modal').innerHTML,/Preview only/)
  assert.equal(calls.length,0)
  app.run('saveDesign()')
  app.get('name').value='Test room'
  await app.get('saveForm').onsubmit({preventDefault(){}})
  // Save updates the open room without asking again. Undo keeps the link.
  app.run("change(()=>state.level=40)")
  await app.run('saveDesign()')
  assert.equal(app.run('scenes[0].state.level'),40)
  assert.equal(app.run("scenes.filter(s=>s.name==='Test room').length"),1)
  assert.equal(app.run("historyStep(back,forward);openItem()===scenes[0]&&state.level===82"),true)
  await app.run('saveDesign()')
  app.run('nameDialog()')
  app.get('name').value='test ROOM'
  app.get('saveNew').onclick()
  assert.match(app.get('nameError').textContent,/already used/)
  app.get('name').value='Second room'
  await app.get('saveNew').onclick()
  assert.equal(app.run("openItem().name+'|'+scenes[1].name"),'Second room|Test room')
  app.run('removeScene(0)')
  await app.get('delete').onclick()
  assert.equal(app.run('openItem()'),undefined)
  await app.run('flushWorkspace()')
  workspace.preview=false
  app=editor()
  await app.start()
  assert.equal(app.run('latestError'),'')
  assert.equal(app.run('scenes[0].name'),'Test room')
  assert.equal(app.run('state.lights.length'),1)
  assert.equal(app.run('bindings[state.lights[0].id]'),'light.wall')
  assert.equal(app.get('stream').hidden,false)
  assert.equal(app.get('linkIntro').hidden,true)
  assert.equal(app.get('oldExamples').hidden,true)
  app.run("go('Devices');go('Saved');loadScene(0)")
  assert.equal(calls.length,0)
  await app.run('playDesign()')
  assert.equal(calls.length,1)
  const [target] = calls[0].targets
  assert.equal(calls[0].duration,0)
  assert.equal(target.entity,'light.wall')
  assert.equal(target.level,82)
  assert.equal(target.interval_ms,500)
  assert.equal(app.run('running.active'),true)
  await app.run('playDesign()')
  assert.equal(calls.length,1)
  await app.run('stopPlayback()')
  assert.equal(calls.length,2)
  const phase = app.run('state.motion.phase')
  const cycle = app.run("sampleCycle([{entity:'light.wall',mode:'rgb',interval_ms:500,i:0}],30)")
  assert.equal(cycle.period_ms,8500)
  assert.equal(cycle.targets[0].frames.length,256)
  assert.deepEqual(JSON.parse(JSON.stringify(cycle.targets[0].frames)),target.frames)
  assert.notDeepEqual(cycle.targets[0].frames[0],cycle.targets[0].frames[128])
  assert.equal(app.run("state.motion.phase"),phase)
  // Rates share the Home Assistant budget. Cloud lights stay slow, and lights
  // that cannot play are skipped with a reason instead of failing the room.
  app.run(`
    const link=(entity,extra={},light={})=>{
      directory.push({entity,name:entity,mode:'rgb',available:true,...extra})
      const l={...structuredClone(state.lights[0]),...light}
      state.lights.push(l)
      return {l,i:state.lights.length-1,entity}
    }
    const keep=state.lights.slice(),known=directory.length
    let links=[...outputLinks(),...Array.from({length:4},(_,n)=>link('light.fast'+n))]
    const rates=()=>playPlan(links).tracks.map(t=>t.interval_ms).join()
  `)
  assert.equal(app.run('rates()'),'1000,1000,1000,1000,1000')
  app.run("links=[links[0],link('light.cloud',{source:'Govee'}),link('light.fixed',{},{color:'#ff0000'}),link('light.gone',{available:false}),link('light.dark',{},{on:false}),link('light.changed',{mode:'white'})]")
  assert.equal(app.run('rates()'),'500,15000,5000')
  assert.match(app.run("playPlan(links).skipped.join('|')"),/unavailable.*off in this design.*capabilities changed/)
  app.run("state.motion.paused=true;const moving=state.motion;state.motion=null")
  assert.equal(app.run('rates()'),'5000,5000,5000')
  app.run('state.motion=moving;state.lights=keep;directory.splice(known)')
  app.run("state.native={id:1,name:'<example>'};transport()")
  assert.match(app.get('transport').innerHTML,/&lt;example&gt;/)
  // Compare real output packets against exact field samples, not the fixture's name.
  assert.equal(app.run("suggestedKind({name:'Front Light'})"), null)
  assert.equal(app.run("suggestedKind({model:'Outdoor Wall Light H7075'})"), 'wall')
  assert.equal(app.run("suggestedKind({model:'H70750'})"), null)
  app.run(`
    const testLight=state.lights[0], p=profiles[testLight.id]
    Object.assign(p,{kind:'wall',zones:3})
    useProfile(testLight.id,p)
    syncLight(testLight,false)
    state.field='y'
    state.motion=optionsFor(0)
    state.colors=effectStops(0)
    const samples=()=>[0,1,2].map(z=>output(0,z).c)
    const initialBands=samples()
  `)
  assert.equal(app.run("new Set(initialBands).size"),3)
  assert.equal(app.run("initialBands[0]===colorAt(state.motion,.5,.29+.42*(.16+.84/6))"),true)
  assert.equal(app.run("p.sampleZone=2;output(0).c===initialBands[2]"),true)
  assert.equal(app.run("p.flip=true;syncLight(testLight);output(0).c===initialBands[0]"),true)
  app.run("delete p.sampleZone;p.flip=false;syncLight(testLight);adjustLight(0,'turn')")
  assert.equal(app.run("new Set(samples()).size"),1)
  assert.equal(app.run("state.field='x';new Set(samples()).size"),3)
  assert.equal(app.run("const beforeMove=samples()[0];testLight.path=translate(testLight.path,.1,0);beforeMove!==samples()[0]"),true)
  app.run(`
    p.zoneLinks=['light.top','light.mid','light.base']
    directory.push(...p.zoneLinks.map(entity=>({entity,available:true,mode:'rgb'})))
    const mapped=outputLinks().map(t=>({...t,mode:'rgb',interval_ms:2000}))
    const packets=sampleCycle(mapped,30)
  `)
  await app.run('playDesign()')
  const sent=calls.at(-1).targets
  assert.deepEqual(Array.from(sent,t=>t.entity),['light.top','light.mid','light.base'])
  assert.equal(new Set(sent.map(t=>t.frames[0].join())).size,3)
  sent.forEach((t,index)=>{
    assert.deepEqual(t.frames,JSON.parse(JSON.stringify(app.run('packets.targets['+index+'].frames'))))
    assert.notDeepEqual(t.frames[0],t.frames[80])
  })
  await app.run('stopPlayback()')
  assert.equal(app.run("p.zoneLinks[1]=p.zoneLinks[0];outputLinks()"),null)
  assert.equal(app.run("p.zoneLinks[1]='light.unlinked';outputLinks()"),null)
  assert.equal(app.run("delete p.zoneLinks;outputLinks().length"),1)
  app.run(`
    p.lan='govee.0123456789abcdef'
    p.zoneLinks=['light.top','light.mid','light.base']
    const localTracks=outputLinks().map(t=>({...t,mode:'rgb',interval_ms:200}))
    const dv=sampleCycle(localTracks,30).targets
  `)
  assert.equal(app.run('dv.length===1&&dv[0].dreamview&&dv[0].entity===p.lan&&dv[0].zones===3'),true)
  assert.equal(app.run('dv[0].frames.every((f,j)=>f.every((c,z)=>c.join()===packets.targets[z].frames[j].join()))'),true)
  assert.equal(app.run('sampleCycle([{...localTracks[0],interval_ms:500}],30).targets[0].dreamview'),undefined)
  // A direct light streams zones only after it was turned on for that light.
  app.run(`
    lanLights=[{entity:p.lan,name:'Direct',mode:'rgb',available:true}]
    const plan=()=>playPlan(outputLinks()).tracks[0].interval_ms
  `)
  assert.equal(app.run('plan()'),500)
  assert.equal(app.run('p.animateZones=true;plan()'),100)
  app.run("delete p.animateZones;lanLights=[];delete p.lan;delete p.zoneLinks")
  app.run("state.motion=null;state.field='x';state.colors=[{x:0,c:'#000000'},{x:1,c:'#ffffff'}]")
  assert.equal(app.run("samples().every((c,z)=>c===sample(lightMap(testLight,0).position(z)[0]))"),true)
  app.run("p.kind='tv4';p.corner=1;p.zones=12;syncLight(testLight);const tvMap=lightMap(testLight,0)")
  assert.equal(app.run("dist(tvMap.at(0),testLight.path[1])<1e-9"),true)
  assert.equal(app.run("p.flip=true;syncLight(testLight);dist(tvMap.position(0),lightMap(testLight,0).position(11))<1e-9"),true)
  const sends=calls.length
  // Simulate two identical wall lights and four local controllers.
  workspace={rev:0,data:{},preview:true}
  app=editor()
  await app.start()
  app.run(`
    updateLayout([{device:directory[0],checked:true}])
    const placed=state.lights[0],original=placed.path[0].slice()
    const lan=(model,id)=>({model,entity:'govee.'+id,name:'A light',mode:'rgb',available:true})
    lanLights=[lan('H707C','roof'),lan('H7075','side'),lan('H61E0','strip'),lan('H6167','tv')]
    directory[0].model='H7075'
    directory[0].lanKey='govee.front'
    directory.push({...directory[0],entity:'light.side',lanKey:'govee.side'})
    reconcileFixtures()
  `)
  assert.equal(app.run('placed.kind'),'wall')
  assert.equal(app.run('placed.zones'),3)
  assert.equal(app.run('dist(center(placed.path),original)<1e-8'),true)
  assert.equal(app.run('routed(placed.id)'),'light.wall')
  assert.equal(app.run('fixtureList().length'),5)
  app.run("updateLayout(fixtureList().filter(d=>d.entity!==bindings[placed.id]).map(device=>({device,checked:true})))")
  assert.equal(app.run("state.lights.map(l=>l.kind).join()"),'wall,wall,strip,strip,tv4')
  assert.equal(app.run("state.lights.map(l=>l.zones).join()"),'3,3,24,15,10')
  assert.equal(app.run("outputLinks().map(t=>t.entity).join()"),'light.wall,govee.side,govee.roof,govee.strip,govee.tv')
  app.run(`
    lanLights.push(lan('H7075','front'))
    reconcileFixtures()
    placed.path=[[.23,.6],[.77,.6]]
    profiles[placed.id].flip=true
    prepareLayout()
    reconcileFixtures()
  `)
  assert.equal(app.run('routed(placed.id)'),'govee.front')
  assert.equal(app.run('placed.flip&&placed.path[0][0]===.23'),true)
  app.run('lanLights=[];reconcileFixtures()')
  assert.equal(app.run('routed(placed.id)'),'govee.front')
  assert.equal(calls.length,sends)
  // A model-less HA alias was saved before the Govee controller was seen.
  workspace={rev:0,data:{},preview:true}
  app=editor()
  await app.start()
  app.run(`
    const home=(entity,name,extra={})=>({entity:'light.'+entity,name,mode:'rgb',available:true,...extra})
    const strip=home('fixture','Test lights')
    directory=[strip,home('door','Door',{model:'H7075'}),home('side','Side',{model:'H7075',lanKey:'govee.side'})]
    updateLayout([directory[1],directory[0],directory[2]].map(device=>({device,checked:true})))
    const placed=state.lights[1],pos=center(placed.path),id=placed.id
    const lan=(model,key)=>({model,entity:'govee.'+key,name:'Govee '+model+' · 1234',ip:'10.0.0.1',mode:'rgb',available:true})
    lanLights=[lan('H61E0','strip'),lan('H7075','side'),lan('H6167','tv'),lan('H707C','roof')]
    const identified=home('fixture_2','Test lights',{lanCandidates:['govee.strip','govee.other']})
    directory.push(identified)
    reconcileFixtures()
    go('Devices')
  `)
  assert.equal(app.get('other').innerHTML.match(/class="card scanRow"/g).length,4)
  assert.match(app.get('other').innerHTML,/Saved outside this scan · 2/)
  const scanHtml=app.get('other').innerHTML.split('<details id="outsideScan">')[0]
  assert.doesNotMatch(scanHtml,/>Door</)
  assert.equal(scanHtml.match(/data-kind="strip"/g).length,2)
  assert.equal(scanHtml.match(/data-kind="wall"/g).length,1)
  assert.equal(scanHtml.match(/data-kind="tv4"/g).length,1)
  assert.match(app.get('other').innerHTML,/M1 strip|Strip · H61E0/)
  assert.equal(app.run('placed.kind'), 'strip')
  assert.equal(app.run('placed.zones'),15)
  assert.equal(app.run('dist(center(placed.path),pos)<1e-8'),true)
  assert.equal(app.run('routed(id)'),'light.fixture')
  assert.equal(app.run('routed(state.lights[0].id)'),'light.door')
  assert.equal(app.run('routed(state.lights[2].id)'),'govee.side')
  assert.equal(app.run("fixtureDescription(identified)"),'M1 strip · H61E0 · Govee LAN')
  assert.equal(app.run("lanLights.push(lan('H707C','other'));resolveControllers();identified.lanKey"),undefined)
  assert.equal(app.run("lanLights.pop();resolveControllers();scanEntry(lanLights[0],fixtureList()).review"),app.run("id"))
  assert.equal(app.run("directory.push(home('fixture_3','Test lights'));siblingController(strip)"),undefined)
  app.run("directory.pop();scanAction(0)")
  assert.equal(app.run("routed(id)"),'light.fixture')
  app.get('pairLan').onclick()
  assert.equal(app.run("routed(id)"),'govee.strip')
  assert.equal(app.run("bindings[id]"),'light.fixture')
  assert.equal(app.run("myDevices().length"),3)
  assert.equal(app.run("scanEntry(lanLights[0],fixtureList()).saved"),app.run("id"))
  assert.equal(app.run("fixtureList().filter(d=>d.lanKey==='govee.strip'||d.entity==='govee.strip').length"),0)
  app.run("scanAction(0,true)")
  assert.equal(app.run("selected===id&&page==='Studio'&&state.lights.length===3"),true)
  app.run("scanAction(2)")
  assert.equal(app.run("state.lights.at(-1).kind"),'tv4')
  assert.equal(app.run("state.lights.at(-1).zones"),10)
  assert.equal(app.run("profiles[id].manualShape=true;profiles[id].zones=7;reconcileFixtures();profiles[id].zones"),7)
  assert.equal(calls.length,sends)
  // An old manual assignment must never make two scanned wall lights
  // open the same saved profile, even if HA later supplies a different ID.
  workspace={rev:0,data:{},preview:true}
  app=editor()
  await app.start()
  app.run(`
    updateLayout([{device:directory[0],checked:true}])
    const id=state.lights[0].id
    profiles[id].lan='govee.b'
    profiles[id].manualRoute=true
    directory[0].lanKey='govee.a'
    lanLights=['a','b'].map(n=>({entity:'govee.'+n,name:n,model:'H7075',mode:'rgb',available:true}))
    reconcileFixtures()
  `)
  assert.equal(app.run("scanEntry(lanLights[0],fixtureList()).saved"),undefined)
  assert.equal(app.run("scanEntry(lanLights[1],fixtureList()).saved===id"),true)
  app.run("scanAction(0,true)")
  assert.equal(app.run("routed(selected)"),'govee.a')
  assert.equal(app.run("routed(id)"),'govee.b')
  assert.equal(app.run("state.lights.length"),2)
  assert.equal(calls.length,sends)
  await effects()
  console.log('Passed LAN list, strip recognition, alias review and duplicate protection')
  console.log('Passed automatic discovery, geometry, routing and two identical fixtures')
  console.log('Passed zone sampling, movement, rotation, TV reversal, per-zone frames and playback')
  console.log('Passed editor initialization, import, preview guard, reload, saved rooms and playback')
  console.log('Passed mode switching and saving, renaming, moving and deleting light effects')
})().catch(e=>{console.error(e);process.exitCode=1})
