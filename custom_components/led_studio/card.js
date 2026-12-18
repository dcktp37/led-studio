// Loaded as a frontend module by the integration. No third-party scripts.
const tag = 'led-studio-card'
const modes = new Set(['rgb', 'rgbw', 'rgbww', 'hs', 'xy'])
const eligible = s => s?.entity_id.startsWith('light.') &&
  !('led_studio_source' in s.attributes) &&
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
    this.seq = 0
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
      summary{cursor:pointer;color:var(--ink);line-height:36px}
      details label{display:grid;gap:5px;margin-top:6px}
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
        <details><summary>When I change this light</summary>
          <label>Rejoin room<select id="rule">
            <option value="inherit">Use Studio rules</option><option value="manual">When I choose Follow room</option>
            <option value="15">After 15 minutes</option><option value="30">After 30 minutes</option>
            <option value="60">After 1 hour</option><option value="power">After off, then on</option>
            <option value="next">When the scene changes</option><option value="always">On the next frame</option>
          </select></label><small>Overrides Studio rules for future changes to this light. Selecting Manual holds until you choose Follow room.</small>
        </details>
      </fieldset>
      <small id="error" role="alert"></small>
    </ha-card>`
    const el = this.el = id => this.shadowRoot.getElementById(id)
    this.fields = this.shadowRoot.querySelector('fieldset')
    el('source').onchange = e => {this.select(e.target.value);this.update()}
    const manual = data => this.request({manual:data})
    el('power').onclick = () => manual({power:this.state.state==='on'?'off':'on'})
    el('brightness').oninput = e => el('level').textContent=e.target.value+'%'
    el('brightness').onchange = e => manual({brightness_pct:+e.target.value})
    el('white').oninput = e => el('kelvin').textContent=e.target.value+' K'
    el('white').onchange = e => manual({color_temp_kelvin:+e.target.value})
    el('color').onchange = e => manual({rgb_color:e.target.value.slice(1).match(/../g).map(v=>parseInt(v,16))})
    el('rule').onchange = e => this.request({rejoin:e.target.value})
    el('effect').onchange = e => {
      const [type,name] = JSON.parse(e.target.value)
      if (type==='native') manual({effect:name})
      else this.request({effect:name})
    }
  }
  connectedCallback() {
    this.update()
    this.timer = setInterval(()=>{if(!document.hidden && this.visible)this.request()},15000)
    this.observer = new IntersectionObserver(([entry])=>{
      this.visible=entry.isIntersecting
      if(this.visible)this.request()
    })
    this.observer.observe(this)
  }
  disconnectedCallback() {
    clearInterval(this.timer)
    this.observer?.disconnect()
    this.select(this.source)
  }
  select(source) {
    this.seq++
    this.source=source
    this.info=null
    this.busy=false
    this.state=null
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
    if (this.state===s && this.info) return
    this.state=s
    el('title').textContent=s?title(s):this.source||'LED Studio'
    if (!eligible(s)||!['on','off'].includes(s.state)) {
      this.select(this.source)
      el('status').textContent=!eligible(s)?'Choose an original color light':'Unavailable'
      el('power').textContent='—'
      el('power').setAttribute('aria-pressed','false')
      return
    }
    const a=s.attributes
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
    if(!this.info)this.request()
    else this.renderEffects()
  }
  renderEffects() {
    const el=this.el, {effects,mode,rejoin,remaining}=this.info
    const a=this.state.attributes
    const native=a.effect_list||[]
    const selected=mode==='Manual'&&native.includes(a.effect)?['native',a.effect]:['studio',mode]
    const menu=el('effect')
    const key=JSON.stringify([effects,native])
    if(key!==this.menu){
      this.menu=key
      menu.replaceChildren()
      for(const [type,label,names] of [['studio','LED Studio',['Follow room','Manual',...effects]],['native','Device effects',native]]){
        if(!names.length)continue
        const group=document.createElement('optgroup')
        group.label=label
        group.append(...names.map(name=>option(JSON.stringify([type,name]),name)))
        menu.append(group)
      }
    }
    menu.value=JSON.stringify(selected)
    el('rule').value=rejoin
    el('status').textContent=remaining>0?'Manual · '+Math.ceil(remaining/60)+' min left':
      mode==='Follow room'?'Ready to follow room':mode
  }
  async request(change) {
    // A user command supersedes a pending status read. Its late response is ignored.
    if(!this.state || !this.isConnected || (this.busy && (!change || this.busy==='write')))return
    this.busy=change?'write':'read'
    const seq=++this.seq
    if(change)this.fields.disabled=this.el('power').disabled=true
    try {
      const {response}=await this.ha.callWS({type:'call_service',domain:'led_studio',
        service:change?'control':'describe',service_data:{source:this.source,...change},return_response:true})
      if(seq!==this.seq)return
      this.info=response
      this.renderEffects()
      this.el('error').textContent=''
    } catch(e) {
      if(seq!==this.seq)return
      this.el('error').textContent=e.message||'Check the LED Studio integration.'
      if(this.info)this.renderEffects()
    } finally {
      if(seq===this.seq){
        this.busy=false
        this.fields.disabled=this.el('power').disabled=!this.info
      }
    }
  }
}
if (!customElements.get(tag)) {
  customElements.define(tag,StudioCard)
  window.customCards=window.customCards||[]
  window.customCards.push({type:tag,name:'LED Studio',description:'Choose a color light, play effects and rejoin a room.',preview:true})
}
