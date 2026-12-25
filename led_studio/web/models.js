'use strict'
// What LED Studio knows about light models. library.js has the names, collected
// from public lists. The rules below turn a name into a shape. Nothing here
// depends on who owns the light.

// The first match wins. A name that matches nothing is a point. Panels,
// curtains and pairs of bars are strips, in the order of their colors.
// LED controllers are strips because that is what people connect to them.
//
// There are two shapes: a point and a strip. The layout only decides how a new
// strip starts on the canvas. The user can stretch, turn and bend every strip.
const layoutRules=[
  ['frame',/play gradient lightstrip \d\d\b/i],
  ['frame',/\btv (?:led )?(?:backlight|strip|lightstrip)/i],
  ['line',/light bars\b/i],
  ['upright',/floor lamp|light ?bar\b|light tube|led bar\b|\bsigne\b/i],
  ['line',/strip|\bflex\b|led tape|\brope\b|\bneon\b|string (?:light|downlight)|light string|\bfestavia\b/i],
  ['line',/permanent (?:outdoor )?lights|curtain light|\bnet lights|icicle|lightwall|copper wire|garland/i],
  ['line',/light panels|panel lights|\bglide\b/i],
  ['line',/(?:led|light|rgb\S*|pixel|music|multicolor)[ -]controller|led (?:\S+ )?driver/i]
]
function layoutOf(name){
  return layoutRules.find(([,rule])=>rule.test(name||''))?.[0]
}

// Details that no list of names has.
//
//   stream    How many colors the light takes along its length over LAN. A
//             light spreads fewer colors than it has segments over its whole
//             length, but can ignore a packet with more: a real H6076 took 20
//             and refused 30. SignalRGB's list has the most colors its users
//             may set, 68 for H6076, not what the light takes. So this is the
//             lower of that and the number that Govee's own apps use (see
//             devices/ in govee-toolkit). If only SignalRGB lists a model, with
//             more than 20, it gets 10. A model without a number gets a single
//             color.
//   title     For models that library.js does not have.
//   layout    If the name does not give the right one.
//   zones     Preview zones, if the default below does not fit.
//   beads     Draw one dot per zone, for lights with separate bulbs.
//   separate  Give each color its own segment instead of blending them, for lights
//             made of pieces. From the gradient default in govee-toolkit. H7075 is
//             not there. A real one moved smoothly with 10 blended colors and
//             jumped with three separate ones.
const goveeDetails={
  // Lamps and wall lights
  H7075:{title:'Outdoor wall light',layout:'upright',stream:10},
  H6022:{layout:'upright'},
  H6072:{stream:10},
  H6076:{stream:14},
  H6079:{title:'Floor Lamp Pro',stream:10},
  H8022:{layout:'upright',stream:15},
  H8072:{title:'Floor Lamp',stream:15},
  H60A1:{layout:'line',stream:13},
  // TV backlights
  H6167:{stream:10},
  H6168:{title:'TV Backlight',stream:20},
  H6199:{title:'TV Backlight'},
  H61B2:{title:'Neon TV Backlight'},
  H61B5:{title:'Neon TV Backlight'},
  // Strips and rope lights
  H612C:{stream:20},
  H6172:{title:'Outdoor Strip Light'},
  H618C:{stream:12},
  H619A:{stream:10},
  H619B:{stream:10},
  H619C:{stream:10},
  H619D:{stream:10},
  H619E:{stream:10},
  H619Z:{stream:10},
  H61A0:{stream:15},
  H61A1:{stream:15},
  H61A2:{stream:15},
  H61A3:{stream:15},
  H61A5:{stream:15},
  H61B3:{stream:30},
  H61C2:{stream:10},
  H61C3:{stream:10},
  H61C5:{stream:15},
  H61D5:{stream:7},
  H61E0:{stream:10},
  H61E1:{stream:10},
  H61E6:{stream:60},
  H61F2:{stream:10},
  H6609:{title:'Gaming Strip Light G1',stream:20},
  // Pairs of light bars. The first half of the colors goes to one bar.
  H6046:{stream:6,separate:true},
  H6047:{stream:10,separate:true},
  H6048:{stream:20},
  H6056:{stream:6,separate:true},
  // Panels and modular wall lights
  H6061:{stream:10,separate:true},
  H6062:{stream:10},
  H6065:{stream:10,separate:true},
  H6066:{stream:10,separate:true},
  H6067:{stream:10,separate:true},
  H606A:{stream:10},
  H610A:{stream:10},
  // Outdoor lights
  H702A:{stream:15,beads:true},
  H7039:{zones:45,stream:10,beads:true},
  H7053:{title:'Outdoor Ground Lights',layout:'line',zones:30,stream:10,beads:true},
  H7057:{layout:'line',stream:4,beads:true,separate:true},
  H7058:{layout:'line',stream:6,beads:true,separate:true},
  H70B1:{stream:10},
  H70BC:{stream:20,zones:20,separate:true},
  H70C4:{stream:10,separate:true},
  H70C5:{stream:10,separate:true},
  H70C7:{stream:10,separate:true},
  H70C9:{stream:20,separate:true},
  H8057:{layout:'line',stream:4,beads:true,separate:true},
  H80C4:{stream:10,separate:true},
  H80C5:{stream:10,separate:true}
}

const fixtureLibrary=Object.create(null)
for(const sku of Object.keys({...goveeNames,...goveeDetails})){
  const {title=goveeNames[sku],...details}=goveeDetails[sku]||{}
  const layout=details.layout||layoutOf(title)
  const zones=details.beads&&details.stream||Math.min(details.stream||1,16)
  fixtureLibrary[sku]={title,kind:layout?'strip':'point',layout,zones,...details}
}
// Zigbee lights by model ID. Makers that share an ID also need their name.
// Every light on this list takes one color, so only the name and shape help.
const zigbeeLibrary=new Map(Object.entries(zigbeeNames))
