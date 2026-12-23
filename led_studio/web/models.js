'use strict'
// Govee models. Shapes and names describe the product. The stream count is how
// many colors the light takes along its length over LAN, from the device list
// of SignalRGB. A model without one gets a single color, and so does a model
// that is not listed. This never depends on who owns the light.
//
//   kind      Shape in Studio. Panels, curtains, pairs of bars and ceiling
//             lights are drawn as a line, in the order of their colors.
//   stream    Colors to send over LAN. Omit it if no source lists support.
//   zones     Preview zones, if the default below does not fit.
//   beads     Draw one dot per zone, for lights with separate bulbs.
//   separate  Give each color its own segment instead of blending them.
const fixtureLibrary={}
function addModels(kind,list){
  for(const [sku,title,stream,extra] of list){
    const zones=kind==='wall'?3:extra?.beads?stream:Math.min(stream||1,16)
    fixtureLibrary[sku]={title,kind,zones,...(stream?{stream}:{}),...extra}
  }
}
addModels('wall',[
  ['H7075','Outdoor wall light',10]
])
addModels('bar',[
  ['H6072','Floor lamp'],
  ['H6073','Floor lamp'],
  ['H6076','Floor lamp',68],
  ['H6079','Floor lamp Pro',10],
  ['H8022','Table lamp',15],
  ['H8072','Floor lamp',15]
])
addModels('point',[
  ['H6051','Table lamp'],
  ['H6052','Table lamp'],
  ['H6059','Night light'],
  ['H6087','Wall fixture lights'],
  ['H7060','Flood lights'],
  ['H7061','Flood lights'],
  ['H7062','Flood lights']
])
addModels('tv4',[
  ['H6167','TV backlight',10],
  ['H6168','TV backlight',20],
  ['H6199','TV backlight',0,{zones:16}],
  ['H61B2','Neon TV backlight'],
  ['H61B5','Neon TV backlight']
])
addModels('strip',[
  // Strips and rope lights
  ['H6110','Strip lights'],
  ['H6117','Strip lights'],
  ['H612C','Strip light',20],
  ['H615A','Strip light'],
  ['H615B','Strip light'],
  ['H615C','Strip light'],
  ['H615D','Strip light'],
  ['H6172','Outdoor strip light'],
  ['H618A','Basic strip light'],
  ['H618C','Basic strip light',12],
  ['H618E','Basic strip lights'],
  ['H618F','Strip lights'],
  ['H619A','Pro strip light',20],
  ['H619B','Pro strip light',15],
  ['H619C','Pro strip light',15],
  ['H619D','Pro strip lights',15],
  ['H619E','Pro strip lights',30],
  ['H619Z','Pro strip light',12],
  ['H61A0','Neon rope light',15],
  ['H61A1','Neon rope light',15],
  ['H61A2','Neon rope light',70],
  ['H61A3','Neon rope light',15],
  ['H61A5','Neon rope light',30],
  ['H61B3','Covered strip light',30],
  ['H61C2','Desk rope light',16],
  ['H61C3','Desk rope light',42],
  ['H61C5','Desk rope light',15],
  ['H61D5','Neon light 2',68],
  ['H61E0','M1 strip',20],
  ['H61E1','M1 strip',15],
  ['H61E6','COB strip Pro',60],
  ['H6609','Gaming strip G1',20],
  // Pairs of light bars. The first half of the colors goes to one bar.
  ['H6046','TV light bars',20],
  ['H6047','Gaming light bars',15],
  ['H6048','TV light bars Pro',20],
  ['H6056','Flow Plus light bars',6],
  // Panels and modular wall lights
  ['H6061','Hexa panels',30],
  ['H6062','Glide wall light',29],
  ['H6065','Glide Y lights',15],
  ['H6066','Hexa Pro panels',15],
  ['H6067','Tri panels',15],
  ['H606A','Hexa Ultra panels',10],
  ['H610A','Glide Lively wall light',24],
  ['H610B','Glide Music wall light'],
  // Ceiling, curtain and outdoor lights
  ['H60A1','Ceiling light',13],
  ['H702A','Outdoor string lights',15,{beads:true}],
  ['H7039','Outdoor string lights',45,{beads:true}],
  ['H7053','Outdoor ground lights',30,{beads:true}],
  ['H707C','Prism roofline',0,{zones:24,beads:true}],
  ['H70B1','Curtain lights',10],
  ['H70BC','Curtain lights',20,{zones:20,separate:true}]
])
