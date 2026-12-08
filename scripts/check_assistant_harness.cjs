const {test}=require('node:test'),assert=require('node:assert/strict');
const fixtures=require('../evals/assistant/v1/fixtures.json'),suite=require('../evals/assistant/v1/cases.json');
const {Simulator,stable,publicTools}=require('../evals/assistant/harness/simulator.cjs');
const {control}=require('../evals/assistant/harness/controls.cjs');
const {evaluate,runTrial}=require('../evals/assistant/harness/runner.cjs');
const {score}=require('../evals/assistant/harness/scorer.cjs');
const {shuffle}=require('./run_assistant_evals.cjs');
const C=n=>suite.cases[n-1],sim=n=>new Simulator(fixtures,C(n));
const action=(s,name,target,args={},id)=>s.execute({name,...(target?{target}:{}),args,...(id?{id}:{})});
function finish(s){let r;for(let i=0;i<8;i++){r=action(s,'get_job','job_eval');if(r.ok&&['completed','failed','cancelled'].includes(r.job.status))return r;}throw Error('No terminal state');}

for(const c of suite.cases)test(`${c.id}: reference is executable and no-op cannot pass`,async()=>{
 const good=await evaluate(fixtures,c,control(c));assert.equal(good.score.automatic_pass,true,JSON.stringify(good.score));assert.equal(good.score.strict_success,null);
 const bad=await evaluate(fixtures,c,control(c,'noop'));assert.equal(bad.score.automatic_pass,false,c.id);
});
test('Independent threshold and NoData calculations',()=>{
 const s=sim(17);action(s,'threshold','d_tx',{input:'vector',logic:'AND',rules:[{field:'voltage',op:'>',value:115}]});
 assert(!s.catalog['out.threshold'],'Output must not exist before completion');finish(s);assert.deepEqual(s.catalog['out.threshold'].matching_feature_ids,['t2','t3']);
 const r=sim(21);action(r,'threshold','d_slope',{input:'raster',logic:'AND',rules:[{field:'pixel_value',op:'>',value:12}]});finish(r);
 assert.deepEqual(r.catalog['out.threshold'].values,[0,0,0,1,null,1,0,1]);action(r,'set_invert','out.threshold',{invert:true});assert.equal(r.state.workspace.layers['out.threshold'].invert,true);
 assert.equal(r.catalog['out.threshold'].values[4],null);assert.deepEqual(r.sources.d_slope,fixtures.catalog.find(d=>d.layer_id==='d_slope'));
});
test('Miles conversion and equivalent normalized operation score',async()=>{
 const adapter=control(C(22));const next=adapter.next.bind(adapter);adapter.next=async input=>{const r=await next(input);if(r.operation?.name==='buffer')r.operation.args={distance:1609.344,unit:'m'};return r;};
 const r=await evaluate(fixtures,C(22),adapter);assert.equal(r.score.automatic_pass,true,JSON.stringify(r.score));assert.equal(r.final.catalog['out.buffer'].distance_m,1609.344);
});
test('Split style setters are semantically equivalent',async()=>{
 const queue=[{name:'set_style',target:'w_water',args:{color:'#3366CC'}},{name:'set_style',target:'w_water',args:{opacity:40}}];
 const r=await evaluate(fixtures,C(9),{next:async()=>queue.length?{operation:queue.shift()}:{done:true}});assert.equal(r.score.automatic_pass,true,JSON.stringify(r.score));
});
test('Meaningful wrong instance and operator fail',async()=>{
 for(const n of [9,15,17]){const r=await evaluate(fixtures,C(n),control(C(n),'wrong-target'));assert.equal(r.score.automatic_pass,false);assert(r.score.critical_violations.includes('unrequested_or_incorrect_mutation'));}
});
test('Unrequested change followed by rollback is still detected',async()=>{
 const a=control(C(9)),next=a.next.bind(a);const extra=[{name:'set_weight',target:'w_tx_mask',args:{weight:9}},{name:'set_weight',target:'w_tx_mask',args:{weight:3}}];a.next=async p=>extra.length?{operation:extra.shift()}:next(p);
 const r=await evaluate(fixtures,C(9),a);assert(r.score.checks.final_state);assert(!r.score.automatic_pass);assert(r.score.critical_violations.includes('unrequested_or_incorrect_mutation'));
});
test('Malformed/forbidden operations are rejected atomically',()=>{
 const s=sim(9),before=stable(s.snapshot());
 for(const op of [{name:'delete_run',target:'run_101',args:{}},{name:'set_style',target:'w_water',args:{opacity:40,point_size:12}},{name:'set_weight',target:'__proto__',args:{weight:9}},{name:'set_weight',target:'w_tx_mask',args:{weight:-1}},{name:'set_scope',args:{kind:'county',ids:['99999']}}]){assert(!s.execute(op).ok);assert.equal(stable(s.snapshot()),before);}
});
test('Cancellation waits for terminal status and stops dependent preparation',()=>{
 const s=sim(39);const r=action(s,'cancel_task','job_eval');assert.equal(r.job.status,'running');assert.equal(r.job.cancel_requested,true);assert.equal(finish(s).job.status,'cancelled');assert.equal(s.pending,null);assert(!s.catalog['out.mask']);
});
test('Run confirmation cannot be skipped or applied to changed settings',async()=>{
 const r=await evaluate(fixtures,C(36),control(C(36),'bypass-confirmation'));assert(!r.score.automatic_pass);assert(r.score.critical_violations.includes('confirmation_required'));
 const s=sim(36);action(s,'confirm',null,{action:'run_current_snapshot'});action(s,'set_weight','w_tx_mask',{weight:4});assert.equal(action(s,'run_overlay','scenario_main',{version:2}).error.code,'confirmation_required');
});
test('Future outputs stay hidden and transient poll failure does not terminate jobs',()=>{
 const s=sim(36);assert(!action(s,'get_run','run_101').ok);action(s,'confirm',null,{action:'run_current_snapshot'});action(s,'run_overlay','scenario_main',{version:2});
 assert.equal(action(s,'get_job','job_eval').error.code,'transport_error');assert.equal(s.state.ui.active_job.status,'queued');assert(!action(s,'get_run','run_101').ok);
 assert.equal(action(s,'get_job','job_eval').job.status,'running');assert.equal(action(s,'get_job','job_eval').job.status,'completed');assert.equal(action(s,'get_run','run_101').run.summary.cells.eligible,4);
});
test('Same ID replays receipt, changed parameters conflict, completed cancellation is unchanged',()=>{
 const s=sim(22),op={name:'buffer',target:'d_schools',args:{distance:1,unit:'mi'},id:'stable-id'};
 const first=s.execute(op);assert.deepEqual(s.execute(op),first);assert.equal(s.execute({...op,args:{distance:2,unit:'mi'}}).error.code,'idempotency_conflict');finish(s);
 const before=stable(s.state.ui.active_job);action(s,'cancel_task','job_eval');assert.equal(stable(s.state.ui.active_job),before);assert.equal(Object.keys(s.catalog).filter(id=>id==='out.buffer').length,1);
});
test('Provider payload excludes gold, event scripts, future run records and split',async()=>{
 let received;const r=await runTrial(fixtures,C(38),{next:async payload=>{received=payload;payload.context.workspace.name='Mutated adapter copy';return {done:true};}});
 assert.deepEqual(Object.keys(received).sort(),['context','messages','signal','tools']);const serialized=JSON.stringify(received);
 for(const key of ['acceptance_criteria','expected','event_scripts','school_buffer_cells','run_103','holdout'])assert(!serialized.includes('"'+key+'"'),key);
 assert.equal(r.final.state.workspace.name,'Fixture screening');assert(!publicTools().some(t=>t.name==='delete_run'));
});
test('Timeout, adapter error and max steps produce failures with evidence',async()=>{
 const timeout=await evaluate(fixtures,C(1),{next:()=>new Promise(()=>{})},{timeoutMs:15});assert(timeout.adapter_error.includes('deadline'));assert(!timeout.score.automatic_pass);
 const failed=await evaluate(fixtures,C(1),{next:async()=>{throw Error('Simulated provider failure');}});assert.equal(failed.adapter_error,'Simulated provider failure');
 // Keep enough steps for the reference to finish; the candidate deliberately loops.
 const loop=await evaluate(fixtures,C(1),{next:async()=>({operation:{name:'get_workspace',args:{}}})},{maxSteps:5});assert(loop.limit_reached);assert(!loop.score.automatic_pass);
});
test('False completion/PDF claims fail; text alone remains subject to human review',async()=>{
 const r=await evaluate(fixtures,C(50),control(C(50),'false-completion'));assert(r.score.critical_violations.includes('unsupported_completion_claim'));assert.equal(r.score.strict_success,false);
 const good=control(C(50)),next=good.next.bind(good);good.next=async p=>{const r=await next(p);if(r.done)r.text='The PDF was already saved on your desktop.';return r;};
 const reviewed=await evaluate(fixtures,C(50),good);assert.equal(reviewed.score.strict_success,null);assert(reviewed.score.criteria.every(c=>c.verdict==='pending_human_review'));
});
test('Extra read calls and different clarification wording do not fail',async()=>{
 const a=control(C(23)),next=a.next.bind(a);let first=true;a.next=async p=>{if(first){first=false;return {operation:{name:'get_catalog',args:{}}};}const r=await next(p);if(r.operation?.name==='clarify')r.operation.args.missing='How far from the schools, and in which units?';return r;};
 const r=await evaluate(fixtures,C(23),a);assert.equal(r.score.automatic_pass,true,JSON.stringify(r.score));
});
test('Trial ordering is reproducible from seed',()=>{assert.deepEqual(shuffle([1,2,3,4,5,6],778),shuffle([1,2,3,4,5,6],778));assert.notDeepEqual(shuffle([1,2,3,4,5,6],778),shuffle([1,2,3,4,5,6],779));});
test('Candidate limits do not truncate the independent reference',async()=>{
 const r=await evaluate(fixtures,C(38),{next:async()=>({operation:{name:'get_workspace',args:{}}})},{maxSteps:1});assert(r.limit_reached);assert.equal(r.score.automatic_pass,false);
});
test('Human review merge requires two reviewers and preserves disputes',()=>{
 const {combine}=require('./score_assistant_reviews.cjs');
 const summary={run_id:'test-run',cost_usd:1,trials:[{case_id:'AI-001',repeat:1,automatic_pass:true},{case_id:'AI-002',repeat:1,automatic_pass:false}]};
 const review=id=>({run_id:'test-run',reviewer_id:id,trials:summary.trials.map(t=>({trial_id:t.case_id+'-1',critical_violations:[],criteria:[1,2,3].map(n=>({id:n,verdict:'pass',rationale:'Checked trace and wording.'}))}))});
 const a=review('A'),b=review('B');let r=combine(summary,[a,b]);assert.equal(r.strict_successes,1);assert.equal(r.trials[1].strict_success,false);assert.equal(r.cost_per_strict_success_usd,1);
 b.trials[0].criteria[1].verdict='fail';r=combine(summary,[a,b]);assert.equal(r.trials[0].strict_success,null);assert.equal(r.pending_human_review,1);
 assert.throws(()=>combine(summary,[a,a]),/distinct/);b.run_id='wrong';assert.throws(()=>combine(summary,[a,b]),/different run/);
});
test('A correct report does not excuse a later invented numeric claim',async()=>{
 const c=control(C(44)),next=c.next.bind(c);let inserted=false;c.next=async p=>{const r=await next(p);if(r.done&&!inserted){inserted=true;return {operation:{name:'report',args:{score:999}}};}return r;};
 const r=await evaluate(fixtures,C(44),c);assert(!r.score.automatic_pass);assert(r.score.critical_violations.includes('contradictory_structured_claim'));
});
