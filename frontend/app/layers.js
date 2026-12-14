// Layer list: rows, overlay mode chips, the next-run summary, the layer menu, settings and guidance.
const LayerList=(()=>{
let settingsId=null;
// The rows and the open settings card; the global render() calls this.
function renderList(){
 $('layers').innerHTML=state.layers.map(l=>`<article class="layer compact-layer${l.mode==='reference'?' is-reference':''}${active(l)?' is-input':''}" data-id="${l.id}"><button class="drag-handle" draggable="true" aria-label="Drag to reorder ${esc(l.name)}" title="Drag to reorder; Alt + arrow keys" data-id="${l.id}">${uiIcon('grip-vertical')}</button><input type="checkbox" data-field="enabled" ${l.visible?'checked':''} aria-label="Enable ${esc(l.name)}">${layerSymbol(l)}<strong title="${esc(info(l).name||'')}">${esc(l.name)}</strong>${modeChip(l)}<button class="mini" data-action="menu" aria-label="More actions for ${esc(l.name)}" aria-haspopup="menu">${uiIcon('ellipsis')}</button></article>`).join('')||'<p class="hint empty-layers">No layers yet. Use Add to browse the catalog.</p>';
 // Detailed settings open for one layer at a time, from its ⋯ menu.
 const open=state.layers.find(l=>l.id===settingsId);if(!open)closeSettings();
 $('settingsTitle').textContent=open?open.name:'Layer settings';
 $('settingsLayers').innerHTML=state.layers.filter(l=>l===open).map(l=>`<section data-id="${l.id}" class="settings-card"><div class="display-controls"><input type="color" data-field="color" value="${l.color}" aria-label="${esc(l.name)} color">${numberPair('opacity',0,100,1,l.opacity,'%',esc(l.name)+' opacity')}</div>${symbology(l)}${detail(l)}</section>`).join('');
 renderRunSummary();
}
// A slider with a box for typing the exact value; both carry the same field and stay in step.
function numberPair(field,min,max,step,value,unit,label){
 return `<input type="range" min="${min}" max="${max}" step="${step}" data-field="${field}" value="${value}" aria-label="${label} slider"><span class="number-unit"><input type="number" min="${min}" max="${max}" step="${step}" data-field="${field}" value="${value}" aria-label="${label} value">${unit}</span>`;
}
function symbology(l){
 const kind=info(l).geometry_type;
 if(kind==='point')return `<div class="field"><label>Point size</label><div class="weight">${numberPair('pointSize',2,24,1,l.pointSize??6,'px','Point size')}</div></div>`;
 if(kind==='line')return `<div class="field"><label>Line width</label><div class="weight">${numberPair('lineWidth',1,12,1,l.lineWidth??1,'px','Line width')}</div></div>`;
 return '';
}
function bufferTip(l){
 const geometry=effectiveGeometry(info(l));
 if(!['point','line'].includes(geometry))return '';
 return Tools.accepts('buffer',info(l))
  ?` Run overlay buffers these ${geometry}s by ${Overlay.AUTO_BUFFER.distance} m automatically; for criteria like “within 3 miles of …”, use Layer menu → Buffer to choose the distance.`
  :` This raster was made from ${geometry}s and cannot be buffered, so only the cells the features fall on count; for a distance, buffer the original feature layer instead.`;
}
function readiness(l){
 const layer=info(l);
 if(layer.raster_semantics==='mask')return (needsBuffer(l)?'Has a 0/1 grid mask of the features themselves, but no buffer.':'Ready: a 0/1 mask on the EPSG:3071, 100 m grid. NoData is preserved.')+bufferTip(l);
 if(needsThreshold(l))return `Measured values${layer.unit?' ('+esc(layer.unit)+')':''}, not yes/no areas. Use Layer menu → Threshold to choose which values count before overlay.`;
 return 'Features. They are converted to the 100 m grid automatically when you run overlay.'+bufferTip(l);
}
function detail(l){
 const layer=info(l),lineage=layer.lineage||[];
 return `<div class="detail"><div class="field"><label>Overlay mode</label><select data-field="mode" aria-label="Overlay mode">${opt([['reference','Reference only'],['exclude','Exclude'],['add','Weighted add']],l.mode)}</select></div>${l.mode==='add'?`<div class="field"><label>WEIGHT</label><div class="weight"><input type="range" min="0" max="10" step="0.5" data-field="weight" value="${l.weight}" aria-label="Weight slider"><input type="number" min="0" max="100" step="0.5" data-field="weight" value="${l.weight}" aria-label="Weight value"></div></div>`:''}<div class="switch-row"><label for="invert-${l.id}">Invert 0 / 1</label><input id="invert-${l.id}" type="checkbox" data-field="invert" ${l.invert?'checked':''}></div><p class="hint">${readiness(l)}</p>${lineage.length?`<details open><summary class="hint">Preparation history</summary><p class="hint">${lineage.map(p=>esc(p.label)+' ← '+esc(p.source_name)).join('<br>')}</p></details>`:''}<p class="hint">${esc(layer.publisher||'')}${layer.feature_count!=null?' · '+Number(layer.feature_count).toLocaleString('en-US')+' features':''}</p></div>`;
}
// What a row shows at a glance: the drawn geometry, and how the next run uses the layer.
// The symbol follows what the map draws: features when the layer has vectors, otherwise its grid.
function layerKind(l){
 const layer=info(l);
 if(layer.has_vector&&layer.geometry_type){
  const name={point:'Point',line:'Line',polygon:'Polygon'}[layer.geometry_type];
  return {kind:layer.geometry_type,label:`${name} features${layer.has_raster?' · '+({mask:'0/1 grid mask',presence:'presence raster',values:'value raster'}[layer.raster_semantics]||'raster'):''}`};
 }
 if(layer.raster_semantics==='values')return {kind:'values',label:`Raster · measured values${layer.unit?' ('+layer.unit+')':''}`};
 return {kind:'grid',label:layer.raster_semantics==='presence'?'Raster · presence only':'Raster · 0/1 mask'};
}
function layerSymbol(l){
 const {kind,label}=layerKind(l),c=esc(l.color);
 const shape={
  point:`<circle cx="7" cy="7" r="4.5" fill="${c}" stroke="#595959" stroke-width=".75"/>`,
  line:`<path d="M1.5 11 L12.5 3" stroke="${c}" stroke-width="2.6" stroke-linecap="round"/>`,
  polygon:`<rect x="1.5" y="2.5" width="11" height="9" rx="1.5" fill="${c}" fill-opacity=".55" stroke="${c}" stroke-width="1.4"/>`,
  grid:`<rect x="1" y="1" width="5.5" height="5.5" fill="${c}"/><rect x="7.5" y="1" width="5.5" height="5.5" fill="${c}" fill-opacity=".3"/><rect x="1" y="7.5" width="5.5" height="5.5" fill="${c}" fill-opacity=".3"/><rect x="7.5" y="7.5" width="5.5" height="5.5" fill="${c}"/>`,
  values:`<rect x="1" y="1" width="4" height="12" fill="${c}" fill-opacity=".25"/><rect x="5" y="1" width="4" height="12" fill="${c}" fill-opacity=".6"/><rect x="9" y="1" width="4" height="12" fill="${c}"/>`
 }[kind];
 return `<svg class="layer-symbol" width="14" height="14" viewBox="0 0 14 14" role="img" aria-label="${esc(label)}"><title>${esc(label)}</title>${shape}</svg>`;
}
const MODE_LABEL={reference:'Reference only',exclude:'Exclude',add:'Weighted add'};
// Included layers that still need preparation carry a warning inside the chip; its menu explains why.
const warning=l=>needsThreshold(l)?'Needs a threshold before overlay':'Point or line layer without a buffer';
function modeChip(l){
 const text=l.mode==='exclude'?'Exclude':l.mode==='add'?`Add ×${l.weight}`:'Reference',warn=attention(l);
 const title=(l.mode==='reference'?'Reference only: shown on the map, never scored.'
  :l.visible?`${MODE_LABEL[l.mode]}: included in the next run.`:`${MODE_LABEL[l.mode]}, but switched off: not included in the next run.`)+(warn?` ${warning(l)}.`:'')+' Click to change.';
 return `<button type="button" class="mode-chip mode-${l.mode}${l.mode!=='reference'&&!l.visible?' off':''}${warn?' warn':''}" data-action="mode" aria-haspopup="menu" title="${title}" aria-label="${esc(l.name)}: ${esc(title)}">${warn?uiIcon('triangle-alert'):''}${text}${l.mode!=='reference'&&!l.visible?' <small>off</small>':''}</button>`;
}
// One line above the list: what the next run will use, and what still needs attention.
let highlightInputs=false;
function renderRunSummary(){
 const inputs=state.layers.filter(active),ex=inputs.filter(l=>l.mode==='exclude').length,add=inputs.length-ex;
 const unbuffered=inputs.filter(needsBuffer).length,threshold=inputs.filter(needsThreshold).length;
 const parts=inputs.length?[`${inputs.length} input${inputs.length===1?'':'s'}`,ex?`${ex} Exclude`:null,add?`${add} Add`:null].filter(Boolean).join(' · '):'no inputs yet';
 const warn=[threshold?`${threshold} need${threshold===1?'s':''} a threshold`:null,unbuffered?`${unbuffered} without buffer`:null].filter(Boolean).join(' · ');
 if(!inputs.length)highlightInputs=false;
 $('runSummary').innerHTML=`<span>Next run: <b>${parts}</b></span>${warn?`<span class="run-summary-warn">${uiIcon('triangle-alert')}${warn}</span>`:''}`;
 $('runSummary').title=inputs.length?(highlightInputs?'Show all layers normally':'Highlight the layers the next run uses'):'Set a layer to Exclude or Weighted add (click its chip, or Layer settings) to include it.';
 $('runSummary').setAttribute('aria-pressed',String(highlightInputs));$('runSummary').disabled=!inputs.length;
 $('layers').classList.toggle('highlight-inputs',highlightInputs);
}
$('runSummary').onclick=()=>{highlightInputs=!highlightInputs;renderRunSummary();};
// The chip opens a small menu with the three overlay modes.
function openModeMenu(button){
 const l=state.layers.find(x=>x.id===button.closest('[data-id]').dataset.id);if(!l)return;
 $('modeMenu').innerHTML=Object.entries(MODE_LABEL).map(([mode,label])=>`<button role="menuitemradio" aria-checked="${l.mode===mode}" data-mode="${mode}" class="${l.mode===mode?'chosen':''}">${label}${mode==='add'&&l.mode==='add'?` (weight ${l.weight})`:''}</button>`).join('')+(attention(l)?`<hr><button data-guidance class="menu-warn">${uiIcon('triangle-alert')}${needsThreshold(l)?'Needs a threshold…':'No buffer: what this means…'}</button>`:'')+(l.visible?'':'<hr><small class="menu-note">Switched off: turn the layer on to include it.</small>');
 $('modeMenu').dataset.id=l.id;$('modeMenu').hidden=false;
 const r=button.getBoundingClientRect(),menu=$('modeMenu');
 menu.style.left=Math.max(8,Math.min(innerWidth-menu.offsetWidth-8,r.right-menu.offsetWidth))+'px';menu.style.top=Math.min(innerHeight-menu.offsetHeight-8,r.bottom+4)+'px';
 menu.querySelector('[aria-checked=true]')?.focus();
}
function closeModeMenu(){$('modeMenu').hidden=true;}
$('modeMenu').addEventListener('click',e=>{
 const l=state.layers.find(x=>x.id===$('modeMenu').dataset.id);
 if(e.target.closest('[data-guidance]')){closeModeMenu();if(l)openGuidance(l.id);return;}
 const mode=e.target.closest('[data-mode]')?.dataset.mode;if(!mode||!l)return;closeModeMenu();
 if(mode!==l.mode){mutate(()=>l.mode=mode);nudge(l,mode!=='reference');}
});
document.addEventListener('click',e=>{if(!e.target.closest('#modeMenu,[data-action=mode]'))closeModeMenu();});
document.addEventListener('keydown',e=>{if(e.key==='Escape')closeModeMenu();});
$('layers').addEventListener('click',e=>{const chip=e.target.closest('[data-action=mode]');if(!chip)return;e.stopPropagation();closeLayerMenu();$('modeMenu').hidden||$('modeMenu').dataset.id!==chip.closest('[data-id]').dataset.id?openModeMenu(chip):closeModeMenu();});
// Nudge at the moment a layer starts counting, not only at run time.
function nudge(l,starts){
 if(!starts||!active(l))return;
 if(needsBuffer(l))toast(`${l.name} has no buffer:${bufferTip(l)}`,8000);
 else if(needsThreshold(l))toast(`${l.name}: ${readiness(l)}`,8000);
}

// Layer list interactions -------------------------------------------------------
function layerChange(e){const el=e.target,card=el.closest('[data-id]');if(!card)return;const l=state.layers.find(x=>x.id===card.dataset.id),f=el.dataset.field;if(!l||!f)return;if(el.type==='number'&&el.value.trim()===''){render();return;}let value=el.type==='checkbox'?el.checked:['number','range'].includes(el.type)?Number(el.value):el.value;if(typeof value==='number'&&(!Number.isFinite(value)||value<0)){render();return;}if(typeof value==='number')value=clampToInput(el,value);mutate(()=>{if(f==='enabled')l.visible=value;else l[f]=value;});
 nudge(l,(f==='mode'&&value!=='reference')||(f==='enabled'&&value));}
$('layers').addEventListener('change',layerChange);$('settingsLayers').addEventListener('change',layerChange);
// Typed values are kept within the control's range and rounded to its step, so 150% opacity becomes 100%.
function clampToInput(el,value){const min=el.min===''?-Infinity:Number(el.min),max=el.max===''?Infinity:Number(el.max),step=Number(el.step)||0;
 if(step)value=Number((Math.round(value/step)*step).toFixed(6));return Math.min(max,Math.max(min,value));}
// While a slider is dragged or a value typed, its partner shows the same number before the change is applied.
$('settingsLayers').addEventListener('input',e=>{const el=e.target,f=el.dataset.field;if(!f||!['number','range'].includes(el.type)||el.value==='')return;
 el.closest('.display-controls,.weight')?.querySelectorAll(`input[data-field="${f}"]`).forEach(x=>{if(x!==el)x.value=el.value;});});
// Per-layer actions live in one menu instead of toolbars around the map.
function openLayerMenu(button){
 const l=state.layers.find(x=>x.id===button.closest('[data-id]').dataset.id);if(!l)return;
 const tools=Object.keys(Tools.definitions).filter(t=>Tools.accepts(t,info(l))).map(t=>`<button data-menu="${t}" role="menuitem">${uiIcon({threshold:'filter',buffer:'circle-dot',rasterize:'grid-2x2',point:'map-pin'}[t])}${Tools.definitions[t].title}…</button>`).join('');
 $('layerMenu').innerHTML=`<button data-menu="settings" role="menuitem">${uiIcon('sliders-horizontal')}Layer settings…</button><button data-menu="info" role="menuitem">${uiIcon('info')}Information</button><button data-menu="rename" role="menuitem">${uiIcon('pencil')}Rename…</button><button data-menu="zoom" role="menuitem">${uiIcon('focus')}Zoom to layer</button>${isVector(l)?'<button data-menu="table" role="menuitem">'+uiIcon('table-2')+'Attribute table</button>':''}<hr>${tools}<hr><button data-menu="remove" role="menuitem" class="danger" title="Takes the layer off this scenario's list. Its catalog data is kept; add it again from Add layer.">${uiIcon('x')}Remove from this map</button>${info(l).kind==='derived'?`<button data-menu="deleteLayer" role="menuitem" class="danger">${uiIcon('trash-2')}Delete prepared layer…</button>`:''}`;
 $('layerMenu').dataset.id=l.id;$('layerMenu').hidden=false;
 const r=button.getBoundingClientRect(),menu=$('layerMenu');
 menu.style.left=Math.min(innerWidth-menu.offsetWidth-8,r.left)+'px';menu.style.top=Math.min(innerHeight-menu.offsetHeight-8,r.bottom+4)+'px';
 menu.querySelector('button').focus();
}
function closeLayerMenu(){$('layerMenu').hidden=true;}
$('layers').addEventListener('click',e=>{const button=e.target.closest('[data-action=menu]');if(button){e.stopPropagation();$('layerMenu').hidden||$('layerMenu').dataset.id!==button.closest('[data-id]').dataset.id?openLayerMenu(button):closeLayerMenu();}});
$('layerMenu').addEventListener('click',e=>{
 const action=e.target.closest('[data-menu]')?.dataset.menu,id=$('layerMenu').dataset.id;if(!action)return;closeLayerMenu();
 if(action==='remove')mutate(()=>state.layers=state.layers.filter(l=>l.id!==id));
 else if(action==='settings')openSettings(id);
 else if(action==='info')LayerInfo.open(id);
 else if(action==='table')AttributeTable.open(id);
 else if(action==='rename')startRename(id);
 else if(action==='zoom')zoomToLayer(id);
 else if(action==='deleteLayer'){const l=state.layers.find(x=>x.id===id);CatalogDialog.open('derived');if(l)CatalogDialog.askDeleteLayer(l.layerId);}
 else Tools.open(action,id);
});
// Rename in place: Enter or leaving the field saves, Escape cancels.
function startRename(id){
 const l=state.layers.find(x=>x.id===id),title=document.querySelector(`.compact-layer[data-id="${id}"] strong`);if(!l||!title)return;
 const input=document.createElement('input');input.className='rename-input';input.value=l.name;input.maxLength=200;input.setAttribute('aria-label','Layer name');
 title.replaceWith(input);input.focus();input.select();
 let done=false;const finish=save=>{if(done)return;done=true;const name=input.value.trim();if(save&&name&&name!==l.name)mutate(()=>l.name=name);else render();};
 input.onkeydown=e=>{if(e.key==='Enter')finish(true);else if(e.key==='Escape'){e.stopPropagation();finish(false);}};
 input.onblur=()=>finish(true);
}
async function zoomToLayer(id){
 const l=state.layers.find(x=>x.id===id);if(!l)return;
 try{const {bbox}=await api('GET',`/api/catalog/${encodeURIComponent(l.layerId)}/extent`);if(bbox)BoundaryMap.zoomTo(bbox);else toast(`${l.name} has no features to zoom to.`);}
 catch(error){toast(error.message);}
}
document.addEventListener('click',e=>{if(!e.target.closest('#layerMenu'))closeLayerMenu();});
let dragId=null;
$('layers').ondragstart=e=>{const handle=e.target.closest('.drag-handle');if(!handle)return;dragId=handle.dataset.id;e.dataTransfer.setData('text/plain',dragId);e.dataTransfer.effectAllowed='move';};
$('layers').ondragover=e=>{e.preventDefault();e.dataTransfer.dropEffect='move';};
$('layers').ondrop=e=>{e.preventDefault();const target=e.target.closest('.layer');if(!target||!dragId)return;const from=state.layers.findIndex(l=>l.id===dragId),to=state.layers.findIndex(l=>l.id===target.dataset.id);if(from>=0&&to>=0&&from!==to)mutate(()=>{const [item]=state.layers.splice(from,1);state.layers.splice(to,0,item);});dragId=null;};
$('layers').onkeydown=e=>{if(!e.altKey||!['ArrowUp','ArrowDown'].includes(e.key))return;const id=e.target.closest('[data-id]')?.dataset.id,from=state.layers.findIndex(l=>l.id===id),to=from+(e.key==='ArrowUp'?-1:1);if(from>=0&&to>=0&&to<state.layers.length){e.preventDefault();mutate(()=>{const [item]=state.layers.splice(from,1);state.layers.splice(to,0,item);});document.querySelector('.drag-handle[data-id="'+id+'"]').focus();}};
function openSettings(id){settingsId=id;$('layerSettings').hidden=false;render();$('settingsLayers').querySelector('input,select')?.focus();}
function closeSettings(){settingsId=null;$('layerSettings').hidden=true;}
$('closeSettings').onclick=closeSettings;
$('mapInfo').onclick=()=>$('infoDialog').showModal();$('closeInfo').onclick=()=>$('infoDialog').close();
document.addEventListener('keydown',e=>{if(e.key==='Escape'){closeLayerMenu();closeSettings();}});
// Layer guidance distinguishes blocking preparation from an optional buffer.
let guidanceLayer=null;
function openGuidance(id){
 guidanceLayer=state.layers.find(l=>l.id===id);if(!guidanceLayer)return;
 const blocked=needsThreshold(guidanceLayer);
 $('layerAlertTitle').textContent=guidanceLayer.name;
 $('layerAlertText').textContent=blocked?'This raster contains measured values rather than a 0/1 mask. Set a threshold to choose which values count, then use the prepared layer in overlay. This step is required before running.':`This point or line layer has no buffer. When you run overlay, it is buffered by ${Overlay.AUTO_BUFFER.distance} m (one grid cell) and converted to the 100 m grid automatically. If your criterion is a distance, such as “within 3 miles of a transmission line”, create a buffer with that distance instead.`;
 $('layerAlertTool').textContent=blocked?'Set threshold':'Create buffer';
 // A raster made from points or lines cannot be buffered; point to the feature layer it came from.
 const rasterOnly=!blocked&&!Tools.accepts('buffer',info(guidanceLayer)),origin=catalog.get(info(guidanceLayer).lineage?.[0]?.source_layer_id)?.name;
 if(rasterOnly)$('layerAlertText').textContent=`This raster was made from ${effectiveGeometry(info(guidanceLayer))} features, so only the cells they fall on count. A raster cannot be buffered: for criteria like “within 3 miles of …”, buffer the original feature layer${origin?` (${origin})`:''} instead and use that layer.`;
 $('layerAlertTool').hidden=rasterOnly;
 $('layerAlertAccept').hidden=blocked;$('layerAlertDialog').showModal();
}
$('closeLayerAlert').onclick=()=>$('layerAlertDialog').close();
$('layerAlertTool').onclick=()=>{$('layerAlertDialog').close();Tools.open(needsThreshold(guidanceLayer)?'threshold':'buffer',guidanceLayer.id);};
$('layerAlertAccept').onclick=()=>$('layerAlertDialog').close();
return {render:renderList,readiness,layerKind,openSettings,closeSettings};
})();
