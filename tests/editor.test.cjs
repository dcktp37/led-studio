// Exercise actual editor startup, storage and service payloads without a browser.
const fs = require('node:fs')
const vm = require('node:vm')
const assert = require('node:assert/strict')

let workspace = {rev:0,data:{},preview:true}, calls=[]
function editor(){
  const elements = new Map()
  const noop = ()=>{}
  const make = ()=>({
    style:{setProperty:noop},classList:{toggle:noop},clientWidth:360,clientHeight:220,
    querySelector:()=>({classList:{toggle:noop}}),querySelectorAll:()=>[],
    getContext:()=>({createImageData:()=>({})}),parentNode:{},addEventListener:noop,
    showModal(){this.open=true}, close(){this.open=false},select:noop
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
        result={active:false,tracks:[]}
        break
      case './api/lights':
        result=[{entity:'light.wall',name:'Wall <test>',mode:'rgb',available:true}]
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
  assert.match(app.get('other').innerHTML,/light.wall/)
  assert.doesNotMatch(app.get('other').innerHTML,/Floor lamp|TV backlight/)
  app.run("directory.push({entity:'light.switch',mode:'binary',available:true,name:'RGB strip'},{entity:'light.dimmer',mode:'dim',available:true,name:'Dimmer'})")
  app.run("manager()")
  assert.doesNotMatch(app.get('other').innerHTML,/light.switch|light.dimmer/)
  app.run("setWhiteFilter(true)")
  assert.match(app.get('other').innerHTML,/light.dimmer/)
  assert.doesNotMatch(app.get('other').innerHTML,/light.switch/)
  app.run('addDiscovered(1);setWhiteFilter(false);addDiscovered(2)')
  assert.equal(app.run("state.lights.length"),0)
  app.run('addDiscovered(0)')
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
  app.run('removeExamples();imports()')
  app.get('rows').onchange({target:{checked:true,value:'0'}})
  app.get('addSelected').onclick()
  await app.run('flushWorkspace()')
  assert.match(app.get('members').innerHTML,/Wall &lt;test&gt;/)
  app.run('confirmFrame()')
  assert.match(app.get('modal').innerHTML,/Preview only/)
  assert.equal(calls.length,0)
  app.run('saveDialog()')
  app.get('name').value='Test scene'
  app.get('saveForm').onsubmit({preventDefault(){}})
  await app.run('flushWorkspace()')
  workspace.preview=false
  app=editor()
  await app.start()
  assert.equal(app.run('latestError'),'')
  assert.equal(app.run('scenes[0].name'),'Test scene')
  assert.equal(app.run('state.lights.length'),1)
  assert.equal(app.run('bindings[state.lights[0].id]'),'light.wall')
  assert.equal(app.get('stream').hidden,false)
  assert.equal(app.get('linkIntro').hidden,true)
  assert.equal(app.get('oldExamples').hidden,true)
  app.run("go('Devices');go('Scenes');loadScene(0);confirmFrame()")
  assert.equal(calls.length,0)
  await app.get('sendNow').onclick()
  assert.equal(calls.length,1)
  const [target] = calls[0].targets
  assert.equal(target.entity,'light.wall')
  assert.equal(target.level,82)
  assert.equal(target.rgb.length,3)
  const phase = app.run('state.motion.phase')
  const cycle = app.run("sampleCycle([{entity:'light.wall',mode:'rgb',interval_ms:500,i:0}],30)")
  assert.equal(cycle.period_ms,8500)
  assert.equal(cycle.targets[0].frames.length,256)
  assert.deepEqual(Array.from(cycle.targets[0].frames[0]),target.rgb)
  assert.notDeepEqual(cycle.targets[0].frames[0],cycle.targets[0].frames[128])
  assert.equal(app.run("state.motion.phase"),phase)
  app.run("state.native={id:1,name:'<example>'};transport()")
  assert.match(app.get('transport').innerHTML,/&lt;example&gt;/)
  console.log('Passed editor initialization, import, preview guard, reload, scene recall and confirmed output')
})().catch(e=>{console.error(e);process.exitCode=1})
