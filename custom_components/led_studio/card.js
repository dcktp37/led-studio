// Loaded as a frontend module by the integration. No third-party scripts.
// Color and brightness go straight to the light. Each effect saved in LED
// Studio is a switch that lists its lights.
const tag = 'led-studio-card'
const modes = new Set(['rgb', 'rgbw', 'rgbww', 'hs', 'xy'])
const eligible = s => s?.entity_id.startsWith('light.') &&
  s.attributes.supported_color_modes?.some(mode => modes.has(mode))
const option = (value, title) => new Option(title, value)
const title = s => s.attributes.friendly_name || s.entity_id
const color = rgb => '#' + rgb.map(n => n.toString(16).padStart(2,'0')).join('')

class StudioCard extends HTMLElement {
  static getStubConfig() { return {} }
  static getConfigForm() {
    return {schema: [{name:'entity', label:'Pin a color light (optional)', selector:{entity:{domain:'light'}}}]}
  }
  getCardSize() { return 6 }
  setConfig(config) {
    this.fixed = config.entity || ''
    this.select(this.fixed)
    this.update()
  }
  constructor() {
    super()
    this.attachShadow({mode:'open'}).innerHTML = `
    <style>
      :host{display:block;color:var(--primary-text-color);--ink:var(--secondary-text-color);
        --fill:var(--secondary-background-color,#27272d);--accent:var(--primary-color,#ad91ff)}
      ha-card{display:block;padding:18px;box-sizing:border-box}
      header,.row,label{display:flex;align-items:center;gap:12px;min-width:0}
      header{justify-content:space-between;margin-bottom:12px}
      header div{min-width:0}
      strong{display:block;font-size:18px;overflow-wrap:anywhere}
      small,output{font-size:13px;color:var(--ink);line-height:1.45}
      button,select,input{color:inherit;font:inherit;min-width:0;box-sizing:border-box;
        border:none;border-radius:12px;accent-color:var(--accent);cursor:pointer}
      button,select{background:var(--fill);height:44px;padding:0 12px}
      button:disabled,fieldset:disabled{opacity:.55}
      select{width:100%;font-size:16px}
      option{background:var(--card-background-color);color:var(--primary-text-color)}
      fieldset{display:grid;gap:12px;margin:0;padding:0;border:none;min-width:0}
      input[type=range]{width:100%;height:36px;margin:0;flex:1}
      input[type=color]{width:46px;height:44px;background:transparent;padding:0;overflow:hidden}
      input[type=color]::-webkit-color-swatch{border:0;border-radius:10px}
      #power{flex:none;font-weight:600;min-width:66px;border-radius:22px}
      #power[aria-pressed=true]{background:var(--accent);color:var(--text-primary-color,white)}
      #source{margin-bottom:14px}
      #status{display:block;margin-top:3px;overflow-wrap:anywhere}
      #effect{font-weight:550}
      #error{color:var(--error-color,#e55);overflow-wrap:anywhere}
      [hidden]{display:none!important}
    </style>
    <ha-card>
      <select id="source" aria-label="Light"></select>
      <header><div><strong id="title">LED Studio</strong><small id="status"></small></div>
        <button id="power" aria-label="Toggle light" disabled>Off</button></header>
      <fieldset disabled>
        <div class="row"><input id="color" type="color" aria-label="Light color">
          <input id="brightness" aria-label="Brightness" type="range" min="1" max="100">
          <output id="level"></output></div>
        <label id="whiteRow">White<input id="white" aria-label="Color temperature" type="range" step="1"><output id="kelvin"></output></label>
        <label>Effect<select id="effect" aria-label="Effect"></select></label>
      </fieldset>
      <small id="error" role="alert"></small>
    </ha-card>`
    const el = this.el = id => this.shadowRoot.getElementById(id)
    this.fields = this.shadowRoot.querySelector('fieldset')
    el('source').onchange = e => {this.select(e.target.value);this.update()}
    const light = (service,data) => this.call('light',service,{entity_id:this.source,...data})
    const turnOn = data => light('turn_on',data)
    el('power').onclick = () => light(this.state.state==='on'?'turn_off':'turn_on')
    el('brightness').oninput = e => el('level').textContent=e.target.value+'%'
    el('brightness').onchange = e => turnOn({brightness_pct:+e.target.value})
    el('white').oninput = e => el('kelvin').textContent=e.target.value+' K'
    el('white').onchange = e => turnOn({color_temp_kelvin:+e.target.value})
    el('color').onchange = e => turnOn({rgb_color:e.target.value.slice(1).match(/../g).map(v=>parseInt(v,16))})
    el('effect').onchange = e => {
      const [type,value] = JSON.parse(e.target.value)
      if (type==='native') turnOn({effect:value})
      else if (value) this.call('switch','turn_on',{entity_id:value})
      else {
        const on=this.effects.filter(s=>s.state==='on').map(s=>s.entity_id)
        if (on.length) this.call('switch','turn_off',{entity_id:on})
        else if (this.state.attributes.effect_list?.includes('None')) turnOn({effect:'None'})
        else this.renderEffects()
      }
    }
  }
  connectedCallback() {this.update()}
  select(source) {
    this.source=source
    this.state=null
    this.shown=null
    this.el('error').textContent=''
    this.fields.disabled=this.el('power').disabled=true
  }
  set hass(hass) {this.ha=hass;this.update()}
  update() {
    if (!this.ha || !this.isConnected) return
    const el=this.el, states=this.ha.states
    el('source').hidden=!!this.fixed
    if (!this.fixed) {
      const lights=Object.values(states).filter(eligible).sort((a,b)=>title(a).localeCompare(title(b)))
      if (!this.source && lights.length) this.select((lights.find(s=>['on','off'].includes(s.state))||lights[0]).entity_id)
      const options=lights.map(s=>[s.entity_id,title(s)])
      const key=JSON.stringify(options)
      if (key!==this.options) {
        this.options=key
        const names=new Set(options.map(([,name])=>name))
        el('source').replaceChildren(...options.map(([id,name])=>option(id,names.size===options.length?name:name+' · '+id)))
      }
      el('source').value=this.source||''
    }
    const s=states[this.source]
    const mine=Object.values(states).filter(v=>v.attributes.led_studio && v.attributes.lights?.includes(this.source))
    if (this.shown && [s,...mine].every((v,i)=>v===this.shown[i]) && this.shown.length===mine.length+1) return
    this.shown=[s,...mine]
    this.state=s
    this.effects=mine.filter(v=>v.attributes.led_studio==='effect' && v.state!=='unavailable')
      .sort((a,b)=>a.attributes.friendly_name.localeCompare(b.attributes.friendly_name))
    this.room=mine.find(v=>v.attributes.led_studio==='room' && v.state==='on')
    el('title').textContent=s?title(s):this.source||'LED Studio'
    if (!eligible(s)||!['on','off'].includes(s.state)) {
      this.fields.disabled=el('power').disabled=true
      el('status').textContent=!eligible(s)?'Choose a color light':'Unavailable'
      el('power').textContent='—'
      el('power').setAttribute('aria-pressed','false')
      return
    }
    const a=s.attributes
    this.fields.disabled=el('power').disabled=false
    el('power').textContent=s.state==='on'?'On':'Off'
    el('power').setAttribute('aria-pressed',String(s.state==='on'))
    if (a.rgb_color && !el('color').matches(':focus')) el('color').value=color(a.rgb_color)
    for(const [id,value,label,suffix] of [
      ['brightness',Math.round((a.brightness??255)*100/255),'level','%'],
      ['white',a.color_temp_kelvin||a.min_color_temp_kelvin||2700,'kelvin',' K']]){
      if(el(id).matches(':active'))continue
      if(id==='white'){
        el('whiteRow').hidden=!a.supported_color_modes.includes('color_temp')
        el(id).min=a.min_color_temp_kelvin||2000
        el(id).max=a.max_color_temp_kelvin||6500
      }
      el(id).value=value
      el(label).textContent=value+suffix
    }
    this.renderEffects()
  }
  renderEffects() {
    const el=this.el, a=this.state.attributes, menu=el('effect')
    const native=a.effect_list||[], playing=this.effects.find(s=>s.state==='on')
    const name=s=>title(s).replace(/^LED Studio /,'')
    const groups=[['studio','LED Studio',[['','No effect'],...this.effects.map(s=>[s.entity_id,name(s)])]],
      ['native','Device effects',native.filter(v=>v!=='None').map(v=>[v,v])]]
    const key=JSON.stringify(groups)
    if(key!==this.menu){
      this.menu=key
      menu.replaceChildren()
      for(const [type,label,choices] of groups){
        if(!choices.length)continue
        const group=document.createElement('optgroup')
        group.label=label
        group.append(...choices.map(([value,text])=>option(JSON.stringify([type,value]),text)))
        menu.append(group)
      }
    }
    const own=!playing&&!this.room&&native.includes(a.effect)&&a.effect!=='None'
    menu.value=JSON.stringify(own?['native',a.effect]:['studio',playing?.entity_id||''])
    el('status').textContent=this.room?name(this.room)+' is playing':playing?name(playing):''
  }
  async call(domain,service,data) {
    const source=this.source
    this.el('error').textContent=''
    try {
      await this.ha.callService(domain,service,data)
    } catch(e) {
      if(source!==this.source)return
      this.el('error').textContent=e.message||'Home Assistant could not do that.'
      if(this.state)this.renderEffects()
    }
  }
}
if (!customElements.get(tag)) {
  customElements.define(tag,StudioCard)
  window.customCards=window.customCards||[]
  window.customCards.push({type:tag,name:'LED Studio',description:'Turn saved effects on and off on any color light.',preview:true})
}
