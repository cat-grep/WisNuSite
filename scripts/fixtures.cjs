// Test fixtures created through the public API, so UI checks do not depend on (or leave) existing data.
const BASE='http://127.0.0.1:8080';
async function call(method,path,data){
 const response=await fetch(BASE+path,{method,headers:data?{'Content-Type':'application/json'}:{},body:data?JSON.stringify(data):undefined});
 const body=await response.json().catch(()=>null);
 if(!response.ok)throw Object.assign(new Error(`${method} ${path}: ${response.status} ${JSON.stringify(body)}`),{status:response.status});
 return body;
}
// A statewide scenario whose named layers are all Exclude, plus one completed overlay run.
async function makeRun(name,layerNames){
 const catalog=(await call('GET','/api/catalog')).items;
 const layers=layerNames.map((layerName,i)=>{const layer=catalog.find(l=>l.name===layerName);if(!layer)throw new Error('Missing catalog layer: '+layerName);return {id:'fixture-'+i,layer_id:layer.layer_id,name:layerName,visible:true,mode:'exclude'};});
 const scenario=await call('POST','/api/scenarios',{name,spec:{scope:{kind:'state',ids:['55']},layers}});
 const job=await call('POST','/api/runs',{scenario_id:scenario.scenario_id,version:1});
 for(let i=0;i<600;i++){
  const state=await call('GET','/api/jobs/'+job.job_id);
  if(state.status==='completed')return {scenarioId:scenario.scenario_id,runId:job.job_id};
  if(!['queued','running'].includes(state.status))throw new Error(`Fixture overlay ${state.status}: ${state.error}`);
  await new Promise(resolve=>setTimeout(resolve,1000));
 }
 throw new Error('Fixture overlay timed out');
}
// Permanently deletes every run (visible or hidden) of these scenarios, then the scenarios.
async function removeScenarios(ids){
 ids=[...new Set(ids.filter(Boolean))];if(!ids.length)return;
 const runs=[...(await call('GET','/api/runs')).items,...(await call('GET','/api/runs?hidden=true')).items];
 for(const run of runs)if(ids.includes(run.scenario_id))await call('DELETE','/api/runs/'+run.run_id).catch(e=>{if(e.status!==404)throw e;});
 for(const id of ids)await call('DELETE','/api/scenarios/'+id).catch(e=>{if(e.status!==404)throw e;});
}
// Permanently deletes prepared layers (and layers made from them); already-deleted ones are skipped.
async function removeLayers(ids){
 for(const id of [...new Set(ids.filter(Boolean))])await call('DELETE','/api/catalog/'+encodeURIComponent(id)).catch(e=>{if(e.status!==404)throw e;});
}
module.exports={makeRun,removeScenarios,removeLayers};
