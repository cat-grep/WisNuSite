// Shared state and helpers. Each feature module in this folder is one object that reads and
// changes this state and calls render() after a change; main.js starts the application.
const $ = id => document.getElementById(id);
const esc = value => String(value).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
// Okabe-Ito hues: distinguishable with red-green colour blindness (checked for all pairs). Sky blue is kept for water.
const PALETTE=['#E69F00','#009E73','#D55E00','#CC79A7','#0072B2'],WATER_COLOR='#56B4E9',WATER_LAYERS=new Set(['Open Water']);
function layerColor(layer,index){return WATER_LAYERS.has(layer.name)?WATER_COLOR:PALETTE[index%PALETTE.length];}
// Context layers for a new scenario. All start as Reference: each needs a buffer or a
// threshold before it can express a siting criterion.
const DEFAULT_LAYERS=[['Transmission Network','reference'],['Primary and Secondary Roads','reference'],['Open Water','reference'],['Population Center (density-based)','reference'],['Energy Generation (Power Plants)','reference']];
const SCENARIO_KEY='wisnusite-scenario';

// API --------------------------------------------------------------------------
async function api(method,path,body,headers={},options={}){
 const response=await fetch(path,{...options,method,headers:{'Content-Type':'application/json',...headers},body:body===undefined?undefined:JSON.stringify(body)});
 const data=await response.json().catch(()=>({}));
 if(!response.ok){const detail=data.detail,error=new Error(typeof detail==='string'?detail:detail?.message||(Array.isArray(detail)?detail.map(d=>d.msg).join('; '):`Request failed (${response.status})`));error.status=response.status;error.detail=detail;throw error;}
 return data;
}
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));

