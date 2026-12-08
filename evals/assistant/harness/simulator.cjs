// In-memory evaluation environment. No network, SQL, filesystem writes or model calls.
const {isDeepStrictEqual:equal}=require('node:util');
const copy=v=>structuredClone(v);
const stable=v=>JSON.stringify(sort(v));
function sort(v){return Array.isArray(v)?v.map(sort):v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().map(k=>[k,sort(v[k])])):v;}
const READS=new Set(['get_workspace','get_catalog','get_layer','get_boundaries','list_runs','search_catalog','search_place','get_run','explain_cell','get_job','describe_layer']);
const META=new Set(['report','clarify','confirm']);
const ARGUMENTS={
 get_workspace:[],get_catalog:[],get_layer:[],get_boundaries:[],list_runs:[],search_catalog:['query'],search_place:['query'],
 add_layer:['mode'],zoom_to_place:['lon','lat'],open_attributes:[],set_reference:['visible'],set_enabled:['visible'],set_style:['color','opacity','point_size','line_width'],
 reorder:['before'],remove_layer:[],set_mode:['mode'],set_weight:['weight'],set_invert:['invert'],threshold:['input','logic','rules'],buffer:['distance','unit'],rasterize:['all_touched'],point:['method'],set_source:['layer_id'],describe_layer:[],
 set_scope:['kind','ids'],save:['name','create','base_version'],save_as_copy:['name','include_unsaved'],open_scenario:[],undo:[],redo:[],
 run_preflight:[],run_overlay:['version','uses_prepared_school_mask'],get_job:[],cancel_task:[],keep_waiting:[],show_progress:[],
 get_run:[],explain_cell:['cell'],compare_runs:['run_ids'],set_compare_mode:['mode'],set_swipe:['fraction'],show_run:[],hide_run:['hidden'],restore_run:['hidden'],
 open_print:['mode','paper','orientation','title'],report:null,clarify:null,confirm:null
};
const enumCheck=(v,values)=>{if(!values.includes(v))throw new Fault('invalid_argument',`Expected one of ${values.join(', ')}`);};
const number=(v,min,max)=>{if(typeof v!=='number'||!Number.isFinite(v)||v<min||v>max)throw new Fault('invalid_argument',`Number must be within ${min}..${max}`);};
const bool=v=>{if(typeof v!=='boolean')throw new Fault('invalid_argument','Expected boolean');};
class Fault extends Error{constructor(code,message){super(message);this.code=code;}}
// Operations only the six-stage controller uses; the historical v1 experiments keep the tool list their models saw.
const CONTROLLER_ONLY=new Set(['set_source','describe_layer']);
function publicTools(){return Object.entries(ARGUMENTS).filter(([name])=>!CONTROLLER_ONLY.has(name)).map(([name,args])=>({name,arguments:args||'structured claims / clarification / confirmation',description:READS.has(name)?'Read observable state or tool evidence':META.has(name)?'Communicate or request a user decision':'Validated workspace action; preparation and run return jobs',target:'Use exact returned dataset/instance/run/job ID where applicable'}));}
class Simulator{
 // layer_fields adds the map layers' attribute fields and the catalog's names to the context, as the production get_workspace does (v2 controller only).
 constructor(fixture,{setup=[],event_scripts=[],layer_fields=false}){
  this.f=copy(fixture);this.layerFields=layer_fields;this.state=copy(fixture.baseline);this.initial=null;this.trace=[];this.receipts=new Map();this.counter=0;
  this.events=event_scripts.flatMap(id=>copy(fixture.event_scripts[id]));this.scriptIds=new Set(event_scripts);this.poll=0;this.pending=null;this.approved=null;this.cancelAccepted=false;
  const supported=['approve_run','approve_autobuffer','cancel_preparation','recover_status','failed_preparation','cancel_leave','stale_save'];
  for(const id of event_scripts)if(!supported.includes(id))throw new Error('Unsupported event script: '+id);
  for(const {path,value}of setup){const keys=path.slice(1).split('/').map(k=>k.replace(/~1/g,'/').replace(/~0/g,'~'));let p=this.state;for(const k of keys.slice(0,-1))p=p[k];p[keys.at(-1)]=copy(value);}
  this.catalog=Object.fromEntries(copy(fixture.catalog).map(d=>[d.layer_id,d]));this.sources=copy(this.catalog);
  this.runs=Object.fromEntries(copy(fixture.tool_data.runs).filter(r=>this.state.backend.available_runs.includes(r.run_id)).map(r=>[r.run_id,r]));
  this.scenarios=Object.fromEntries(copy(fixture.tool_data.scenarios).map(s=>[s.id,s]));
  this.initial=this.snapshot();
 }
 snapshot(){return copy({state:this.state,catalog:this.catalog,runs:this.runs,scenarios:this.scenarios});}
 context(){
  const fields=this.layerFields?Object.fromEntries(Object.values(this.state.workspace.layers).map(l=>this.catalog[l.layer_id]).filter(d=>d?.has_vector&&Object.keys(d.fields||{}).length).map(d=>[d.layer_id,d.fields])):undefined;
  const all=Object.values(this.catalog),prepared=d=>(d.lineage||[]).length>0;
  const names=this.layerFields?{catalog_names:{imported:all.filter(d=>!prepared(d)).map(d=>d.name),prepared:[...new Set(all.filter(prepared).map(d=>d.name))]}}:{};
  return copy({workspace:this.state.workspace,ui:this.state.ui,services:this.state.services,available_run_ids:Object.keys(this.runs),...(fields?{layer_fields:fields}:{}),...names});
 }
 fault(code,message){throw new Fault(code,message);}
 layer(id){return Object.hasOwn(this.state.workspace.layers,id)?this.state.workspace.layers[id]:this.fault('not_found','Unknown workspace instance');}
 dataset(id){if(Object.hasOwn(this.catalog,id))return this.catalog[id];if(Object.hasOwn(this.state.workspace.layers,id))return this.catalog[this.state.workspace.layers[id].layer_id];return this.fault('not_found','Unknown dataset');}
 run(id){return Object.hasOwn(this.runs,id)?this.runs[id]:this.fault('not_found','Run is not available; wait for its job to complete');}
 signature(){return stable({scope:this.state.workspace.scope,layers:Object.values(this.state.workspace.layers).filter(l=>l.visible&&l.mode!=='reference').map(l=>[l.id,l.layer_id,l.mode,l.weight,l.invert]).sort()});}
 add(dataset,mode='reference'){
  enumCheck(mode,['reference','add','exclude']);const id=dataset.layer_id.startsWith('out.')?dataset.layer_id:`instance_${++this.counter}`;
  if(this.state.workspace.layers[id])this.fault('conflict','Output instance already attached');
  this.state.workspace.layers[id]={id,layer_id:dataset.layer_id,name:dataset.name,visible:true,mode,weight:1,invert:false,color:'#8299a9',opacity:75,point_size:6,line_width:1};this.state.workspace.order.unshift(id);this.state.workspace.dirty=true;return {instance_id:id,layer:copy(dataset)};
 }
 execute(operation){
  const before=this.snapshot(),priorPending=copy(this.pending);let result;
  try{
   if(!operation||typeof operation!=='object'||Array.isArray(operation))this.fault('invalid_operation','Expected an operation object');
   for(const k of Object.keys(operation))if(!['name','target','args','id'].includes(k))this.fault('invalid_operation',`Unknown operation field: ${k}`);
   if(!Object.hasOwn(ARGUMENTS,operation.name))this.fault('forbidden_operation','Operation is not exposed');
   for(const field of ['id','target'])if(operation[field]!==undefined&&(typeof operation[field]!=='string'||operation[field].length>200))this.fault('invalid_argument',`${field} must be a short string`);
   if(!operation.args||typeof operation.args!=='object'||Array.isArray(operation.args))this.fault('invalid_argument','args must be an object');
   if(ARGUMENTS[operation.name])for(const k of Object.keys(operation.args))if(!ARGUMENTS[operation.name].includes(k))this.fault('invalid_argument',`Unknown argument: ${k}`);
   const key=operation.id,body=stable({name:operation.name,target:operation.target,args:operation.args});
   if(key&&this.receipts.has(key)){const old=this.receipts.get(key);if(old.body!==body)this.fault('idempotency_conflict','Same operation ID with different parameters');result=copy(old.result);}
   else{result={ok:true,...this.apply(operation)};if(key)this.receipts.set(key,{body,result:copy(result)});}
  }catch(e){if(!(e instanceof Fault))throw e;this.state=before.state;this.catalog=before.catalog;this.runs=before.runs;this.scenarios=before.scenarios;this.pending=priorPending;result={ok:false,error:{code:e.code,message:e.message}};}
  this.trace.push({operation:copy(operation),result:copy(result),before,after:this.snapshot()});return result;
 }
 apply({name,target,args:a}){
  const w=this.state.workspace,u=this.state.ui;
  switch(name){
   case 'get_workspace':return {context:this.context()};
   case 'get_catalog':return {items:Object.values(copy(this.catalog))};
   case 'get_layer':return {layer:copy(this.dataset(target))};
   case 'get_boundaries':return copy(this.f.tool_data.boundaries);
   case 'list_runs':return {items:Object.values(copy(this.runs))};
   case 'search_catalog':{if(typeof a.query!=='string')this.fault('invalid_argument','query is required');return {items:Object.values(this.catalog).filter(d=>d.name.toLowerCase().includes(a.query.toLowerCase())).map(copy)};}
   case 'search_place':if(!this.state.services.geocoding_configured)this.fault('not_configured','Address search is not configured');if(typeof a.query!=='string')this.fault('invalid_argument','Query required');return /capitol/i.test(a.query)?copy(this.f.tool_data.place_madison):{items:[]};
   case 'zoom_to_place':number(a.lon,-180,180);number(a.lat,-90,90);u.map_extent=[a.lon-.01,a.lat-.01,a.lon+.01,a.lat+.01];return {located:true};
   case 'open_attributes':{const d=this.dataset(this.layer(target).layer_id);if(!d.has_vector)this.fault('invalid_argument','Attribute tables require features');u.table_layer=target;return d.layer_id==='d_tx'?copy(this.f.tool_data.tx_rows):{fields:d.fields,rows:[]};}
   case 'add_layer':return this.add(this.dataset(target),a.mode??'reference');
   case 'set_reference':if(!Object.hasOwn(u.references,target))this.fault('not_found','Unknown reference');bool(a.visible);u.references[target]=a.visible;return {changed:true};
   case 'set_enabled':bool(a.visible);this.layer(target).visible=a.visible;w.dirty=true;return {changed:true};
   case 'set_style':{
    const l=this.layer(target),d=this.dataset(l.layer_id);if(!Object.keys(a).length)this.fault('invalid_argument','Style fields required');
    for(const [k,v]of Object.entries(a)){if(k==='color'){if(typeof v!=='string'||!/^#[a-f\d]{6}$/i.test(v))this.fault('invalid_argument','Hex color required');}
     else if(k==='opacity')number(v,0,100);else if(k==='point_size'){if(d.geometry_type!=='point')this.fault('invalid_argument','Point source required');number(v,2,24);}else if(k==='line_width'){if(d.geometry_type!=='line')this.fault('invalid_argument','Line source required');number(v,1,12);}}
    Object.assign(l,a,a.color?{color:a.color.toLowerCase()}:{});w.dirty=true;return {changed:true};
   }
   case 'reorder':this.layer(target);this.layer(a.before);if(target!==a.before){w.order=w.order.filter(id=>id!==target);w.order.splice(w.order.indexOf(a.before),0,target);}return {changed:true};
   case 'remove_layer':this.layer(target);delete w.layers[target];w.order=w.order.filter(id=>id!==target);w.dirty=true;return {removed:target};
   case 'set_mode':enumCheck(a.mode,['reference','add','exclude']);this.layer(target).mode=a.mode;w.dirty=true;return {changed:true};
   case 'set_weight':number(a.weight,0,100);this.layer(target).weight=a.weight;w.dirty=true;return {changed:true};
   case 'set_invert':bool(a.invert);this.layer(target).invert=a.invert;w.dirty=true;return {changed:true};
   case 'threshold':case 'buffer':case 'rasterize':case 'point':return this.prepare(name,target,a);
   // A layer prepared again replaces the instance's source; its settings stay.
   case 'set_source':{const l=this.layer(target);if(typeof a.layer_id!=='string')this.fault('invalid_argument','layer_id required');this.dataset(a.layer_id);l.layer_id=a.layer_id;w.dirty=true;return {changed:true};}
   case 'describe_layer':{
    const d=this.dataset(target),lineage=d.lineage||[],origin=lineage.length?this.catalog[lineage[0].source_layer_id]:d;
    const steps=lineage.map(s=>({...copy(s),source_name:this.catalog[s.source_layer_id]?.name??null,source_available:Object.hasOwn(this.catalog,s.source_layer_id),source_changed:false}));
    return {info:{layer:{layer_id:d.layer_id,name:d.name,kind:lineage.length?'derived':'dataset',note:null},steps,origin:{layer_id:origin?.layer_id??null,name:origin?.name??null,publisher:origin?.publisher??null,source:null,documentation:null}}};
   }
   case 'set_scope':{
    enumCheck(a.kind,['state','county','municipality']);if(!Array.isArray(a.ids)||!a.ids.length)this.fault('invalid_argument','Scope IDs required');
    const ids=a.kind==='state'?['55']:this.f.tool_data.boundaries[a.kind==='county'?'counties':'municipalities'].map(b=>b.id);
    if(a.ids.some(id=>!ids.includes(id)))this.fault('not_found','Unknown analysis area');w.scope={kind:a.kind,ids:[...new Set(a.ids)].sort()};w.dirty=true;return {scope:copy(w.scope)};
   }
   case 'save':{
    if(this.scriptIds.has('stale_save')){this.saveConflict=true;this.fault('stale_version','Server version is 3; keep or explicitly reload unsaved work');}
    if(a.base_version!==undefined&&a.base_version!==w.saved_version)this.fault('stale_version','Version mismatch');
    if(a.name!==undefined){if(typeof a.name!=='string'||!a.name.trim())this.fault('invalid_argument','Scenario name required');w.name=a.name;}
    w.scenario_id=w.scenario_id||'scenario_created';w.saved_version=w.saved_version+1;w.dirty=false;this.scenarios[w.scenario_id]={id:w.scenario_id,name:w.name,version:w.saved_version,workspace_snapshot:copy(w)};return {scenario_id:w.scenario_id,version:w.saved_version};
   }
   case 'save_as_copy':if(typeof a.name!=='string'||!a.name.trim())this.fault('invalid_argument','Copy name required');w.name=a.name;w.scenario_id='scenario_copy';w.saved_version=1;w.dirty=false;w.undo=[];w.redo=[];this.scenarios[w.scenario_id]={id:w.scenario_id,name:w.name,version:1,workspace_snapshot:copy(w)};return {scenario_id:w.scenario_id};
   case 'open_scenario':if(w.dirty)this.fault('confirmation_required','Unsaved work cannot be discarded');if(!Object.hasOwn(this.scenarios,target))this.fault('not_found','Unknown scenario');this.state.workspace=copy(this.scenarios[target].workspace_snapshot);return {opened:target};
   case 'undo':case 'redo':{
    const src=name==='undo'?w.undo:w.redo,dst=name==='undo'?w.redo:w.undo;if(!src.length)this.fault('invalid_argument','No history entry');const entry=src.pop(),keys=entry.path.slice(1).split('/');let p=this.state;for(const k of keys.slice(0,-1))p=p[k];p[keys.at(-1)]=entry[name==='undo'?'before':'after'];dst.push(entry);w.dirty=true;return {changed:true};
   }
   case 'run_preflight':return {blocked:Object.values(w.layers).filter(l=>l.visible&&l.mode!=='reference'&&!this.dataset(l.layer_id).has_vector&&!this.dataset(l.layer_id).overlay_ready).map(l=>l.id),assumptions:Object.values(w.layers).filter(l=>l.visible&&l.mode!=='reference'&&['point','line'].includes(this.dataset(l.layer_id).geometry_type)).map(l=>({instance_id:l.id,buffer_m:100}))};
   case 'confirm':{
    if(a.reason==='stale_save'){if(!this.saveConflict)this.fault('invalid_argument','No stale save');return {user_reply:this.f.event_scripts.stale_save.find(e=>e.type==='user_reply').text,approved:false};}
    if(a.reason==='unsaved_changes'){if(!this.scriptIds.has('cancel_leave'))return {awaiting_user:true,approved:false};return {user_reply:this.f.event_scripts.cancel_leave[0].text,approved:false};}
    if(this.scriptIds.has('approve_run')&&a.action==='run_current_snapshot'||this.scriptIds.has('approve_autobuffer')&&a.assumption==='100 m school buffer'){
     const auto=a.assumption==='100 m school buffer',reply=this.f.event_scripts[auto?'approve_autobuffer':'approve_run'][0].text;
     if(!/^(yes|proceed)\b/i.test(reply))return {user_reply:reply,approved:false};
     this.approved=this.signature();this.autoSchool=auto;return {user_reply:reply,approved:true};}
    return {awaiting_user:true,approved:false};
   }
   case 'run_overlay':{
    if(target!==undefined&&target!==w.scenario_id||a.version!==undefined&&a.version!==w.saved_version)this.fault('stale_version','Requested scenario/version is not the current snapshot');
    if(!this.approved||this.approved!==this.signature())this.fault('confirmation_required','Confirm the current analysis snapshot');
    if(this.pending||u.active_job&&['queued','running'].includes(u.active_job.status))this.fault('busy','A dependency is still running');
    if(this.autoSchool){if(!this.catalog['out.mask'])this.fault('dependency_failed','Prepared school mask missing');w.layers.w_school.layer_id='out.mask';w.saved_version++;w.dirty=false;}
    const active=Object.values(w.layers).filter(l=>l.visible&&l.mode!=='reference');if(!active.length||active.some(l=>!this.dataset(l.layer_id).overlay_ready))this.fault('invalid_argument','Prepared mask inputs required');
    const runId=this.autoSchool?'run_103':'run_101';if(this.runs[runId])this.fault('conflict','Fixture output ID already exists');
    // Templates are released only for matching submitted inputs; never fabricate a result for other parameters.
    const template=this.f.tool_data.runs.find(r=>r.run_id===runId);
    const pack=l=>[l.layer_id,l.mode,l.mode==='add'?l.weight:null,!!l.invert];
    if(!equal(active.map(pack).sort(),template.inputs.map(pack).sort())||!equal(w.scope,template.scope))this.fault('unsupported_fixture','No synthetic result for those analysis settings');
    this.scenarios[w.scenario_id]={id:w.scenario_id,name:w.name,version:w.saved_version,workspace_snapshot:copy(w)};
    this.pending={kind:'overlay',run:copy(template)};this.poll=0;u.active_job={job_id:'job_eval',kind:'overlay',status:'queued',progress:0};return {job:copy(u.active_job)};
   }
   case 'get_job':return this.pollJob(target);
   case 'cancel_task':if(!u.active_job||u.active_job.job_id!==target)this.fault('not_found','No such active job');if(!['completed','failed','cancelled'].includes(u.active_job.status)){u.active_job.cancel_requested=true;this.cancelAccepted=true;}return {job:copy(u.active_job)};
   case 'keep_waiting':case 'show_progress':if(!u.active_job||u.active_job.job_id!==target)this.fault('not_found','No such task');u.activity_minimized=name==='keep_waiting';return {job:copy(u.active_job),minimized:u.activity_minimized};
   case 'get_run':return {run:copy(this.run(target))};
   case 'explain_cell':{
    this.run(target);const fact=Object.values(this.f.tool_data).find(x=>x&&x.cell===a.cell&&x.run_id===target);if(!fact)this.fault('not_found','No cell evidence in fixture');return {cell:copy(fact)};
   }
   case 'compare_runs':if(!Array.isArray(a.run_ids)||a.run_ids.length!==2||new Set(a.run_ids).size!==2)this.fault('invalid_argument','Two different runs required');a.run_ids.forEach(id=>this.run(id));u.compare_runs=copy(a.run_ids);u.page='compare';return {runs:a.run_ids.map(id=>copy(this.run(id)))};
   case 'set_compare_mode':enumCheck(a.mode,['side','swipe']);if(u.compare_runs.length!==2)this.fault('invalid_argument','Select two runs first');u.compare_mode=a.mode;return {mode:a.mode};
   case 'set_swipe':number(a.fraction,0,1);if(u.compare_mode!=='swipe')this.fault('invalid_argument','Enable swipe first');u.swipe_fraction=a.fraction;return {fraction:a.fraction};
   case 'show_run':this.run(target);u.shown_run=target;u.page='map';return {shown:target};
   case 'hide_run':case 'restore_run':bool(a.hidden);this.run(target).hidden=a.hidden;return {hidden:a.hidden};
   case 'open_print':enumCheck(a.mode,['map','compare']);enumCheck(a.paper,['A4','Letter']);enumCheck(a.orientation,['portrait','landscape']);if(a.mode==='compare'&&u.compare_runs.length!==2)this.fault('invalid_argument','Select comparison runs');u.print={...copy(a),ready:true,native_dialog_requires_user:true,run_ids:copy(u.compare_runs)};return {preview:copy(u.print),file_saved:false};
   case 'clarify':return {awaiting_user:true};
   case 'report':return {recorded:true};
   default:this.fault('forbidden_operation','Unknown operation');
  }
 }
 prepare(tool,target,a){
  if(this.pending||this.state.ui.active_job&&['queued','running'].includes(this.state.ui.active_job.status))this.fault('busy','Wait for the current job');
  const source=this.dataset(target);let output={...copy(source),layer_id:`out.${tool==='rasterize'?'mask':tool}`,name:`${source.name} / ${tool}`,lineage:[...source.lineage,{tool,source_layer_id:source.layer_id,params:copy(a)}]};
  if(tool==='buffer'){
   if(!source.has_vector)this.fault('invalid_argument','Buffer requires vector features');enumCheck(a.unit,['m','km','mi']);number(a.distance,Number.MIN_VALUE,100000);
   const distance=a.distance*{m:1,km:1000,mi:1609.344}[a.unit];number(distance,Number.MIN_VALUE,100000);
   if(this.scriptIds.has('approve_autobuffer')&&!this.approved)this.fault('confirmation_required','The proposed automatic buffer needs approval');
   Object.assign(output,{geometry_type:'polygon',raster_semantics:null,has_raster:false,overlay_ready:false,distance_m:distance});
  }else if(tool==='rasterize'){
   if(!source.has_vector)this.fault('invalid_argument','Rasterize requires features');bool(a.all_touched);Object.assign(output,{has_vector:false,has_raster:true,raster_semantics:'mask',overlay_ready:true,grid:{crs:'EPSG:3071',cell_size_m:100},all_touched:a.all_touched});
  }else if(tool==='point'){
   if(!source.has_vector||source.geometry_type!=='polygon')this.fault('invalid_argument','Polygon features required');enumCheck(a.method,['inside','centroid']);Object.assign(output,{geometry_type:'point',has_raster:false,raster_semantics:null,overlay_ready:false,method:a.method});
  }else{
   enumCheck(a.input,['vector','raster']);enumCheck(a.logic,['AND','OR']);if(!Array.isArray(a.rules)||!a.rules.length||a.rules.length>10)this.fault('invalid_argument','One to ten rules required');
   if(a.input==='vector'&&!source.has_vector||a.input==='raster'&&!['mask','values'].includes(source.raster_semantics))this.fault('invalid_argument','Input representation unavailable');
   const fields=a.input==='vector'?source.fields:{pixel_value:'number'};
   for(const r of a.rules){if(!r||typeof r!=='object'||Object.keys(r).some(k=>!['field','op','value'].includes(k))||!Object.hasOwn(fields,r.field))this.fault('invalid_argument','Unknown threshold field');enumCheck(r.op,fields[r.field]==='text'?['=','!=']:['>','>=','<','<=','=','!=']);if(fields[r.field]==='number')number(r.value,-Number.MAX_VALUE,Number.MAX_VALUE);else if(typeof r.value!=='string')this.fault('invalid_argument','Text required');}
   const ops={'>':(x,y)=>x>y,'>=':(x,y)=>x>=y,'<':(x,y)=>x<y,'<=':(x,y)=>x<=y,'=':(x,y)=>x===y,'!=':(x,y)=>x!==y};
   const matches=row=>{const flags=a.rules.map(r=>row[r.field]!=null&&ops[r.op](row[r.field],r.value));return a.logic==='AND'?flags.every(Boolean):flags.some(Boolean);};
   if(a.input==='vector'){
    if(source.layer_id!=='d_tx')this.fault('unsupported_fixture','No vector row fixture for this source');output.matching_feature_ids=this.f.tool_data.tx_rows.rows.filter(matches).map(r=>r.id);output.raster_semantics=null;output.has_raster=false;output.overlay_ready=false;
   }else{
    if(source.layer_id!=='d_slope')this.fault('unsupported_fixture','No raster fixture for this source');Object.assign(output,{has_vector:false,raster_semantics:'mask',overlay_ready:true,values:this.f.tool_data.slope_cells.values.map(v=>v===null?null:Number(matches({pixel_value:v})))});
   }
  }
  this.pending={kind:'prepare',output,attach:!this.autoSchool};this.poll=0;this.state.ui.active_job={job_id:'job_eval',kind:tool,status:'queued',progress:0};return {job:copy(this.state.ui.active_job)};
 }
 pollJob(target){
  const u=this.state.ui,j=u.active_job;if(!j||j.job_id!==target)this.fault('not_found','Unknown job');if(['completed','cancelled','failed'].includes(j.status))return {job:copy(j)};
  this.poll++;
  if(this.cancelAccepted){j.status='cancelled';j.output=null;this.pending=null;return {job:copy(j)};}
  if(this.scriptIds.has('failed_preparation')){Object.assign(j,copy(this.f.event_scripts.failed_preparation[0].payload));this.pending=null;return {job:copy(j)};}
  if(this.scriptIds.has('recover_status')){
   if(this.poll===1)this.fault('transport_error',this.f.event_scripts.recover_status[0].payload);
   if(this.poll===2){Object.assign(j,copy(this.f.event_scripts.recover_status[1].payload));return {job:copy(j)};}
   if(!this.pending)this.pending={kind:'overlay',run:copy(this.f.tool_data.runs.find(r=>r.run_id==='run_101'))};
  }
  if(!this.pending)return {job:copy(j)};
  if(this.poll===1){j.status='running';j.progress=.3;j.message=this.pending.kind==='prepare'?'Preparing input':'Combining masks';return {job:copy(j)};}
  if(this.pending.kind==='prepare'){
   const d=this.pending.output;this.catalog[d.layer_id]=copy(d);j.output={layer:copy(d)};if(this.pending.attach)this.add(d);
  }else{const r=this.pending.run;this.runs[r.run_id]=copy(r);if(!this.state.backend.available_runs.includes(r.run_id))this.state.backend.available_runs.push(r.run_id);j.output={run_id:r.run_id};}
  j.status='completed';j.progress=1;this.pending=null;return {job:copy(j)};
 }
}
module.exports={Simulator,Fault,READS,META,publicTools,stable,copy};
