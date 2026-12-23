// Rebuild led_studio/web/library.js from public device lists:
//
//   node scripts/build_library.mjs
//
// Needs Node 20, npm and internet access. The app itself never downloads
// anything. This file only collects names. Shapes and color counts are in
// led_studio/web/models.js, so a rebuild never changes those by hand.
import {execFileSync} from 'node:child_process'
import {mkdtempSync,readdirSync,readFileSync,rmSync,writeFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'

const GOVEE='https://raw.githubusercontent.com/damient/govee-toolkit/main/docs/lan-supported-devices.json'
const HOMEBRIDGE='https://raw.githubusercontent.com/homebridge-plugins/homebridge-govee/latest/lib/utils/constants.js'
const ZIGBEE='zigbee-herdsman-converters'
const output=new URL('../led_studio/web/library.js',import.meta.url)

async function download(url){
  const reply=await fetch(url)
  if(!reply.ok)throw Error(reply.status+' for '+url)
  return reply.text()
}
const tidy=text=>text.replace(/\s+/g,' ').trim()
// Drop trailing details from long descriptions.
function short(name){
  while(name.length>60&&/.(, | \().*$/.test(name))name=name.slice(0,Math.max(name.lastIndexOf(', '),name.lastIndexOf(' (')))
  return name
}
const byKey=entries=>Object.fromEntries([...entries].sort(([a],[b])=>a<b?-1:a>b?1:0))

// Some names on Govee's list are only a feature, such as "MultiColor with
// Alexa (5m)". The category then says what the product is.
function goveeName(name,category){
  const [,text,size]=tidy(name).match(/^(.*?)\s*(\([^()]*\))?$/)
  const words=tidy(text.replace(/^Govee /i,'').replace(/ with Alexa\b/i,'').replace(/^Wi-Fi(\+BLE)? /i,''))
  const kind=category.replace(/^RGB(IC)? /,'').replace(/s$/,'')
  const title=/light|lamp|bulb|sconce|fan\b/i.test(words)?words:tidy(kind+' '+words)
  return tidy(title+' '+(size||''))
}
async function goveeModels(){
  const list=JSON.parse(await download(GOVEE))
  const models=new Map()
  // Homebridge also knows lights without LAN Control. Its names are comments.
  // A comment that is a link, a sentence or not about a light is no name.
  for(const [,sku,comment] of (await download(HOMEBRIDGE)).matchAll(/^\s+'([BHR][0-9A-Z]{4})',\s*\/\/\s*(.+)$/gm)){
    const name=tidy(comment.split(/, http/)[0].replace(/^Govee /i,''))
    if(name.length<=40&&!name.includes('://')&&/light|lamp|lantern|bulb/i.test(name)&&!/sensor/i.test(name))models.set(sku,name)
  }
  for(const {sku,name,category} of list.models)models.set(sku,goveeName(name,category))
  if(list.models.length<250)throw Error('Govee list is incomplete')
  return {models:byKey(models),listed:list.models.length,retrieved:list.retrieved}
}

// Home Assistant shows the radio's model ID for lights on ZHA and deCONZ and
// Philips' own ID for lights on a Hue bridge. Zigbee2MQTT sends descriptions.
async function zigbeeModels(){
  const folder=mkdtempSync(join(tmpdir(),'led-studio-'))
  try{
    execFileSync('npm',['install','--no-save','--ignore-scripts','--no-audit','--no-fund','--prefix',folder,ZIGBEE],{stdio:'inherit'})
    const root=join(folder,'node_modules',ZIGBEE)
    const {prepareDefinition}=createRequire(import.meta.url)(root)
    const names=new Map()
    const add=(key,name)=>{names.set(key,(names.get(key)||new Set()).add(name))}
    const dir=join(root,'dist','devices')
    let count=0
    for(const file of readdirSync(dir).filter(f=>f.endsWith('.js')&&f!=='index.js')){
      const module=await import(pathToFileURL(join(dir,file)))
      for(const raw of module.definitions||module.default.definitions){
        const d=prepareDefinition(raw)
        const exposes=typeof d.exposes==='function'?d.exposes({isDummyDevice:true},{}):d.exposes
        if(!exposes.some(e=>e.type==='light'&&e.features.some(f=>/^color_(xy|hs)$/.test(f.name))))continue
        count++
        // Two products under one ID say nothing about the light.
        if(d.description.includes(' / '))continue
        const name=short(tidy(d.description.split(';')[0]))
        for(const id of d.zigbeeModel||[])add(tidy(id),name)
        // Several makers share an ID such as TS0505B. They need both parts.
        for(const {modelID,manufacturerName} of d.fingerprint||[]){
          if(modelID&&manufacturerName)add(tidy(modelID)+'|'+tidy(manufacturerName),name)
        }
      }
    }
    if(count<500)throw Error('Zigbee library is incomplete')
    // Never guess between two products with the same key.
    const models=byKey([...names].filter(([,set])=>set.size===1).map(([key,set])=>[key,[...set][0]]))
    return {models,count,version:JSON.parse(readFileSync(join(root,'package.json'))).version}
  }finally{rmSync(folder,{recursive:true,force:true})}
}

const govee=await goveeModels(),zigbee=await zigbeeModels()
const table=models=>JSON.stringify(models,null,0).replace(/","/g,'",\n"').replace(/^\{/,'{\n').replace(/\}$/,'\n}')
writeFileSync(output,`'use strict'
// Generated by scripts/build_library.mjs. Do not edit. Corrections belong in
// models.js. Sources and licenses are in THIRD_PARTY.md.
//
// ${govee.listed} Govee models from the list that Govee publishes, retrieved ${govee.retrieved},
// and more from homebridge-govee.
const goveeNames=${table(govee.models)}
// Color lights from ${ZIGBEE} ${zigbee.version}, which Zigbee2MQTT uses.
const zigbeeNames=${table(zigbee.models)}
`)
console.log(`${Object.keys(govee.models).length} Govee models. ${zigbee.count} Zigbee color lights with ${Object.keys(zigbee.models).length} IDs.`)