// State ------------------------------------------------------------------------
const catalog=new Map();
const STATEWIDE={kind:'state',ids:['55']};
let assistantUI=null;
let state={name:'Wisconsin · Initial screening',scope:STATEWIDE,layers:[]},past=[],future=[];
let scenario=null,savedJson=null,result=null,resultVisible=true,runJob=null,timer;
// Whether the run result is drawn above the layers or below them; remembered in this browser only.
let resultOnTop=true;try{resultOnTop=localStorage.getItem('wisnusite.resultOrder')!=='bottom';}catch{}
const info=l=>catalog.get(l.layerId)||{};
const isVector=l=>!!info(l).has_vector;
const ready=l=>!!info(l).overlay_ready;
// Guidance for people without GIS training: what an included layer still needs before overlay.
// The geometry a layer represents after its preparation steps (a buffer turns points and lines into areas).
function effectiveGeometry(layer){
 const ops=layer.lineage||[];
 let geometry=ops.length?catalog.get(ops[0].source_layer_id)?.geometry_type??null:layer.geometry_type;
 for(const op of ops)geometry=op.tool==='buffer'?'polygon':op.tool==='point'?'point':geometry;
 return layer.has_vector&&layer.geometry_type?layer.geometry_type:geometry;
}
const needsBuffer=l=>['point','line'].includes(effectiveGeometry(info(l)));
const needsRasterize=l=>{const layer=info(l);return !!layer.has_vector&&layer.raster_semantics!=='mask';};
const needsThreshold=l=>{const layer=info(l);return !layer.has_vector&&layer.raster_semantics!=='mask';};
// An included point or line layer without a buffer is flagged every time, even when a ready-made
// grid mask exists: the mask covers the features themselves, not a distance around them.
const attention=l=>active(l)&&(needsThreshold(l)||needsBuffer(l));
const active=l=>l.visible&&l.mode!=='reference';
function toast(message,ms=4500){$('toast').textContent=message;$('toast').hidden=false;clearTimeout(timer);timer=setTimeout(()=>$('toast').hidden=true,ms);}
const normalizeScope=scope=>!scope||scope==='wisconsin'?STATEWIDE:{kind:scope.kind,ids:[...scope.ids].sort()};
function spec(from=state){return {scope:from.scope,layers:from.layers.map(l=>({id:l.id,layer_id:l.layerId,name:l.name,visible:l.visible,mode:l.mode,weight:l.weight,invert:l.invert,color:l.color,opacity:l.opacity,point_size:l.pointSize??6,line_width:l.lineWidth??1}))};}
function fromSpec(name,s){return {name,scope:normalizeScope(s.scope),layers:s.layers.map(l=>({id:l.id,layerId:l.layer_id,name:l.name,visible:l.visible??true,mode:l.mode??'reference',weight:l.weight??1,invert:!!l.invert,color:l.color??PALETTE[0],opacity:l.opacity??75,pointSize:l.point_size??6,lineWidth:l.line_width??1}))};}
// Only these fields change overlay results; colors, symbols, opacity and order do not.
function analysisKey(s){return JSON.stringify({scope:normalizeScope(s.scope),inputs:s.layers.filter(l=>l.visible&&l.mode!=='reference').map(l=>[l.layer_id,l.mode,l.mode==='add'?l.weight:null,l.invert]).sort()});}
const dirty=()=>JSON.stringify({name:state.name,spec:spec()})!==savedJson;
function instance(layer,mode='reference'){return {id:crypto.randomUUID(),layerId:layer.layer_id,name:layer.name,visible:true,mode,weight:1,invert:false,color:layerColor(layer,state.layers.length),opacity:75,pointSize:6,lineWidth:1};}
function remember(){past.push(JSON.stringify(state));if(past.length>40)past.shift();future=[];}
// While the assistant applies an approved plan to the server draft, local edits wait; the result is adopted as one undo step.
let applying=false;
function held(){if(applying)toast('The assistant is applying your approved changes. Try again in a moment.');return applying;}
function mutate(action){if(held()){render();return;}remember();action();render();}
function opt(values,selected){return values.map(x=>`<option value="${esc(x[0])}" ${x[0]===selected?'selected':''}>${esc(x[1])}</option>`).join('');}
const count=n=>Number(n).toLocaleString('en-US');
const when=s=>s?new Date(s).toLocaleString('en-US',{dateStyle:'medium',timeStyle:'short'}):'';
const pct=(n,d)=>d?(100*n/d).toFixed(1)+'%':'0%';
// Areas are shown in square miles for US readers: one 100 m cell is 0.003861 mi² (backend/app/exports.py CELL_MI2).
const CELL_MI2=100*100/2589988.110336;
// The same rounding as the server's findings: a single cell (0.004 mi²) still shows, large areas are whole numbers.
function areaText(v){const a=Math.abs(v),d=a<1?3:a<10?2:0;return a===0?'0':(v<0?'−':'')+a.toLocaleString('en-US',{minimumFractionDigits:d,maximumFractionDigits:d});}
const runName=run=>`Run ${String(run.run_number).padStart(2,'0')}`;
function runLabel(run){return `Run ${String(run.run_number).padStart(2,'0')} · ${run.name}`;}
// Deletes ask in place: the row turns into a short question with Cancel and Delete.
function confirmInPlace(row,message,onConfirm,onCancel){
 row.classList.add('confirming');
 row.innerHTML=`<p>${message}</p><div class="tool-actions"><button type="button" data-confirm-cancel>Cancel</button><button type="button" class="danger-button" data-confirm-ok>Delete</button></div>`;
 row.querySelector('[data-confirm-cancel]').onclick=e=>{e.preventDefault();e.stopPropagation();onCancel();};
 const ok=row.querySelector('[data-confirm-ok]');
 ok.onclick=async e=>{e.preventDefault();e.stopPropagation();ok.disabled=true;if(!await onConfirm())ok.disabled=false;};
 ok.focus();
}

// Rendering: every module draws its part of the page from the shared state.
function render(){
 assistantUI?.workspaceChanged();Workspace.schedule();
 Scenarios.renderToolbar();Scope.renderButton();LayerList.render();Overlay.renderResults();MapView.renderLayers();
}
