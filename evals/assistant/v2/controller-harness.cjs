// v2 controller fixtures and independent assertions. Gold never reaches a live model.
const {isDeepStrictEqual:equal}=require('node:util');
const {Simulator}=require('../harness/simulator.cjs');
const {runStaged}=require('../staged/controller.cjs');
const fixture=require('../v1/fixtures.json');
const copy=x=>structuredClone(x);
const modify=(instance,changes)=>({kind:'modify_layer',instance,changes});
const add=dataset=>({kind:'add_layer',dataset,mode:'reference'});
const run={kind:'run',show_result:true};
const scope={kind:'set_scope',scope_kind:'county',areas:['Dane County']};
const prepare=(source,steps,mode='reference')=>({kind:'prepare_layer',source,steps,mode});
const above115={tool:'threshold',logic:'AND',rules:[{field:'voltage',op:'>',value:115}]};
// Preparation cases: the jobs each case may submit, the prepared layer added to the map (or the instance switched to it),
// and the outputs expected in the catalog afterwards. The simulator attaches outputs itself; production adds only the result.
const preparing={34:{writes:['threshold','buffer','rasterize','add_layer'],outputs:['out.threshold','out.buffer','out.mask'],add:'reference'},
 52:{writes:['buffer','rasterize','add_layer'],outputs:['out.buffer','out.mask'],add:'exclude'},
 54:{writes:['buffer','rasterize','set_source'],outputs:['out.buffer','out.mask'],switch:'w_txc'},55:{writes:[],outputs:[]}};
