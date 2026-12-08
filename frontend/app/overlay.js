// Overlay runs: the Run checklist, automatic buffer and grid conversion, and the run job.
const Overlay=(()=>{
function renderResults(){
 if(result)result.stale=analysisKey(result.run.spec)!==analysisKey(spec());
 const text=runJob?'Analysis in progress':result?`Run ${String(result.run.run_number).padStart(2,'0')}${result.stale?' · outdated':''}`:'';
 $('resultState').textContent=text;$('resultState').hidden=!text;$('resultState').classList.toggle('stale',!!result?.stale&&!runJob);
 $('calculate').innerHTML=uiIcon(runJob?'info':'play')+'<span>'+(runJob?'View progress':'Run overlay')+'</span>';
 AttributeTable.render();
}
// Before a run: block what cannot be fixed automatically, warn about points and lines without
// a buffer, and convert features to the grid automatically.
let preflightPlan=null;
$('calculate').onclick=async()=>{
 if(Activity.active){Activity.show();return;}
 const inputs=state.layers.filter(active);
 if(!inputs.length){toast('Include at least one layer first: in Layer menu → Layer settings, set Overlay mode to Exclude or Weighted add.',8000);return;}
 const blocked=inputs.filter(needsThreshold),autoBuffer=inputs.filter(l=>needsBuffer(l)&&Tools.accepts('buffer',info(l)));
 const asIs=inputs.filter(l=>needsBuffer(l)&&!Tools.accepts('buffer',info(l))),convert=inputs.filter(l=>needsRasterize(l)&&!autoBuffer.includes(l));
 const adds=inputs.filter(l=>l.mode==='add'),zeroWeights=adds.length&&adds.every(l=>!l.weight),notes=[];
 if(!adds.length)notes.push('Only Exclude layers are included, so the result shows eligible and excluded areas without scores.');
 if(zeroWeights)notes.push('Every Weighted add layer has weight 0, so all eligible cells will score 0.');
 if(blocked.length||autoBuffer.length||asIs.length||zeroWeights){showPreflight({blocked,autoBuffer,asIs,convert,notes});return;}
 await prepareAndRun(convert);
};
function showPreflight({blocked,autoBuffer,asIs,convert,notes}){
 const item=(l,tool,label)=>`<li><span>${esc(l.name)}</span><button type="button" data-preflight="${tool}" data-id="${esc(l.id)}">${label}</button></li>`;
 $('preflightBody').innerHTML=
  (blocked.length?`<section class="preflight preflight-block"><h3>Needs a threshold first</h3><p>These layers hold measured values, not yes/no areas. Choose which values count, for example “slope above 12”.</p><ul>${blocked.map(l=>item(l,'threshold','Threshold…')).join('')}</ul></section>`:'')+
  (autoBuffer.length?`<section class="preflight preflight-warn"><h3>Buffered automatically by ${AUTO_BUFFER.distance} m</h3><p>These points and lines have no buffer. Before the run they are buffered by ${AUTO_BUFFER.distance} m (one grid cell) and converted to the 100 m grid, so cells within ${AUTO_BUFFER.distance} m of a feature count. For criteria like “within 3 miles of a transmission line”, choose the distance yourself.</p><ul>${autoBuffer.map(l=>item(l,'buffer','Other distance…')).join('')}</ul></section>`:'')+
  (asIs.length?`<section class="preflight preflight-warn"><h3>Used as is</h3><p>${asIs.map(l=>esc(l.name)).join(', ')} ${asIs.length===1?'is a raster':'are rasters'} made from points or lines. A raster cannot be buffered, so only the cells the features fall on count. For a distance, buffer the original feature layer and use that instead.</p></section>`:'')+
  (convert.length?`<section class="preflight preflight-info"><h3>Converted automatically</h3><p>${convert.map(l=>esc(l.name)).join(', ')} will be turned into 100 m grid masks (by cell center) before the run. The step is recorded in each layer’s preparation history.</p></section>`:'')+
  (notes.length?`<section class="preflight preflight-info">${notes.map(n=>`<p>${esc(n)}</p>`).join('')}</section>`:'');
 $('preflightRun').disabled=!!blocked.length;
 $('preflightRun').textContent=blocked.length?'Resolve the items above first':autoBuffer.length?`Buffer ${AUTO_BUFFER.distance} m and run`:'Run overlay';
 preflightPlan={autoBuffer,convert,snapshot:JSON.stringify(state)};$('preflightDialog').showModal();
}
$('preflightBody').onclick=e=>{const b=e.target.closest('[data-preflight]');if(!b)return;$('preflightDialog').close();Tools.open(b.dataset.preflight,b.dataset.id);};
$('preflightCancel').onclick=$('closePreflight').onclick=()=>$('preflightDialog').close();
$('preflightRun').onclick=async()=>{$('preflightDialog').close();if(preflightPlan.snapshot!==JSON.stringify(state)){toast('Settings changed. Review the Run checklist again.');return;}await prepareAndRun(preflightPlan.convert,preflightPlan.autoBuffer);};
// Points and lines without a buffer get one grid cell (100 m); an earlier identical buffer is reused.
const AUTO_BUFFER={distance:100,unit:'m'};
async function bufferFor(layerId){
 Activity.check();
 const earlier=[...catalog.values()].find(x=>x.source_layer_id===layerId&&x.lineage?.at(-1)?.tool==='buffer'&&x.lineage.at(-1).params?.distance===AUTO_BUFFER.distance&&x.lineage.at(-1).params?.unit===AUTO_BUFFER.unit);
 if(earlier)return earlier.layer_id;
 const source=catalog.get(layerId);
 const job=await Activity.job('/api/tools/buffer',{source_layer_id:layerId,name:`${source.name} · Buffer ${AUTO_BUFFER.distance} m`,params:AUTO_BUFFER},`Buffer: ${source.name}`);
 if(job.status!=='completed')throw new Error(`${source.name}: ${job.error||job.status}`);
 catalog.set(job.output.layer.layer_id,job.output.layer);return job.output.layer.layer_id;
}
// Reuse an earlier cell-centre rasterization of the same source rather than repeating it.
async function rasterizeFor(layerId){
 Activity.check();
 const earlier=[...catalog.values()].find(x=>x.source_layer_id===layerId&&x.raster_semantics==='mask'&&x.lineage?.at(-1)?.tool==='rasterize'&&!x.lineage.at(-1).params?.all_touched);
 if(earlier)return earlier.layer_id;
 const source=catalog.get(layerId);
 const job=await Activity.job('/api/tools/rasterize',{source_layer_id:layerId,name:`${source.name} · 100 m grid`,params:{all_touched:false}},`Rasterize: ${source.name}`);
 if(job.status!=='completed')throw new Error(`${source.name}: ${job.error||job.status}`);
 catalog.set(job.output.layer.layer_id,job.output.layer);return job.output.layer.layer_id;
}
async function prepareAndRun(convert,autoBuffer=[]){
 if(Activity.active){Activity.show();return;}
 const initial=JSON.stringify(state),scenarioId=scenario.id;
 const buffers=[...new Set(autoBuffer.map(l=>l.layerId))],sources=[...new Set(convert.map(l=>l.layerId))].filter(id=>!buffers.includes(id));
 Activity.begin('Run analysis');runJob={job_id:null};renderResults();
 try{
  // Sequential stages expose truthful progress and stop before scheduling dependent work.
  const masks=new Map();
  for(const id of buffers)masks.set(id,await rasterizeFor(await bufferFor(id)));
  for(const id of sources)masks.set(id,await rasterizeFor(id));
  Activity.check();
  if(scenario.id!==scenarioId||JSON.stringify(state)!==initial)throw new Error('The workspace changed during preparation. Prepared layers are retained; review your settings and run again.');
  // The included layer switches to its grid; its features stay in the list just above it as a reference layer.
  if(masks.size)mutate(()=>{for(const l of state.layers.filter(x=>active(x)&&masks.has(x.layerId))){
   const features=l.layerId;l.layerId=masks.get(features);
   if(!state.layers.some(x=>x.layerId===features))state.layers.splice(state.layers.indexOf(l),0,{...l,id:crypto.randomUUID(),layerId:features,name:`${l.name} · features`,mode:'reference',weight:1,invert:false});
  }});
  await runOverlay();
 }catch(error){Activity.fail(error);}
 finally{runJob=null;render();}
}
async function runOverlay(){
 Activity.stage('Saving scenario');
 const frozen=JSON.stringify(state);
 if((dirty()||Scenarios.isDraft())&&!await Scenarios.save())throw new Error('The scenario could not be saved. No overlay was started.');
 Activity.check();
 if(JSON.stringify(state)!==frozen)throw new Error('The workspace changed while saving. Review your settings and run again.');
 const job=await Activity.job('/api/runs',{scenario_id:scenario.id,version:scenario.version},'Overlay');
 // A completed server job wins a cancellation race; do not call its result cancelled.
 try{
  result={run:await api('GET',`/api/runs/${job.output.run_id}`)};resultVisible=true;RunHistory.load();
  Activity.finish('Completed',Activity.cancelled?'The analysis completed before cancellation took effect. Its result is available.':'Analysis complete. The result is shown on the map and retained in Run history.');
 }catch{Activity.finish('Completed','The analysis completed, but its map could not be loaded. Reopen the result from Run history.');}
}
return {AUTO_BUFFER,renderResults,prepareAndRun};
})();
