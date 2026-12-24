// Exercise actual editor startup, storage and service payloads without a browser.
const fs = require('node:fs')
const vm = require('node:vm')
const assert = require('node:assert/strict')

let workspace = {rev:0,data:{},preview:true}, calls=[], items=[], itemError='', source={}
const idle=()=>({active:[],tracks:[],items:{},companion:null})
let player=idle()
function editor(){
  const elements = new Map()
  const noop = ()=>{}
  const make = ()=>({
    style:{setProperty:noop},classList:{toggle:noop},clientWidth:360,clientHeight:220,
    querySelector:()=>({classList:{toggle:noop}}),querySelectorAll:()=>[],
    getContext:()=>({createImageData:()=>({})}),parentNode:{},addEventListener:noop,
    showModal(){this.open=true}, close(){this.open=false},select:noop,focus:noop,replaceChildren:noop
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
        if(payload){
          calls.push(payload)
          player.active=player.active.filter(run=>run.id!==payload.id)
          if(payload.action==='start'){
            const targets=(payload.plan||items.findLast(item=>item.id===payload.id).plan).targets
            const lights=targets.map(t=>t.entity)
            const kind=payload.kind||'effect'
            player.active=player.active.filter(run=>run.kind!==kind||kind==='effect'&&!run.lights.some(l=>lights.includes(l)))
            player.active.push({id:payload.id,name:payload.name||'Saved',kind,elapsed:2,
              period_ms:payload.plan?.period_ms||8500,lights})
          }
          player.tracks=player.active.flatMap(run=>run.lights.map(entity=>({entity,item:run.id,state:'playing',
            accepted:1,failed:0,latency_ms:null,last_error:null,hz:2,route:'Home Assistant'})))
        }
        result=structuredClone(player)
        break
      case './api/items':
        if(itemError)return {ok:false,json:async()=>({error:itemError})}
        items.push(payload)
        if(payload.remove){
          delete player.items[payload.id]
          player.active=player.active.filter(run=>run.id!==payload.id)
        }else player.items[payload.id]=payload.hash
        result=structuredClone(player)
        break
      case './api/govee': result=[];break
      case './api/lights':
        result=[{entity:'light.wall',name:'Wall <test>',mode:'rgb',available:true,...source}]
        break
      default:throw Error('Unexpected request')
    }
    return {ok:true,json:async()=>result}
  }
  const ctx = vm.createContext({window:{addEventListener:noop,scrollTo:noop},document,
    console,structuredClone,matchMedia:()=>({matches:true}),ResizeObserver:class{observe(){}},
    requestAnimationFrame:()=>1,performance,setTimeout:noop,clearTimeout:noop,AbortSignal,fetch:send})
  const run = src=>vm.runInContext(src,ctx)
  const load = src=>run(fs.readFileSync('led_studio/web/'+src,'utf8'))
  return {run,get,start:()=>load('ha.js')}
}
const plain=value=>JSON.parse(JSON.stringify(value))
// One light, saved to that light, without disturbing the room.
async function effects(){
  source={source:'Zigbee · ZHA'}
  const other={entity:'light.desk',name:'Desk',mode:'rgb',available:true,...source}
  workspace={rev:0,data:{},preview:false,version:'1'}
  player=idle();items=[];calls=[]
  let app=editor()
  await app.start()
  const settle=()=>app.run('syncQueue')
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
  // Home Assistant switches need the integration. The app itself does not.
  assert.match(app.get('modeHint').textContent,/Install the LED Studio integration/)
  app.run("running.companion='0';modeHint()")
  assert.match(app.get('modeHint').textContent,/Update both/)
  app.run("running.companion='1';modeHint()")
  player.companion='1'
  assert.match(app.get('modeHint').textContent,/one light/)
  // Try it before saving. Saving keeps it on under its new name.
  assert.equal(app.get('stream').textContent,'Turn on')
  await app.run('playDesign()')
  assert.deepEqual([calls.length,calls[0].id,calls[0].kind],[1,'draft-effect','effect'])
  assert.match(app.get('toast').textContent,/On for 1 light$/)
  assert.equal(app.get('stream').textContent,'Update lights')
  app.run('saveDesign()')
  await save('Glow')
  assert.match(app.get('toast').textContent,/Saved for Wall/)
  assert.equal(items.length,1)
  const [first]=items
  assert.deepEqual([first.name,first.kind,first.plan.period_ms],['Glow','effect',8500])
  const [target]=first.plan.targets
  assert.deepEqual([target.entity,target.level,target.frames.length],['light.wall',82,256])
  assert.equal(app.run("scenes.length+openItem().id"),1+first.id)
  assert.deepEqual(calls.slice(1),[{action:'start',id:first.id}])
  await app.run('stopPlayback(openItem().id)')
  assert.equal(app.get('playStatus').hidden,true)
  // Nothing changed, so nothing is sent again.
  await app.run('saveDesign()')
  assert.equal(items.length,1)
  // A failed save says so, and the next one retries it.
  itemError='Offline'
  await app.run('change(()=>state.level=20);saveDesign()')
  assert.match(app.run('latestError'),/player. Offline/)
  itemError=''
  await app.run('saveDesign()')
  assert.equal(app.run('latestError'),'')
  assert.equal(items.at(-1).plan.targets[0].level,20)
  // Renaming keeps the same design, so it stays on.
  app.run('nameDialog()')
  await save('Ember')
  assert.deepEqual([items.at(-1).id,items.at(-1).name],[first.id,'Ember'])
  assert.equal(app.run('scenes.length'),1)
  // Another light starts a new effect. The same name is fine there.
  app.run("place(+Object.keys(bindings).find(k=>bindings[k]==='light.desk'))")
  assert.equal(app.run('openItem()'),undefined)
  app.run('saveDesign()')
  await save('Ember')
  assert.equal(app.run('scenes.length'),2)
  assert.equal(items.at(-1).plan.targets[0].entity,'light.desk')
  assert.ok(!items.some(item=>item.remove))
  // A direct route changes what the player needs, and works for effects too.
  const before=items.length
  app.run("lanLights=[{entity:'govee.test',name:'Direct',mode:'rgb',available:true}];profiles[state.lights[0].id].lan='govee.test'")
  await app.run('syncItems()')
  assert.equal(items.length,before+1)
  assert.deepEqual(plain(items.at(-1).plan.targets.map(t=>[t.entity,t.alias])),[['govee.test','light.desk']])
  // An update can correct the library. Saved designs must not keep the old colors.
  app.run("lanLights[0].model='H6076';Object.assign(profiles[state.lights[0].id],{kind:'strip',zones:14})")
  await app.run('syncItems()')
  assert.equal(items.at(-1).plan.targets[0].zones,14)
  app.run('fixtureLibrary.H6076.stream=12')
  await app.run('syncItems()')
  assert.equal(items.at(-1).plan.targets[0].zones,12)
  app.run('fixtureLibrary.H6076.separate=true')
  await app.run('syncItems()')
  assert.equal(items.at(-1).plan.targets[0].separate,true)
  const settled=items.length
  await app.run('syncItems()')
  assert.equal(items.length,settled)
  app.run("Object.assign(profiles[state.lights[0].id],{kind:'point',zones:1})")
  app.run("delete profiles[state.lights[0].id].lan;lanLights=[]")
  await app.run('syncItems()')
  // Turning on, then deleting, clears it from the player as well.
  await app.run('playItem(scenes[0].id)')
  assert.equal(app.run('isPlaying(scenes[0].id)'),true)
  assert.match(app.get('playStatus').innerHTML,/on for Desk/)
  await app.run('playItem(scenes[0].id)')
  assert.equal(app.run('isPlaying(scenes[0].id)'),false)
  // Both drafts survive a mode change and a reload.
  app.run("switchMode('room')")
  assert.equal(app.run('snapshot()'),room)
  app.run("switchMode('effect')")
  await app.run('flushWorkspace()')
  const old=app,sent=items.length
  // Desk is missing from this scan. Its good copy must stay.
  app=editor()
  await app.start()
  await settle()
  assert.equal(items.length,sent)
  assert.equal(app.run('editorMode+state.lights.length'),'effect1')
  assert.equal(app.run('openItem().name'),'Ember')
  app.run("switchMode('room')")
  assert.equal(app.run('snapshot()'),room)
  app.run("go('Saved')")
  assert.match(app.get('other').innerHTML,/Rooms[^]*No saved rooms[^]*Light effects[^]*Ember/)
  // Deleting removes the player's copy. An open older page cannot undo it.
  const gone=app.run('scenes[0].id')
  app.run('removeScene(0)')
  await app.get('delete').onclick()
  await settle()
  assert.equal(app.run('scenes.length'),1)
  assert.deepEqual(items.at(-1),{id:gone,remove:true})
  await old.run("running=structuredClone(running);delete running.items[scenes[0].id];syncItems()")
  assert.deepEqual(items.at(-1),{id:gone,remove:true})
  app.run('removeScene(0)')
  await app.get('delete').onclick()
  await settle()
  assert.deepEqual(items.at(-1),{id:first.id,remove:true})
  assert.deepEqual(player.items,{})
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
  // Sample and virtual lights from older versions are gone. The design stays.
  const draft=JSON.parse(fs.readFileSync('tests/legacy-draft.json','utf8'))
  const left={kind:'tv4',name:'Old lamp',mode:'rgb',zones:9,lan:'govee.old'}
  workspace={rev:0,data:{ledDraft2:JSON.stringify(draft),ledExtras:'[1,0,2]',
    deviceProfilesV1:JSON.stringify({0:left,14:left,16:left}),
    ledScenesV1:JSON.stringify([{name:'Example',state:draft}])},preview:true}
  app=editor()
  await app.start()
  assert.equal(app.run('latestError'),'')
  assert.equal(app.run('state.lights.length+scenes[0].state.lights.length+myDevices().length'),0)
  assert.equal(app.run('Object.keys(profiles).length'),0)
  assert.equal(app.run('state.colors.length'),draft.colors.length)
  assert.equal(app.get('linkIntro').hidden,false)
  assert.equal(app.get('tray').hidden,true)
  app.run('manualPicker()')
  app.get('rows').onchange({target:{checked:true,value:'0'}})
  app.get('addSelected').onclick()
  assert.equal(app.run('state.lights[0].id+profiles[14].kind'),'14point')
  assert.equal(app.get('tray').hidden,false)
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
  app.run("go('Devices');go('Saved');loadScene(0)")
  assert.equal(calls.length,0)
  await app.run('playDesign()')
  assert.equal(calls.length,1)
  const [target] = calls[0].plan.targets
  assert.deepEqual([calls[0].id,calls[0].kind,calls[0].name],[app.run('openItem().id'),'room','Test room'])
  assert.equal(target.entity,'light.wall')
  assert.equal(target.level,82)
  assert.equal(app.run('isPlaying(openItem().id)'),true)
  // The preview follows the lights, two of 8.5 seconds into the cycle here.
  // It runs by itself once an edit changes the speed.
  assert.ok(Math.abs(app.run('playedPhase(performance.now())')-2/8.5)<.1)
  assert.equal(app.run('state.motion.reverse=true;playedPhase(performance.now())<0'),true)
  assert.equal(app.run('state.motion.reverse=false;state.motion.speed*=2;playedPhase(performance.now())'),null)
  app.run('state.motion.speed/=2')
  // Pressing it again sends the current design. Stop is its own button.
  assert.equal(app.get('stream').textContent,'Update lights')
  await app.run('playDesign()')
  assert.equal(calls.length,2)
  await app.run('stopPlayback(openItem().id)')
  assert.deepEqual(calls[2],{action:'stop',id:calls[0].id})
  assert.equal(app.get('stream').textContent,'Play room')
  assert.equal(app.run('playedPhase(performance.now())'),null)
  // Samples start at the beginning of the cycle, wherever the preview is.
  const phase = app.run('state.motion.phase=.4')
  const cycle = plain(app.run("samplePlan(playPlan().tracks)"))
  assert.equal(cycle.period_ms,8500)
  assert.equal(cycle.targets[0].frames.length,256)
  assert.deepEqual(cycle.targets[0].frames,target.frames)
  assert.notDeepEqual(cycle.targets[0].frames[0],cycle.targets[0].frames[128])
  assert.equal(app.run("state.motion.phase"),phase)
  // Lights that cannot play are left out with a reason. One that is only
  // unavailable stays in, because the player keeps trying it.
  app.run(`
    const link=(entity,extra={},light={})=>{
      directory.push({entity,name:entity,mode:'rgb',available:true,...extra})
      const id=addModel()
      bindings[id]=entity
      profiles[id]={...profiles[state.lights[0].id],name:entity}
      state.lights.push({...structuredClone(state.lights[0]),id,...light})
    }
    const keep=state.lights.slice(),known=directory.length
    link('light.cloud',{source:'Govee'})
    link('light.fixed',{transition:true},{color:'#ff0000'})
    link('light.gone',{available:false})
    link('light.dark',{},{on:false})
    link('light.changed',{mode:'white'})
  `)
  const mixed=plain(app.run('({...playPlan(),plan:samplePlan(playPlan().tracks)})'))
  assert.deepEqual(mixed.plan.targets.map(t=>[t.entity.slice(6),t.frames.length,!!t.cloud,!!t.transition]),
    [['wall',256,false,false],['cloud',256,true,false],['fixed',1,false,true],['gone',256,false,false]])
  assert.match(mixed.skipped.join('|'),/off in this design.*· its color support changed/)
  assert.equal(app.run("const moving=state.motion;state.motion=null;samplePlan(playPlan().tracks).targets.every(t=>t.frames.length===1)"),true)
  app.run('state.motion=moving;state.lights=keep;directory.splice(known)')
  app.run("state.native={id:1,name:'<example>'};transport()")
  assert.match(app.get('transport').innerHTML,/&lt;example&gt;/)
  // Compare real output packets against exact field samples, not the fixture's name.
  assert.equal(app.run("suggestedKind({name:'Front Light'})"), null)
  assert.equal(app.run("suggestedKind({model:'Outdoor Wall Light H7075'})"), 'strip')
  assert.equal(app.run("suggestedKind({model:'H70750'})"), null)
  app.run(`
    const testLight=state.lights[0], p=profiles[testLight.id]
    Object.assign(p,{kind:'strip',zones:3})
    useProfile(testLight.id,p)
    syncLight(testLight,false)
    // A strip without a known model starts as a horizontal line.
    const flat=testLight.path[0][1]===testLight.path[1][1]
    testLight.path=[[.5,.29],[.5,.71]]
    state.field='y'
    state.motion=optionsFor(0)
    state.colors=effectStops(0)
    const samples=()=>[0,1,2].map(z=>output(0,z).c)
    const initialBands=samples()
  `)
  assert.equal(app.run('flat'),true)
  assert.equal(app.run("new Set(initialBands).size"),3)
  assert.equal(app.run("initialBands[0]===colorAt(state.motion,.5,.29+.42/6)"),true)
  assert.equal(app.run("p.sampleZone=2;output(0).c===initialBands[2]"),true)
  assert.equal(app.run("p.flip=true;syncLight(testLight);output(0).c===initialBands[0]"),true)
  app.run("delete p.sampleZone;p.flip=false;syncLight(testLight);adjustLight(0,'turn')")
  assert.equal(app.run("new Set(samples()).size"),1)
  assert.equal(app.run("state.field='x';new Set(samples()).size"),3)
  assert.equal(app.run("const beforeMove=samples()[0];testLight.path=translate(testLight.path,.1,0);beforeMove!==samples()[0]"),true)
  app.run(`
    p.zoneLinks=['light.top','light.mid','light.base']
    directory.push(...p.zoneLinks.map(entity=>({entity,available:true,mode:'rgb'})))
    const packets=samplePlan(playPlan().tracks)
  `)
  await app.run('playDesign()')
  const sent=calls.at(-1).plan.targets
  assert.deepEqual(Array.from(sent,t=>t.entity),['light.top','light.mid','light.base'])
  assert.equal(new Set(sent.map(t=>t.frames[0].join())).size,3)
  sent.forEach((t,index)=>{
    assert.deepEqual(t.frames,JSON.parse(JSON.stringify(app.run('packets.targets['+index+'].frames'))))
    assert.notDeepEqual(t.frames[0],t.frames[80])
  })
  await app.run('stopPlayback(designId())')
  assert.equal(app.run("p.zoneLinks[1]=p.zoneLinks[0];outputLinks().problem").includes('assigned twice'),true)
  assert.equal(app.run("p.zoneLinks[1]='light.unlinked';playPlan().problem").includes('Open Shape'),true)
  assert.equal(app.run("delete p.zoneLinks;outputLinks().links.length"),1)
  app.run(`
    p.lan='govee.0123456789abcdef'
    p.zoneLinks=['light.top','light.mid','light.base']
    const direct=()=>samplePlan(playPlan().tracks).targets[0]
    const zoned=direct()
    const model=(sku,kind,zones,extra={})=>{
      lanLights=[{entity:p.lan,name:'Direct',model:sku,mode:'rgb',available:true}]
      const before={...p}
      Object.assign(p,{kind,zones},extra);syncLight(testLight,false)
      const target=direct()
      for(const key in p)delete p[key]
      Object.assign(p,before);lanLights=[];syncLight(testLight,false)
      return target
    }
    const lamp=model('H6076','strip',16)
  `)
  // Known models get as many colors as they can show along their length.
  assert.equal(app.run('lamp.zones'),14)
  assert.equal(app.run('lamp.frames.every(f=>f.length===14)'),true)
  assert.equal(app.run("new Set(lamp.frames[0].map(c=>c.join())).size>8"),true)
  assert.equal(app.run("model('H6076','strip',5).zones"),5)
  assert.equal(app.run("model('H7075','strip',10).zones"),3)
  // Where a light sits decides whether its colors differ, so there is no switch.
  const spread=place=>app.run(`(()=>{
    lanLights=[{entity:p.lan,name:'Direct',model:'H6076',mode:'rgb',available:true}]
    const saved={...p},path=testLight.path,field=state.field
    Object.assign(p,{kind:'strip',zones:14});syncLight(testLight,false)
    testLight.path=${JSON.stringify(place)};state.field='x'
    const frame=direct().frames[0]
    Object.assign(p,saved);lanLights=[];syncLight(testLight,false)
    testLight.path=path;state.field=field
    return Math.max(...[0,1,2].map(k=>Math.max(...frame.map(c=>c[k]))-Math.min(...frame.map(c=>c[k]))))
  })()`)
  assert.ok(spread([[.05,.5],[.95,.5]])>150)
  assert.ok(spread([[.5,.5],[.51,.5]])<25)
  assert.ok(spread([[.5,.1],[.5,.9]])<25)
  // Every listed model works from the library alone.
  const library=plain(app.run('fixtureLibrary'))
  for(const [sku,spec] of Object.entries(library)){
    assert.match(sku,/^[BHR][A-Z0-9]{4}$/)
    assert.ok(spec.title&&spec.kind===(spec.layout?'strip':'point'),sku)
    assert.ok([undefined,'line','upright','frame'].includes(spec.layout),sku)
    assert.ok(spec.stream===undefined||spec.stream>=2&&spec.stream<=80,sku)
    assert.equal(spec.kind!=='point'||spec.zones===1,true,sku)
    const target=plain(app.run(`model('${sku}','${spec.kind}',${spec.zones})`))
    assert.equal(target.zones,spec.stream,sku)
    assert.equal(target.separate,spec.separate,sku)
    if(spec.stream)assert.ok(target.frames.every(f=>f.length===spec.stream),sku)
  }
  assert.ok(Object.keys(library).length>300)
  assert.equal(Object.values(library).filter(spec=>spec.stream).length,57)
  assert.equal(Object.keys(library).filter(sku=>library[sku].separate).sort().join(' '),
    'H6046 H6047 H6056 H6061 H6065 H6066 H6067 H7057 H7058 H7075 H70BC H70C4 H70C5 H70C7 H70C9 H8057 H80C4 H80C5')
  // Lights can ignore packets with more colors than Govee's own apps use.
  for(const [sku,count] of Object.entries({H6046:6,H6056:6,H6061:10,H6076:14,H6167:12,H619A:10,H61A2:15,H61E0:10,H7057:4})){
    assert.ok(library[sku].stream<=count,sku)
  }
  // The names in library.js come from public lists. The rules must still fit.
  for(const [layout,skus] of Object.entries({
    point:'H6006 H60A0 H601A H6051 H7060 H1310 R14B1',upright:'H7075 H6072 H6076 H16B0 H8022 H6042',
    line:'H6110 H6143 H61A8 H6046 H6061 H610B H705A H702B H70D1 H60A1 R618D',frame:'H6167 H6199 H2A40 H6182'
  }))for(const sku of skus.split(' '))assert.equal(library[sku]?.layout||library[sku]?.kind,layout,sku)
  // The same Zigbee light can come from ZHA, a Hue bridge or Zigbee2MQTT.
  const zigbee=(model,manufacturer)=>plain(app.run(`(d=>[zigbeeName(d)||null,suggestedKind(d)])(${JSON.stringify({model,manufacturer})})`))
  assert.match(zigbee('LCA001','Signify Netherlands B.V.')[0],/^Hue white and color/i)
  assert.equal(app.run("modelCode({model:'R618D'})"),'R618D')
  assert.equal(zigbee('LCA001')[1],'point')
  assert.equal(zigbee('Hue lightstrip plus LCL001')[1],'strip')
  assert.deepEqual(zigbee('Hue white and color ambiance LightStrip plus 8718699703424'),[null,'strip'])
  assert.equal(zigbee('FLEX RGBW T')[1],'strip')
  assert.equal(zigbee('Extended Color LED Strip V1.0','ERIA')[1],'strip')
  assert.deepEqual(zigbee('TS0505B','unlisted maker'),['Zigbee RGB+CCT light','point'])
  assert.deepEqual(zigbee('NOTALIGHT1','unlisted maker'),[null,null])
  assert.deepEqual(zigbee(''),[null,null])
  assert.equal(app.run("Object.values(zigbeeNames).every(name=>name&&name.trim()===name)"),true)
  assert.equal(app.run("model('H70BC','strip',5).separate"),true)
  assert.equal(app.run("model('H70BC','strip',1).separate"),undefined)
  // Models without a known count start with one zone. More zones send at most 10.
  assert.equal(library.H707C.zones,1)
  assert.equal(app.run("model('H707C','strip',24).zones"),10)
  assert.equal(app.run("model('H9999','strip',12).zones"),10)
  assert.equal(app.run("model('H9999','strip',5).zones"),5)
  assert.equal(app.run("model('H6076','strip',16,{sampleZone:2}).zones"),14)
  assert.equal(app.run("model('H6076','strip',1).zones"),undefined)
  assert.equal(app.run('zoned.alias'),'light.wall')
  assert.equal(app.run('zoned.zones'),3)
  assert.equal(app.run('zoned.frames.every((f,j)=>f.every((c,z)=>c.join()===packets.targets[z].frames[j].join()))'),true)
  app.run("delete p.lan;delete p.zoneLinks")
  app.run("state.motion=null;state.field='x';state.colors=[{x:0,c:'#000000'},{x:1,c:'#ffffff'}]")
  assert.equal(app.run("samples().every((c,z)=>c===sample(lightMap(testLight,0).position(z)[0]))"),true)
  // A strip can go around a screen. Mirror and rotate move its first LED.
  app.run("p.zones=12;testLight.path=[[.3,.7],[.3,.3],[.7,.3],[.7,.7],[.3,.7]];syncLight(testLight);const tvMap=lightMap(testLight,0)")
  assert.equal(app.run("isFrame(testLight.path)"),true)
  assert.equal(app.run("dist(tvMap.at(0),tvMap.at(1))<1e-9"),true)
  assert.equal(app.run("p.flip=true;syncLight(testLight);dist(tvMap.position(0),lightMap(testLight,0).position(11))<1e-9"),true)
  app.run("adjustLight(0,'turn');adjustLight(0,'turn')")
  assert.equal(app.run("isFrame(testLight.path)&&dist(testLight.path[0],[.7,.3])<1e-9"),true)
  app.run("adjustLight(0,'mirror')")
  assert.equal(app.run("isFrame(testLight.path)&&dist(testLight.path[0],[.3,.3])<1e-9"),true)
  // Removing the last point leaves the bottom open.
  app.run("selected=testLight.id;activeBend=4;deleteBend()")
  assert.equal(app.run("testLight.path.length===4&&!isLoop(testLight.path)"),true)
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
  assert.equal(app.run('placed.kind'),'strip')
  assert.equal(app.run('placed.path[0][0]===placed.path[1][0]&&placed.path[0][1]>placed.path[1][1]'),true)
  assert.equal(app.run('placed.zones'),3)
  assert.equal(app.run('dist(center(placed.path),original)<1e-8'),true)
  assert.equal(app.run('routed(placed.id)'),'light.wall')
  assert.equal(app.run('fixtureList().length'),5)
  app.run("updateLayout(fixtureList().filter(d=>d.entity!==bindings[placed.id]).map(device=>({device,checked:true})))")
  assert.equal(app.run("state.lights.map(l=>l.kind).join()"),'strip,strip,strip,strip,strip')
  assert.equal(app.run("state.lights.map(l=>l.zones).join()"),'3,3,1,10,10')
  assert.equal(app.run("state.lights.map(l=>l.path.length).join()"),'2,2,2,2,5')
  assert.equal(app.run("outputLinks().links.map(t=>t.entity).join()"),'light.wall,govee.side,govee.roof,govee.strip,govee.tv')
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
    const lan=(model,key)=>({model,entity:'govee.'+key,lanId:key==='other'?'strip':key,name:'Govee '+model+' · 1234',ip:'10.0.0.1',mode:'rgb',available:true})
    lanLights=[lan('H61E0','strip'),lan('H7075','side'),lan('H6167','tv'),lan('H707C','roof')]
    const identified=home('fixture_2','Test lights',{lanId:'strip'})
    directory.push(identified)
    strip.twins=identified.twins=['light.fixture','light.fixture_2']
    reconcileFixtures()
    go('Devices')
  `)
  assert.equal(app.get('other').innerHTML.match(/class="card scanRow"/g).length,4)
  const scanHtml=app.get('other').innerHTML
  assert.doesNotMatch(scanHtml,/>Door</)
  assert.equal(scanHtml.match(/data-kind="strip"/g).length,4)
  assert.match(app.get('other').innerHTML,/LED Strip Light M1 · H61E0/)
  assert.equal(app.run('placed.kind'), 'strip')
  assert.equal(app.run('placed.zones'),10)
  assert.equal(app.run('dist(center(placed.path),pos)<1e-8'),true)
  assert.equal(app.run('routed(id)'),'light.fixture')
  assert.equal(app.run('routed(state.lights[0].id)'),'light.door')
  assert.equal(app.run('routed(state.lights[2].id)'),'govee.side')
  assert.equal(app.run("fixtureDescription(identified)"),'LED Strip Light M1 · H61E0 · Govee LAN')
  assert.equal(app.run("lanLights.push(lan('H707C','other'));resolveControllers();identified.lanKey"),undefined)
  assert.equal(app.run("lanLights.pop();resolveControllers();scanEntry(lanLights[0],fixtureList()).review"),app.run("id"))
  app.run("scanAction(0)")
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
  assert.equal(app.run("isFrame(state.lights.at(-1).path)"),true)
  assert.equal(app.run("state.lights.at(-1).zones"),10)
  assert.equal(app.run("profiles[id].manualShape=true;profiles[id].zones=7;reconcileFixtures();profiles[id].zones"),7)
  assert.equal(calls.length,sends)
  // Several entries for one light. Only one is in the scan, with the right shape.
  workspace={rev:0,data:{},preview:true}
  app=editor()
  await app.start()
  app.run(`
    const home=(entity,name,source,extra={})=>({entity:'light.'+entity,name,source,mode:'rgb',available:true,model:'',...extra})
    const tv=home('tv','TV lights','Hubitat',{model:'Govee v2 Color Lights 4',twins:['light.tv_2','light.tv']})
    const native=home('tv_2','TV lights','GoveeLife',{model:'H6199',lanKey:'govee.tv',twins:tv.twins})
    directory=[tv,native,home('bulb','Downlight','Hue'),
      home('bathroom','Bathroom','Hue',{members:['light.bulb']}),
      home('spare','Spare','Hue',{hidden:true})]
    lanLights=[]
    reconcileFixtures()
    const scanned=()=>scanInventory().entries.map(e=>e.device.entity).join()
  `)
  const manual=()=>app.run("scanInventory().manual.map(d=>d.entity.slice(6)+': '+manualReason(d)).join('|')")
  const others='|bathroom: Group of Downlight|spare: Hidden in Home Assistant'
  // Without any LAN reply, Home Assistant decides what is ready.
  assert.equal(app.run("scanned()"),'light.tv_2,light.bulb')
  assert.equal(manual(),'tv: Same light as TV lights · GoveeLife'+others)
  app.run("native.available=false")
  assert.equal(app.run("scanned()"),'light.tv,light.bulb')
  assert.equal(manual(),'tv_2: Same light as TV lights · Hubitat'+others)
  // With LAN Control in use, a Govee light that does not answer is not ready.
  app.run("native.available=true;lanLights=[{entity:'govee.roof',name:'Roof',ip:'10.0.0.3',model:'H707C',mode:'rgb',available:true}]")
  assert.equal(app.run("scanned()"),'govee.roof,light.tv,light.bulb')
  assert.equal(manual(),'tv_2: Same light as TV lights · Hubitat'+others)
  app.run("tv.available=false")
  assert.equal(app.run("scanned()"),'govee.roof,light.bulb')
  assert.match(manual(),/^tv: Same light as TV lights · GoveeLife\|tv_2: No LAN reply/)
  app.run("tv.available=true;lanLights=[{entity:'govee.tv',name:'Govee H6199 · 5241',ip:'10.0.0.2',model:'H6199',mode:'rgb',available:true}]")
  assert.equal(app.run("scanned()"),'light.tv_2,light.bulb')
  assert.match(app.run("scanCard(scanInventory().entries[0],0)"),/TV lights.*Govee LAN.*data-kind="strip"/)
  app.run("lanLights=[]")
  // Two lights of one model are two lights, whichever integration reports them.
  app.run(`directory.push(home('porch','Porch','Hubitat',{model:'Govee v2 Color Lights 3 Driver'}),
    home('side','Side','Matter',{model:'H6199'}),
    home('shower','Shower','Hubitat'),home('carport','Carport','Hue',{model:'Room'}))`)
  assert.equal(app.run("scanned()"),'light.tv_2,light.side,light.bulb,light.porch,light.shower')
  assert.match(manual(),/carport: Hue room or zone/)
  app.run("directory.length-=4")
  app.run("native.hidden=true")
  assert.equal(app.run("scanned()"),'light.tv,light.bulb')
  app.run("native.hidden=false")
  assert.match(app.run("scanCard({device:tv},0)"),/data-kind="strip"/)
  app.run("updateLayout([{device:tv,checked:true}])")
  assert.equal(app.run("state.lights[0].kind+state.lights[0].zones+isFrame(state.lights[0].path)"),'strip1true')
  assert.equal(app.run("routed(state.lights[0].id)"),'light.tv')
  // A saved light that Home Assistant removed is no longer offered.
  assert.equal(app.run("myDevices().length"),1)
  assert.equal(app.run("const placedTv=state.lights,known=directory;directory=[native];state.lights=[];myDevices().length"),0)
  app.run("directory=known;state.lights=placedTv")
  // The entry in use wins, even over a direct route.
  app.run("lanLights=[{entity:'govee.tv',name:'Govee H6199 · 5241',ip:'10.0.0.2',model:'H6199',mode:'rgb',available:true}];reconcileFixtures()")
  assert.equal(app.run("routed(state.lights[0].id)"),'light.tv')
  assert.equal(app.run("duplicateReason(native)"),'Same light as TV lights · Hubitat')
  assert.equal(app.run("scanEntry(lanLights[0],fixtureList()).review===state.lights[0].id"),true)
  app.run("bindings={};reconcileFixtures()")
  assert.equal(app.run("duplicateReason(tv)"),'Same light as TV lights · Govee LAN')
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
  console.log('Passed mode switching and saving, renaming, playing and deleting light effects')
})().catch(e=>{console.error(e);process.exitCode=1})