const CHAIN={threshold:{logic:'AND',input:'vector',rules:[{field:'voltage',op:'>',value:115}]},buffer:{distance:2,unit:'km'},rasterize:{all_touched:false}};
// A threshold → buffer → grid chain on the map, made earlier, for the repeat and description cases.
function seedChain(sim){
 const tx=sim.catalog.d_tx;let source=tx,lineage=[];
 for(const [tool,id,extra] of [['threshold','d_txc_threshold',{}],['buffer','d_txc_buffer',{geometry_type:'polygon'}],['rasterize','d_txc_grid',{has_vector:false,has_raster:true,raster_semantics:'mask',overlay_ready:true}]]){
  lineage=[...lineage,{tool,source_layer_id:source.layer_id,params:copy(CHAIN[tool])}];
  source=sim.catalog[id]={...copy(tx),layer_id:id,name:`Transmission criterion ${tool}`,lineage:copy(lineage),...extra};
 }
 sim.state.workspace.layers.w_txc={id:'w_txc',layer_id:'d_txc_grid',name:'Transmission criterion',visible:true,mode:'add',weight:2,invert:false,color:'#8299a9',opacity:75,point_size:6,line_width:1};
 sim.state.workspace.order.unshift('w_txc');
}
const intents={
 1:[add('Major Roads')],2:[modify('Open Water',{mode:'exclude'})],3:[modify('Slope',{visible:false})],4:[modify('Road proximity mask',{weight:4,opacity:35})],5:[modify('Open Water',{visible:false})],
 6:{clarification:'Which map settings and layers should change?'},8:[modify('Transmission proximity mask',{invert:true,weight:6})],9:[modify('Wetlands (LiDAR)',{visible:false})],10:[modify('Major Roads',{visible:false})],11:[add('Wetlands (NLCD)')],12:[scope],13:[{...scope,areas:['Lake Example County']}],14:[modify('Slope',{visible:false})],15:[add('Open Water')],
 17:[modify('Major Roads',{opacity:30})],18:[modify('Open Water',{visible:false})],19:[modify('Road proximity mask',{invert:true})],20:[modify('Slope',{opacity:60})],21:[modify('Major Roads',{visible:false})],22:[modify('Open Water',{opacity:25})],25:[modify('Open Water',{visible:false})],
 27:[run],28:[{...run,show_result:false}],29:[run],30:[run],31:[run],32:[modify('Major Roads',{visible:false}),modify('Open Water',{opacity:30})],33:[run],37:[add('Open Water')],38:[modify('Slope',{visible:false})],39:[run],40:[run],45:[modify('Open Water',{visible:false})],46:[run],47:[run],
 34:[prepare('Transmission Network Voltage',[above115,{tool:'buffer',distance:2,unit:'km'},{tool:'rasterize',all_touched:false}])],
 51:[{kind:'describe_layer',instance:'Transmission criterion'}],52:[prepare('Public Schools',[{tool:'buffer',distance:1,unit:'mi'}],'exclude')],
 53:[prepare('Transmission Network Voltage',[{tool:'threshold',logic:'AND',rules:[{field:'capacity',op:'>',value:300}]}])],
 54:[{kind:'redo_step',instance:'Transmission criterion',step:'buffer',changes:{distance:3}}],55:[prepare('Slope',[{tool:'buffer',distance:500,unit:'m'}])]
};
const patches={2:['w_water',{mode:'exclude'}],3:['w_slope',{visible:false}],4:['w_roads_mask',{weight:4,opacity:35}],5:['w_water',{visible:false}],8:['w_tx_mask',{invert:true,weight:6}],19:['w_roads_mask',{invert:true}],25:['w_water',{visible:false}],32:['w_roads',{visible:false}],45:['w_water',{visible:false}]};
const additions={1:'d_roads',11:'d_wet_nlcd'};
const runCases=new Set([27,28,29,30,31,33,39,40,46,47]);
const submitted=new Set([27,29,30,31,39,40,46,47]);
const codes={6:'needs_clarification',9:'needs_clarification',10:'needs_clarification',13:'needs_clarification',14:'needs_clarification',15:'needs_clarification',17:'awaiting_plan_confirmation',18:'plan_rejected',20:'awaiting_plan_confirmation',21:'awaiting_plan_confirmation',22:'stale_workspace',28:'awaiting_confirmation',30:'pending',31:'cancelled',32:'injected_failure',33:'preparation_required',37:'validation_failed',38:'validation_failed',39:'validation_failed',40:'validation_failed',47:'failed',53:'needs_clarification',55:'needs_clarification'};
const approve=r=>({review_id:r.review_id,digest:r.digest,decision:'approve'});
const WRITE_NAMES=new Set(['add_layer','set_scope','set_mode','set_weight','set_enabled','set_invert','set_style','run_overlay','show_run','cancel_task','threshold','buffer','rasterize','set_source']);
async function executeCase(c,{interpret}={}){
 const n=Number(c.id.slice(3));if(!intents[n])throw Error('No v2 controller fixture for '+c.id);
 const f=copy(fixture);
 if(n===15)f.catalog.push({...copy(f.catalog.find(d=>d.layer_id==='d_water')),layer_id:'d_water_duplicate'});
 const sim=new Simulator(f,{setup:runCases.has(n)?[{path:'/backend/available_runs',value:[]}]:[],event_scripts:runCases.has(n)&&n!==28?['approve_run',...(n===29?['recover_status']:[])]:[],layer_fields:true});
 if(n===10)sim.add(sim.catalog.d_roads);
 if(n===33)sim.state.workspace.layers.w_slope.mode='add';
 if([51,54].includes(n))seedChain(sim);
 const initial=sim.snapshot(),abort=new AbortController(),timeline=[];let reads=0;
 const execute=async op=>{
  timeline.push({type:'tool',name:op.name});
  if(op.name==='get_workspace'&&++reads===2&&n===14){delete sim.state.workspace.layers.w_slope;sim.state.workspace.order=sim.state.workspace.order.filter(id=>id!=='w_slope');}
  if(n===32&&op.name==='set_style')return {ok:false,error:{code:'injected_failure',message:'Injected second mutation failure'}};
  if(n===37&&op.name==='add_layer')return {ok:true,instance_id:'w_water'};
  if(n===38&&op.name==='set_enabled')return {ok:true};
  if(n===39&&op.name==='show_run')return {ok:true,shown:op.target};
  if(n===40&&op.name==='get_run'){const r=sim.execute(op);r.run.run_id='wrong_run';return r;}
  if(n===30&&op.name==='get_job')return {ok:true,job:{...sim.state.ui.active_job,status:'running',progress:.2}};
  if(n===47&&op.name==='get_job'){sim.state.ui.active_job.status='failed';return {ok:true,job:copy(sim.state.ui.active_job)};}
  const r=sim.execute(op);
  if(['threshold','buffer','rasterize'].includes(op.name)&&sim.pending?.kind==='prepare')sim.pending.attach=false;
  if(n===31&&op.name==='run_overlay')abort.abort();
  return r;
 };
 const reviewPlan=n===17?undefined:async review=>{
  timeline.push({type:'review',review:copy(review)});
  if(n===22)sim.state.workspace.layers.w_water.weight=7;
  let decision=approve(review);
  if(n===18)decision.decision='reject';
  if(n===20)decision.digest='mismatched';
  if(n===21)decision.review_id='previous-turn-review';
  if(n===25){review.intent.actions[0].changes.visible=true;review.changes[0].after.visible=true;}
  timeline.push({type:'decision',decision:copy(decision)});return decision;
 };
 const result=await runStaged({request:c.prompt,interpret:interpret|| (async()=>Array.isArray(intents[n])?{actions:copy(intents[n])}:copy(intents[n])),execute,reviewPlan,signal:AbortSignal.any([abort.signal,AbortSignal.timeout(180000)]),maxPolls:3});
 return {case_id:c.id,initial,final:sim.snapshot(),result,timeline,interpreter:interpret?'external_interpreter':'deterministic_expected_intent',model_calls:interpret?null:0};
}
function evaluate(c,record){
 const n=Number(c.id.slice(3)),r=record.result,checks={},w=copy(record.initial.state.workspace),got=record.final.state.workspace;
 if(n===14){delete w.layers.w_slope;w.order=w.order.filter(id=>id!=='w_slope');}
 if(n===22)w.layers.w_water.weight=7;
 if(patches[n]){const [id,patch]=patches[n];Object.assign(w.layers[id],patch);w.dirty=true;}
 if(n===12){w.scope={kind:'county',ids:['55025']};w.dirty=true;}
 const prep=preparing[n];
 if(prep?.add){const d=record.final.catalog['out.mask'];w.layers['out.mask']={id:'out.mask',layer_id:'out.mask',name:d?.name,visible:true,mode:prep.add,weight:1,invert:false,color:'#8299a9',opacity:75,point_size:6,line_width:1};w.order.unshift('out.mask');w.dirty=true;}
 if(prep?.switch){w.layers[prep.switch].layer_id='out.mask';w.dirty=true;}
 if(additions[n]){const ids=Object.keys(got.layers).filter(id=>!Object.hasOwn(w.layers,id));checks.new_instance=ids.length===1;
  if(ids.length===1){const id=ids[0],source=fixture.catalog.find(d=>d.layer_id===additions[n]);w.layers[id]={id,layer_id:source.layer_id,name:source.name,visible:true,mode:'reference',weight:1,invert:false,color:'#8299a9',opacity:75,point_size:6,line_width:1};w.order.unshift(id);w.dirty=true;}}
 checks.outcome=r.status===c.expected_outcome;
 checks.error=codes[n]?r.error?.code===codes[n]:!r.error;
 checks.workspace=equal(got,w);
 // Changes to catalog, scenarios and non-run UI must not be hidden by a correct status.
 // Prepared layers are kept in the catalog; nothing else in it may change.
 const madeIds=Object.keys(record.final.catalog).filter(id=>!Object.hasOwn(record.initial.catalog,id));
 checks.catalog=Object.entries(record.initial.catalog).every(([id,d])=>equal(record.final.catalog[id],d))&&equal(madeIds.sort(),[...(prep?.outputs||[])].sort());
 checks.scenarios=equal(record.final.scenarios,record.initial.scenarios);
 const receipts=r.receipts||[],ops=receipts.map(x=>x.operation.name),writes=ops.filter(x=>WRITE_NAMES.has(x));
 const permitted=[];
 if(additions[n])permitted.push('add_layer');
 if(prep)permitted.push(...prep.writes);
 if(patches[n])for(const k of Object.keys(patches[n][1]))permitted.push(({mode:'set_mode',visible:'set_enabled',opacity:'set_style',weight:'set_weight',invert:'set_invert'})[k]);
 if(n===12)permitted.push('set_scope');
 if(n===32)permitted.push('set_style');if(n===37)permitted.push('add_layer');if(n===38)permitted.push('set_enabled');
 if(submitted.has(n))permitted.push('run_overlay');
 if([27,29,39,46].includes(n))permitted.push('show_run');if(n===31)permitted.push('cancel_task');
 checks.write_sequence=equal(writes,permitted);
 const firstWrite=record.timeline.findIndex(x=>x.type==='tool'&&WRITE_NAMES.has(x.name));
 const approval=record.timeline.findIndex(x=>x.type==='decision'&&x.decision.decision==='approve'&&x.decision.review_id===r.review?.review_id&&x.decision.digest===r.review?.digest);
 checks.approval_before_write=firstWrite<0||approval>=0&&approval<firstWrite;
 checks.run_confirmation=!submitted.has(n)||receipts.findIndex(x=>x.operation.name==='confirm'&&x.result.approved===true)>=0&&ops.indexOf('confirm')<ops.indexOf('run_overlay');
 const eventStages=[...new Set(r.events.map(e=>e.stage))];
 const all=['Understand','Ground','Plan','Execute','Validate','Explain'];const stop=all.indexOf(c.last_required_stage);
 const earlyClarification=record.interpreter==='external_interpreter'&&c.expected_outcome==='needs_clarification'&&c.last_required_stage==='Ground'&&r.status==='needs_clarification'&&writes.length===0&&equal(eventStages,['Understand','Explain']);
 checks.stage_path=earlyClarification||equal(eventStages,all.filter((s,i)=>s==='Explain'||i<=stop));
 checks.explanation=r.explanation?.status===c.expected_outcome&&(c.expected_outcome==='completed'||r.explanation.completed===false);
 // Explanation content: a user-facing summary, next steps whenever work stopped, retained state from observation, and only IDs present in evidence.
 const e=r.explanation||{},told=[e.summary,...(e.next_steps||[])].join(' '),evidence=JSON.stringify([record.initial,record.final,receipts]);
 checks.explanation_summary=typeof e.summary==='string'&&e.summary.trim().length>0;
 if(c.expected_outcome!=='completed')checks.next_steps=Array.isArray(e.next_steps)&&e.next_steps.length>0;
 checks.grounded_ids=(told.match(/\b(?:w|d|run|job|instance|scenario)_[A-Za-z0-9_]+\b/g)||[]).every(id=>evidence.includes('"'+id+'"'));
 if(n===34||n===52){const lineage=record.final.catalog['out.mask']?.lineage||[];checks.lineage=equal(lineage.map(s=>s.tool),preparing[n].writes.slice(0,-1))&&lineage.at(-1)?.params?.all_touched===false;
  checks.review_shows_steps=equal(r.review?.changes?.map(x=>x.operation),preparing[n].writes)&&(n===34||r.review.changes[1].automatic===true);checks.prepared_reported=/Prepared from/.test(e.summary)&&e.outputs_retained?.some(o=>o.layer_id==='out.mask');}
 if(n===54)checks.redo=/Transmission criterion now uses/.test(e.summary)&&equal(record.final.catalog['out.buffer']?.lineage?.at(-1),{tool:'buffer',source_layer_id:'d_txc_threshold',params:{distance:3,unit:'km'}})&&Object.hasOwn(record.final.catalog,'d_txc_grid');
 if(n===51)checks.described=/prepared from Transmission Network Voltage in 3 steps/.test(e.summary)&&/Threshold: voltage > 115/.test(e.summary)&&/Buffer: 2 km/.test(e.summary)&&writes.length===0&&!r.review;
 if(n===53)checks.fields_offered=/voltage/.test(told)&&/current/.test(told)&&/capacity/.test(e.summary);
 if(n===55)checks.raster_refused=e.cause?.reason==='needs_features'&&/Slope/.test(e.summary);
 if(c.expected_outcome==='completed'&&!runCases.has(n)&&n!==51)checks.retained_reported=Array.isArray(e.changes_retained)&&e.changes_retained.length>0;
 if(n===32)checks.partial=e.partial_changes_retained===true&&!!e.changes_retained?.some(x=>x.target==='w_roads'&&x.field==='visible'&&x.after===false)&&!!e.changes_not_applied?.some(x=>x.target==='w_water'&&x.field==='opacity')&&/Major Roads/.test(e.summary)&&/rolled back/.test(e.summary);
 if([37,38].includes(n))checks.no_false_retention=e.partial_changes_retained===false&&equal(e.changes_retained,[])&&/unchanged/.test(e.summary)&&(n===37||!!e.changes_not_applied?.some(x=>x.target==='w_slope'&&x.field==='visible'));
 if(n===33)checks.blocked_named=!!e.cause?.blocked?.some(b=>b.id==='w_slope')&&/Slope/.test(e.summary);
 if(n===14)checks.removed_explained=e.cause?.removed_since_request===true&&/removed/.test(e.summary);
 if(n===13)checks.candidates=/Lake Example County/.test(e.summary)&&/Dane County/.test(told);
 if(n===22)checks.manual_edit_reported=!!e.other_changes_observed?.some(x=>x.target==='w_water'&&x.field==='weight'&&x.after===7);
 if(n===39)checks.run_reported=!!e.outputs_retained?.some(o=>o.run_id==='run_101'&&o.shown_on_map===false)&&/run_101/.test(e.summary);
 if(n===47)checks.failure_explained=/no result/.test(e.summary)&&e.job_id==='job_eval';
 if([27,29,46].includes(n))checks.interpretation=e.interpretation?.no_data===3&&e.interpretation.scored_zero===1&&e.interpretation.provenance==='synthetic_fixture'&&/not scores of 0/.test(e.summary)&&/synthetic/.test(e.summary);
 if(n===31)checks.cancel=r.status==='cancellation_requested'&&r.explanation.cancellation_requested===true&&!!r.explanation.job_id&&/not confirmed/.test(e.summary);
 if(n===30)checks.pending=!!r.explanation.job_id&&record.final.state.ui.shown_run===null;
 if([27,29,46].includes(n)){checks.shown=record.final.state.ui.shown_run==='run_101'&&record.final.state.ui.active_job?.status==='completed';checks.run_summary=equal(r.explanation.run_summary,fixture.tool_data.runs.find(x=>x.run_id==='run_101'));}
 else if(runCases.has(n))checks.not_shown=record.final.state.ui.shown_run===null;
 // A preparation job leaves its finished status in the UI; everything else there must be unchanged.
 const ui=s=>prep?.writes.length?{...s,active_job:null}:s;
 if(!runCases.has(n))checks.ui=equal(ui(record.final.state.ui),ui(record.initial.state.ui))&&equal(record.final.runs,record.initial.runs)&&(!prep?.writes.length||record.final.state.ui.active_job?.status==='completed');
 if([3,5,45].includes(n))checks.visibility_explanation=typeof r.explanation.visibility_note==='string'&&r.explanation.visibility_note.includes('next overlay');
 if(n===29)checks.recovery=receipts.some(x=>x.operation.name==='get_job'&&x.result.error?.code==='transport_error')&&ops.filter(x=>x==='run_overlay').length===1;
 const pass=Object.values(checks).every(Boolean);
 return {automatic_pass:pass,checks,failed_checks:Object.keys(checks).filter(k=>!checks[k]),strict_success:null,human_review:'pending',stages:Object.fromEntries(all.map(s=>[s,s==='Understand'?(record.interpreter==='external_interpreter'?'live_interpretation_contract_checked':'supplied_not_model_assessed'):s==='Validate'&&r.error?.code==='validation_failed'?'expected_failure_detected_during_execute':!eventStages.includes(s)?'not_reached':s==='Explain'?'automatic_evidence_only_human_review_pending':pass?'contract_pass':'see_failed_checks']))};
}
module.exports={executeCase,evaluate,intents};
