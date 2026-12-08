// Prepare again: repeat one recorded preparation step with edited parameters, then repeat the steps
// after it with their recorded parameters, so a criterion changes without rebuilding it by hand.
// The workspace layer switches to the new result; the old layers stay in Prepared layers.
const Rebuild=(()=>{
// The layer each step produced: the next step's input, and the layer itself for the last step.
function outputs(layer){
 const steps=layer.lineage||[];
 return steps.map((s,i)=>i<steps.length-1?catalog.get(steps[i+1].source_layer_id):layer);
}
const distance=p=>`${p.distance} ${p.unit}`;
// Names follow the edit: an output named after the old buffer distance, and later outputs named
// after the edited step's output, take the new wording.
function renames(step,params,oldName,newName){
 let from=oldName,to=newName;
 if(step.tool==='buffer'&&newName===oldName&&distance(step.params)!==distance(params)&&oldName.includes('Buffer '+distance(step.params)))
  to=oldName.replace('Buffer '+distance(step.params),'Buffer '+distance(params));
 return {first:to,later:name=>from!==to&&name.startsWith(from)?to+name.slice(from.length):name};
}
// id: the workspace layer whose Information card was open; index: the step to repeat.
function start(id,index){
 const l=state.layers.find(x=>x.id===id),layer=l&&catalog.get(l.layerId),steps=layer?.lineage||[],step=steps[index];
 const source=step&&catalog.get(step.source_layer_id);
 if(!step||!source||!Tools.definitions[step.tool]){toast('This step cannot be prepared again: its input is no longer in the catalog.');return;}
 if(Activity.active){Activity.show();return;}
 const made=outputs(layer);
 Tools.open(step.tool,null,{source,params:structuredClone(step.params||{}),name:made[index]?.name||layer.name,
  onSubmit:(params,name)=>run(l,layer,index,params,name,made)});
}
async function run(l,layer,index,params,name,made){
 const steps=layer.lineage,originScenario=scenario.id,originState=JSON.stringify(state);
 const {first,later}=renames(steps[index],params,made[index]?.name||name,name);
 Activity.begin('Prepare again: '+l.name);
 try{
  let input=steps[index].source_layer_id;
  for(let i=index;i<steps.length;i++){
   Activity.check();
   const step=steps[i],definition=Tools.definitions[step.tool],source=catalog.get(input);
   const body={source_layer_id:input,name:i===index?first:later(made[i]?.name||`${source.name} · ${definition.title}`),params:i===index?params:step.params};
   const job=await Activity.job(`/api/tools/${step.tool}`,body,`${definition.title}: ${source.name}`);
   catalog.set(job.output.layer.layer_id,job.output.layer);input=job.output.layer.layer_id;
  }
  const result=catalog.get(input),repeated=steps.length-index;
  const summary=`${repeated} step${repeated===1?'':'s'} prepared again (${result.lineage.slice(index).map(s=>s.label).join(' → ')}).`;
  // Like the tools: a workspace edited meanwhile is left alone, and the result waits in Prepared layers.
  const target=state.layers.find(x=>x.id===l.id);
  if(originScenario!==scenario.id||originState!==JSON.stringify(state)||target?.layerId!==layer.layer_id){
   Activity.finish('Completed',`${summary} The workspace changed meanwhile, so ${result.name} is in Prepared layers; add it when ready.`);return;
  }
  mutate(()=>{target.layerId=input;});
  Activity.finish('Completed',`${summary} ${target.name} now uses ${result.name}; the previous layer stays in Prepared layers.`);
 }catch(error){Activity.fail(error);}
}
return {start};
})();
