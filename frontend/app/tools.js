// Preparation tools: Threshold, Buffer, Rasterize and Polygon to point.
const Tools=(()=>{
let activeTool='threshold',toolFields=[],preset=null;
const toolDefinitions={
 threshold:{title:'Threshold',description:'Keep features whose attributes match, or turn raster values into a 0/1 mask. Missing values never match.'},
 buffer:{title:'Buffer',description:'Mark everything within a distance of the input features. Only feature (vector) layers can be buffered; rasters cannot.'},
 rasterize:{title:'Rasterize',description:'Burn features onto the shared EPSG:3071, 100 m grid as a 0/1 mask ready for overlay.'},
 point:{title:'Polygon to point',description:'Create one point per polygon, at its centroid or at a point guaranteed to lie inside it. Buffer or Rasterize the points next.'}
};
const usableRaster=layer=>['mask','values'].includes(layer.raster_semantics);
// Clip, Intersect, Dissolve/Union, Repair and Reproject are omitted: the analysis area, overlay and import pipeline already cover them.
function toolAccepts(tool,layer){return tool==='threshold'?layer.has_vector||usableRaster(layer):tool==='buffer'?!!layer.has_vector:tool==='rasterize'?!!layer.has_vector:!!layer.has_vector&&layer.geometry_type==='polygon';}
const OPS=[['>','>'],['>=','≥'],['<','<'],['<=','≤'],['=','='],['!=','≠']],SYMBOLS=Object.fromEntries(OPS);
// The settings as the form shows them; also what a job is submitted with.
function readParams(layer){
 if(activeTool==='threshold')return {logic:$('toolLogic').value,input:toolInput(layer),rules:[...document.querySelectorAll('.tool-rule')].map(row=>{
  const field=toolFields.find(f=>f.name===row.querySelector('.tool-field').value),raw=row.querySelector('.tool-value').value;
  return {field:field?.name,op:row.querySelector('.tool-op').value,value:field?.type==='number'?Number(raw):raw};})};
 if(activeTool==='buffer')return {distance:Number($('toolDistance').value),unit:$('toolUnit').value};
 if(activeTool==='point')return {method:$('toolMethod').value};
 return {all_touched:$('toolTouched').checked};
}
// Default output names carry the setting, so several thresholds of one layer do not share a name
// (the same names as tools.default_name on the server).
function autoName(sourceName,tool,p){
 const suffix=tool==='threshold'?(p.rules||[]).map(r=>`${r.field==='pixel_value'?'value':r.field} ${SYMBOLS[r.op]||r.op} ${r.value}`).join(` ${p.logic} `)
  :tool==='buffer'?`Buffer ${p.distance} ${p.unit}`:tool==='rasterize'?'100 m grid':'Points';
 return `${sourceName} · ${suffix}`.slice(0,120);
}
// The name follows the settings until someone types their own.
function syncName(){const source=toolSource();if(source&&$('toolOutput').dataset.auto==='1')$('toolOutput').value=autoName(source.name,activeTool,readParams(source.layer));}
// A preset ({source, params, name, onSubmit}) repeats a recorded step: the input is that step's catalog
// layer, the recorded parameters are filled in, and the edited parameters go to onSubmit.
function openTool(tool,sourceId,options=null){
 activeTool=tool;preset=options;const definition=toolDefinitions[tool];
 $('toolTitle').textContent=definition.title+(preset?' · Prepare again':'');$('toolDescription').textContent=definition.description;
 const sources=preset?[]:state.layers.filter(l=>catalog.has(l.layerId)&&toolAccepts(tool,info(l)));
 $('toolSource').innerHTML=preset?`<option value="">${esc(preset.source.name)}</option>`:sources.map(l=>`<option value="${esc(l.id)}">${esc(l.name)}</option>`).join('');
 $('toolSource').disabled=!!preset;
 if(sources.some(l=>l.id===sourceId))$('toolSource').value=sourceId;
 $('createTool').textContent=preset?'Prepare again':'Create';
 $('createTool').disabled=!preset&&!sources.length;renderToolParameters();$('toolDialog').showModal();
}
// The input: the recorded step's catalog layer, or the chosen workspace layer.
function toolSource(){
 if(preset)return {name:preset.source.name,layerId:preset.source.layer_id,layer:preset.source};
 const l=state.layers.find(x=>x.id===$('toolSource').value);
 return l&&{name:l.name,layerId:l.layerId,layer:info(l),instance:l};
}
function toolInput(layer){return $('toolInput')?.value||(layer.has_vector?'vector':'raster');}
async function renderToolParameters(){
 const source=toolSource(),layer=source?.layer;
 if(!layer){$('toolParameters').innerHTML='<p>Add a compatible input layer first.</p>';$('toolOutput').value='';return;}
 // A prepared-again step keeps its recorded name unless that name was the default for the recorded settings.
 $('toolOutput').value=preset?preset.name:'';$('toolOutput').dataset.auto=!preset||preset.name===autoName(source.name,activeTool,preset.params)?'1':'0';
 const both=activeTool==='threshold'&&layer.has_vector&&usableRaster(layer);
 const choice=both?`<label for="toolInput">Input</label><select id="toolInput"><option value="vector">Features (${Number(layer.feature_count).toLocaleString('en-US')})</option><option value="raster">100 m mask</option></select>`:'';
 const units=activeTool==='buffer'?'<label for="toolDistance">Buffer distance</label><div class="row"><input id="toolDistance" type="number" min="0.01" step="any" value="5" required><select id="toolUnit" aria-label="Buffer unit"><option selected>mi</option><option>km</option><option>m</option></select></div><p class="hint" id="bufferHint"></p>':'';
 $('toolParameters').innerHTML=activeTool==='buffer'?units:activeTool==='point'?'<label for="toolMethod">Point location</label><select id="toolMethod"><option value="centroid">Centroid</option><option value="inside">Inside each polygon</option></select><p class="hint">A centroid can fall outside a curved or hollow polygon; “Inside each polygon” always lands on it. Attributes are kept.</p>':activeTool==='threshold'?`${choice}<label for="toolLogic">Match conditions</label><select id="toolLogic"><option value="AND">All (AND)</option><option value="OR">Any (OR)</option></select><div id="toolRules"></div><button id="addToolRule" type="button">+ Condition</button><p class="hint" id="thresholdHint"></p>`:'<p class="hint">EPSG:3071 · 100 m · Shared reference grid<br>Feature = 1; elsewhere 0. Overlapping features still count once.</p><label><input id="toolTouched" type="checkbox"> Include all touched cells (default: cell center)</label>';
 $('toolInput')?.addEventListener('change',renderToolRules);
 if(activeTool==='buffer')$('bufferHint').textContent='Creates buffered features (polygons). They are converted to the 100 m grid automatically when you run overlay.';
 const p=preset?.params||{};
 if(preset&&activeTool==='buffer'){$('toolDistance').value=p.distance;$('toolUnit').value=p.unit;}
 if(preset&&activeTool==='point')$('toolMethod').value=p.method;
 if(preset&&activeTool==='rasterize')$('toolTouched').checked=!!p.all_touched;
 if(preset&&activeTool==='threshold'){$('toolLogic').value=p.logic||'AND';if($('toolInput')&&p.input)$('toolInput').value=p.input;}
 if(activeTool==='threshold')await renderToolRules();
 syncName();
}
async function renderToolRules(){
 if(activeTool!=='threshold')return;
 const source=toolSource(),layer=source.layer,vector=toolInput(layer)==='vector';
 toolFields=[{name:'pixel_value',type:'number'}];
 if(vector){try{toolFields=(await api('GET',`/api/catalog/${source.layerId}`)).fields.filter(f=>['number','text'].includes(f.type));}catch(error){toast(error.message);}}
 $('toolRules').innerHTML='';$('addToolRule').onclick=()=>addToolRule();
 // Recorded conditions apply to the input they were written for; switching input starts afresh.
 const p=preset?.params,recorded=p&&toolInput(layer)===(p.input||toolInput(layer))?p.rules:null;
 const missing=(recorded||[]).filter(r=>!toolFields.some(f=>f.name===r.field)).map(r=>r.field);
 (recorded?.length?recorded:[null]).forEach(rule=>addToolRule(rule));
 $('thresholdHint').textContent=(missing.length?`${missing.join(', ')} ${missing.length===1?'is':'are'} no longer a field of this layer; choose another. `:'')+(vector?'Keeps matching features; features with a missing value in a condition field never match. Rasterize the output for overlay.':'Matching cells = 1; other valid cells = 0. NoData is preserved.');
}
function addToolRule(rule=null){
 const row=document.createElement('div');row.className='row tool-rule';
 row.innerHTML=`<select class="tool-field" aria-label="Threshold field">${opt(toolFields.map(f=>[f.name,f.name]),toolFields.find(f=>f.name==='voltage')?'voltage':toolFields[0]?.name)}</select><select class="tool-op" aria-label="Threshold operator"></select><input class="tool-value" required aria-label="Threshold value"><button type="button" aria-label="Remove threshold condition">${uiIcon('x')}</button>`;
 const sync=()=>{const field=toolFields.find(f=>f.name===row.querySelector('.tool-field').value),number=field?.type!=='text',ops=row.querySelector('.tool-op'),value=row.querySelector('.tool-value');
  ops.innerHTML=opt(OPS.filter(o=>number||['=','!='].includes(o[0])),ops.value||(number?'>':'='));value.type=number?'number':'text';value.step='any';if(number&&!value.value)value.value=field?.name==='voltage'?115:0;};
 const known=rule&&toolFields.some(f=>f.name===rule.field);if(known)row.querySelector('.tool-field').value=rule.field;
 row.querySelector('.tool-field').onchange=()=>{row.querySelector('.tool-value').value='';sync();};sync();
 if(known){row.querySelector('.tool-op').value=rule.op;row.querySelector('.tool-value').value=rule.value;}
 row.querySelector('button').onclick=()=>{if($('toolRules').children.length>1){row.remove();syncName();}};$('toolRules').append(row);syncName();
}
$('toolSource').onchange=renderToolParameters;$('closeTool').onclick=()=>$('toolDialog').close();
$('toolForm').onsubmit=async e=>{
 e.preventDefault();if(Activity.active){$('toolDialog').close();Activity.show();return;}const chosen=toolSource();if(!chosen)return;
 const name=$('toolOutput').value.trim();if(!name){$('toolOutput').setCustomValidity('Enter an output name.');$('toolOutput').reportValidity();return;}
 const layer=chosen.layer,params=readParams(layer);
 if(preset){const {onSubmit}=preset;$('toolDialog').close();onSubmit(params,name);return;}
 const source=chosen.instance,title=toolDefinitions[activeTool].title,originScenario=scenario.id,originState=JSON.stringify(state);
 $('toolDialog').close();Activity.begin(title);
 try{
  const job=await Activity.job(`/api/tools/${activeTool}`,{source_layer_id:source.layerId,name,params},`${title}: ${source.name}`);
  const output=job.output.layer,stats=job.output.stats;catalog.set(output.layer_id,output);
  if(originScenario!==scenario.id||originState!==JSON.stringify(state)){Activity.finish('Completed','The workspace changed. The output is available in Prepared layers; add it when ready.');return;}
  const index=state.layers.findIndex(l=>l.id===source.id);
  mutate(()=>state.layers.splice(Math.max(0,index),0,{...instance(output),color:source.color}));
  const counts=stats.matched!=null?` · ${stats.matched} of ${stats.total} features matched${stats.missing_values?`, ${stats.missing_values} with missing values`:''}`:stats.ones!=null?` · ${Number(stats.ones).toLocaleString('en-US')} cells = 1`:'';
  // Tell the next step in plain words, so the chain Threshold → Buffer → (automatic) grid is discoverable.
  const geometry=effectiveGeometry(output),linear=['point','line'].includes(geometry);
  const next=linear?`Next: Layer menu → Buffer it; ${geometry}s can participate in overlay without a buffer; only rasterized feature cells contribute.`
   :output.overlay_ready||output.has_vector?'Ready to use in overlay'+(output.overlay_ready?'.':'; it is converted to the 100 m grid automatically when you run.')
   :'Next: Layer menu → Threshold to choose which values count.';
  Activity.finish('Completed',`${name} added${counts}. ${next}`);
 }catch(error){Activity.fail(error);}
};
$('toolOutput').oninput=()=>{$('toolOutput').setCustomValidity('');$('toolOutput').dataset.auto='0';};
$('toolParameters').addEventListener('input',syncName);$('toolParameters').addEventListener('change',syncName);
return {definitions:toolDefinitions,accepts:toolAccepts,open:openTool};
})();
