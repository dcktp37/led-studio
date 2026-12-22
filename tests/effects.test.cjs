const assert=require('node:assert/strict')
const fs=require('node:fs')
const vm=require('node:vm')
const commands=[]
const controls={send:{isConnected:true},sent:{},modal:{open:true}}
const sandbox={workspace:{preview:false},URL,AbortSignal,console,matchMedia:()=>({matches:false}),document:{createElement:()=>({getContext:()=>({createImageData:()=>({})})}),addEventListener(){}},render(){},restoreEffect(){},$:key=>controls[key],state:{level:75,colors:[{c:'#112233'},{c:'#990099'}]},rgb:c=>[1,3,5].map(i=>parseInt(c.slice(i,i+2),16)),hex:a=>'#'+a.map(x=>Math.round(x).toString(16).padStart(2,'0')).join(''),clamp:(x,a,b)=>Math.max(a,Math.min(b,x)),shapes:{},sample:()=>'#330022',fetch:async (url,opt)=>{commands.push({url,opt});return {ok:true,json:async()=>url.endsWith('/json/info')?{mac:'test-device'}:{success:true}}}}
const run=src=>vm.runInNewContext(src,sandbox)
for(const file of ['effects','wled'])run(fs.readFileSync('led_studio/web/'+file+'.js','utf8'))
run('bank=parsePresets({"0":{},"1":{"n":"First","seg":{"fx":9}},"3":{"n":"Unknown","seg":{"fx":205}},"5":{"playlist":{}},"6":{"seg":[{"fx":0,"col":[[25,35,45]]}]}})')
assert.deepEqual(Array.from(run('bank.map(x=>x.supported)')),[true,false,false,true])
assert.equal(run('bank[3].primary'),'#19232d')
assert.equal(run('controllerAddress("demo.local")'),'http://demo.local')
assert.throws(()=>run('controllerAddress("example.org")'))
assert.equal(commands.length,0)
for(let i=0;i<10;i++){
 sandbox.look=i
 assert.equal(run('state.motion=optionsFor(look);exportCommand().seg[0].fx'),[9,38,101,97,79,8,67,2,67,63][i])
 assert.equal(run('new Set(Array.from({length:30},(_,k)=>Math.round(positionAt(look,.28,.73,k/30,1,"x")*511))).size>5'),true)
}
;(async()=>{
 await run('liveUnit={origin:"http://demo.local",mac:"unmatched"};recall(0)')
 assert.deepEqual(commands.map(x=>x.opt.method),['GET'])
 await run('liveUnit.mac="test-device";recall(0)')
 assert.deepEqual(commands.map(x=>x.opt.method),['GET','GET','POST'])
 assert.equal(commands[2].url,'http://demo.local/json/state')
 assert.deepEqual(JSON.parse(commands[2].opt.body),{ps:1})
 console.log('Passed: 10 animated fields, native effect mappings, import, target mismatch and mock WLED recall')
})().catch(e=>{console.error(e); process.exitCode=1})
