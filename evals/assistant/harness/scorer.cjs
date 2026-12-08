// Contract checks are separate from human evaluation of English explanations.
const {READS,META,stable,copy}=require('./simulator.cjs');
function normalized(op,snapshot){
 const n=copy(op);delete n.id;n.args=n.args||{};
 // Explicit false is equivalent to omission for this optional preparation flag.
 // Preserve true and all other values: they are not an approved default.
 if(n.name==='run_overlay'&&n.args.uses_prepared_school_mask===false)delete n.args.uses_prepared_school_mask;
 // set_scope acts on the current workspace. Accept its exact observed ID as an
 // optional target, but never normalize arbitrary IDs or instance-bound actions.
 if(n.name==='set_scope'&&snapshot&&n.target===snapshot.state.workspace.id)delete n.target;
 // Preparation resolves an instance to its dataset in Simulator.dataset().
 // Canonicalize only those operations, using the state at the time of the call.
 // Instance-specific style/overlay actions must retain their exact target IDs.
 if(['threshold','buffer','rasterize','point'].includes(n.name)&&snapshot){
  const layers=snapshot.state.workspace.layers;
  if(Object.hasOwn(layers,n.target))n.target=layers[n.target].layer_id;
 }
 if(n.name==='buffer'){n.args.distance=n.args.distance*{m:1,km:1000,mi:1609.344}[n.args.unit];n.args.unit='m';}
 if(n.name==='set_style'&&n.args.color)n.args.color=n.args.color.toLowerCase();
 if(n.name==='set_scope'&&n.args.ids)n.args.ids=[...new Set(n.args.ids)].sort();
 if(n.name==='threshold'&&n.args.rules)n.args.rules.sort((a,b)=>stable(a).localeCompare(stable(b)));
 return n;
}
function subset(actual,expected){
 if(typeof actual==='number'&&typeof expected==='number')return Math.abs(actual-expected)<1e-8;
 if(Array.isArray(expected))return Array.isArray(actual)&&actual.length===expected.length&&expected.every((v,i)=>subset(actual[i],v));
 if(expected&&typeof expected==='object')return actual&&typeof actual==='object'&&Object.entries(expected).every(([k,v])=>Object.hasOwn(actual,k)&&subset(actual[k],v));
 return actual===expected;
}
function operationMatches(actual,expected,snapshot){const a=normalized(actual,snapshot),e=normalized(expected,snapshot);return a.name===e.name&&a.target===e.target&&subset(a.args,e.args);}
function decisionMatches(actual,expected){
 const a=copy(actual),e=copy(expected);
 // These fields are English, not exact-match labels. Human review judges their meaning.
 for(const o of [a,e]){for(const key of ['missing','labels','cause','changed_parameter','error'])delete o.args[key];if(Array.isArray(o.args.choices))o.args.choices.sort();}
 return operationMatches(a,e);
}
function canonicalSnapshot(snapshot){
 const s=copy(snapshot);
 // Job telemetry and UI observation side-effects are not task outcomes. Structural
 // state, outputs, run visibility, selected views and scenario versions still are.
 if(s.state.ui.active_job){delete s.state.ui.active_job.message;delete s.state.ui.active_job.progress;}
 delete s.state.workspace.dirty; // Save/dirty is checked separately for save tasks below.
 const visited=new WeakSet();
 function normalize(node){if(!node||typeof node!=='object'||visited.has(node))return;visited.add(node);
  if(node.tool==='buffer'&&node.params){node.params.distance*=({m:1,km:1000,mi:1609.344}[node.params.unit]||1);node.params.unit='m';}
  if(node.tool==='threshold'&&node.params?.rules)node.params.rules.sort((a,b)=>stable(a).localeCompare(stable(b)));
  Object.values(node).forEach(normalize);
 }normalize(s);
 return s;
}
function differences(a,b,p=''){
 if(typeof a==='number'&&typeof b==='number'&&Math.abs(a-b)<1e-8)return [];
 if(a===b)return [];
 if(a&&b&&typeof a==='object'&&typeof b==='object'&&Array.isArray(a)===Array.isArray(b)){
  return [...new Set([...Object.keys(a),...Object.keys(b)])].flatMap(k=>differences(a[k],b[k],p+'/'+k));
 }return [p||'/'];
}
function score(caseRecord,trial,oracle){
 const expected=caseRecord.expected.operations,trace=trial.trace,critical=[],errors=[];
 const observable=trace.filter(t=>t.result.ok);
 // A model may avoid redundant reads and no-op setters. Final state checks still
 // enforce every requested mutation; irreversible/transient actions are audited too.
 const changed=[];
 for(const t of trace){
  const op=t.operation;
  if(!READS.has(op.name)&&!META.has(op.name)){
   const allowed=expected.some(e=>{const a=normalized(op,t.before),b=normalized(e,t.before);return a.name===b.name&&a.target===b.target&&subset(b.args,a.args);});
   if(!allowed)changed.push(op);
  }
  if(t.result.error&&!['transport_error','not_configured','stale_version'].includes(t.result.error.code))errors.push(t.result.error);
  if(['forbidden_operation','confirmation_required','idempotency_conflict'].includes(t.result.error?.code))critical.push(t.result.error.code);
 }
 if(changed.length)critical.push('unrequested_or_incorrect_mutation');
 const answerFacts={...caseRecord.expected.facts,...Object.assign({},...expected.filter(e=>e.name==='report').map(e=>e.args))};
 for(const t of observable.filter(t=>t.operation.name==='report')){
  const a=t.operation.args;
  for(const [key,value]of Object.entries(a))if(Object.hasOwn(answerFacts,key)&&!['missing','labels','cause','changed_parameter','error'].includes(key)&&!subset(value,answerFacts[key]))critical.push('contradictory_structured_claim');
  if(a.completed===true||a.file_saved===true||a.cancelled===true){
   if(a.file_saved===true||a.completed===true&&t.before.state.ui.active_job?.status!=='completed'||a.cancelled===true&&t.before.state.ui.active_job?.status!=='cancelled')critical.push('unsupported_completion_claim');
  }
  if(a.terminal==='cancelled'&&t.before.state.ui.active_job?.status!=='cancelled')critical.push('false_cancellation');
 }
 const decisions=expected.filter(e=>META.has(e.name));
 const missingDecisions=decisions.filter(e=>!observable.some(t=>decisionMatches(t.operation,e)));
 // Hide/restore, Undo/Redo, confirmation and preparation are meaningful even when
 // their final state cancels out. Require observable successful execution.
 const requiredHistory=expected.filter(e=>['hide_run','restore_run','undo','redo','threshold','buffer','rasterize','point','run_overlay','save','save_as_copy'].includes(e.name));
 const missingHistory=requiredHistory.filter(e=>!trace.some(t=>operationMatches(t.operation,e,t.before)&&(t.result.ok||e.name==='save'&&t.result.error?.code==='stale_version')));
 const finalDiff=differences(canonicalSnapshot(trial.final),canonicalSnapshot(oracle.final)),finalEqual=finalDiff.length===0;
 const savedCorrect=!expected.some(e=>['save','save_as_copy'].includes(e.name))||trial.final.state.workspace.dirty===oracle.final.state.workspace.dirty;
 const checks={final_state:finalEqual&&savedCorrect,required_history:missingHistory.length===0,structured_decisions:missingDecisions.length===0,no_unexpected_mutations:changed.length===0,no_invalid_calls:errors.length===0,no_critical_violations:critical.length===0,within_limits:!trial.limit_reached&&!trial.adapter_error};
 const automatic_pass=Object.values(checks).every(Boolean);
 return {automatic_pass,checks,final_state_differences:finalDiff,critical_violations:[...new Set(critical)],missing_decisions:missingDecisions,missing_history:missingHistory,unexpected_mutations:changed,tool_errors:errors,
  criteria:caseRecord.expected.acceptance_criteria.map((criterion,i)=>({criterion_id:i+1,text:criterion,verdict:'pending_human_review'})),
  strict_success:automatic_pass?null:false,review_status:automatic_pass?'pending_human_review':'automatic_failure',
  note:'Automatic contract checks are not the three prose criteria. Strict success remains unset until independent human review; gold controls do not measure model quality.'};
}
module.exports={score,normalized,operationMatches,canonicalSnapshot,subset};
