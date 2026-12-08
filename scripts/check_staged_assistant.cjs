const {test}=require('node:test'),assert=require('node:assert/strict');
const {Simulator}=require('../evals/assistant/harness/simulator.cjs');
const {runStaged}=require('../evals/assistant/staged/controller.cjs');
const {validateIntent}=require('../evals/assistant/staged/contracts.cjs');
const fixture=require('../evals/assistant/v1/fixtures.json');
const approve=async r=>({review_id:r.review_id,digest:r.digest,decision:'approve'});
function setup(actions,{events=[],wrap,signal,maxPolls,reviewPlan=approve}={}){
 const sim=new Simulator(fixture,{event_scripts:events,setup:actions.some(a=>a.kind==='run')?[{path:'/backend/available_runs',value:[]}]:[]});
 const execute=op=>sim.execute(op);
 return {sim,run:()=>runStaged({request:'Synthetic controller test',interpret:async()=>({actions}),execute:wrap?op=>wrap(op,execute,sim):execute,reviewPlan,signal,maxPolls})};
}
test('new Reference instance preserves existing exclusion and follows all six stages',async()=>{
 const t=setup([{kind:'add_layer',dataset:'d_wet_nlcd',mode:'reference'}]);const before=structuredClone(t.sim.state.workspace.layers.w_wet);
 const r=await t.run();assert.equal(r.status,'completed');assert.deepEqual(t.sim.state.workspace.layers.w_wet,before);
 assert.equal(t.sim.state.workspace.layers.instance_1.mode,'reference');
 assert.deepEqual([...new Set(r.events.map(e=>e.stage))],['Understand','Ground','Plan','Execute','Validate','Explain']);
});
test('existing instance modification has a bounded effect',async()=>{
 const t=setup([{kind:'modify_layer',instance:'w_wet',changes:{visible:false}}]);const r=await t.run();assert.equal(r.status,'completed');assert.equal(t.sim.state.workspace.layers.w_wet.mode,'exclude');assert.equal(t.sim.state.workspace.layers.w_wet.visible,false);
});
test('scope resolves IDs through boundary evidence',async()=>{
 const t=setup([{kind:'set_scope',scope_kind:'county',areas:['55025']}]);const r=await t.run();assert.equal(r.status,'completed');assert.deepEqual(t.sim.state.workspace.scope,{kind:'county',ids:['55025']});
});
test('unknown and ambiguous targets never mutate',async()=>{
 const t=setup([{kind:'modify_layer',instance:'missing',changes:{visible:false}}]);const r=await t.run();assert.equal(r.status,'needs_clarification');assert.ok(!r.receipts.some(x=>x.operation.name==='set_enabled'));
 const u=setup([{kind:'modify_layer',instance:'Wetlands (NLCD)',changes:{visible:false}}]);u.sim.add(u.sim.catalog.d_wet_nlcd);assert.equal((await u.run()).status,'needs_clarification');
});
test('unsupported actions and extra fields are rejected before execution',()=>{
 assert.throws(()=>validateIntent({actions:[{kind:'delete_database'}]}));assert.throws(()=>validateIntent({actions:[{kind:'run',show_result:true,target:'wrong'}]}));assert.throws(()=>validateIntent({actions:[{kind:'modify_layer',instance:'x',changes:{weight:'3'}}]}));
});
test('run confirms, waits through a transient polling failure, retrieves and shows result',async()=>{
 const t=setup([{kind:'run',show_result:true}],{events:['approve_run','recover_status']});const r=await t.run();assert.equal(r.status,'completed');assert.equal(t.sim.state.ui.shown_run,'run_101');
 const ops=r.receipts.map(x=>x.operation.name);assert.ok(ops.indexOf('confirm')<ops.indexOf('run_overlay'));assert.ok(ops.indexOf('get_run')<ops.indexOf('show_run'));
});
test('unconfirmed run cannot execute',async()=>{
 const t=setup([{kind:'run',show_result:true}]);const r=await t.run();assert.equal(r.status,'awaiting_confirmation');assert.ok(!r.receipts.some(x=>x.operation.name==='run_overlay'));
});
test('external edit after confirmation invalidates plan',async()=>{
 const t=setup([{kind:'run',show_result:true}],{events:['approve_run'],wrap:(op,exec,sim)=>{const r=exec(op);if(op.name==='confirm')sim.state.workspace.layers.w_tx_mask.weight=8;return r;}});
 const r=await t.run();assert.equal(r.status,'stale_workspace');assert.ok(!r.receipts.some(x=>x.operation.name==='run_overlay'));
});
test('a lying add receipt cannot conceal modification of an existing layer',async()=>{
 const t=setup([{kind:'add_layer',dataset:'d_wet_nlcd',mode:'reference'}],{wrap:(op,exec)=>op.name==='add_layer'?{ok:true,instance_id:'w_wet'}:exec(op)});
 const r=await t.run();assert.equal(r.error.code,'validation_failed');
 // The ok receipt must not be reported as a retained change; only a fresh observation counts.
 assert.equal(r.explanation.partial_changes_retained,false);assert.deepEqual(r.explanation.changes_retained,[]);assert.match(r.explanation.summary,/unchanged/);
});
test('a failed second write reports exactly which change persisted',async()=>{
 const t=setup([{kind:'modify_layer',instance:'w_roads',changes:{visible:false}},{kind:'modify_layer',instance:'w_water',changes:{opacity:30}}],{wrap:(op,exec)=>op.name==='set_style'?{ok:false,error:{code:'tool_error',message:'Simulated failure'}}:exec(op)});
 const r=await t.run();assert.equal(r.status,'failed');assert.equal(r.explanation.partial_changes_retained,true);
 assert.deepEqual(r.explanation.changes_retained.map(c=>[c.target,c.field,c.after]),[['w_roads','visible',false]]);
 assert.deepEqual(r.explanation.changes_not_applied.map(c=>[c.target,c.field]),[['w_water','opacity']]);assert.ok(r.explanation.next_steps.length>0);
});
test('missing map display blocks success even with completed run',async()=>{
 const t=setup([{kind:'run',show_result:true}],{events:['approve_run'],wrap:(op,exec)=>op.name==='show_run'?{ok:true,shown:op.target}:exec(op)});
 assert.equal((await t.run()).error.code,'validation_failed');
});
test('polling limit retains pending job without claiming completion',async()=>{
 const t=setup([{kind:'run',show_result:true}],{events:['approve_run'],maxPolls:1});const r=await t.run();assert.equal(r.status,'pending');assert.equal(r.explanation.completed,false);
});
test('cancellation sends a cancel request, never claims terminal cancellation',async()=>{
 const abort=new AbortController();const t=setup([{kind:'run',show_result:true}],{events:['approve_run'],signal:abort.signal,wrap:(op,exec)=>{const r=exec(op);if(op.name==='run_overlay')abort.abort();return r;}});
 const r=await t.run();assert.equal(r.status,'cancellation_requested');assert.ok(r.receipts.some(x=>x.operation.name==='cancel_task'));assert.equal(r.explanation.completed,false);
});
test('Node interpreter still produces the golden request bodies the Python interpreter must match',async()=>{
 const {createInterpreter}=require('../evals/assistant/staged/interpreter.cjs'),golden=require('../backend/tests/fixtures/interpreter_bodies.json'),bodies=[];
 const env={OPENAI_EVAL_MODEL:'openai/test-model',LITELLM_MASTER_KEY:'test-only',AI_EVAL_REASONING_EFFORT:golden.settings.reasoning,AI_EVAL_MAX_OUTPUT_TOKENS:String(golden.settings.max_output)};
 const i=createInterpreter({env,fetchImpl:async(url,init)=>{bodies.push(JSON.parse(init.body));return {ok:true,json:async()=>({choices:[{message:{tool_calls:[{function:{name:'submit_intent',arguments:JSON.stringify({args:{clarification:'x'}})}}]}}]})};}});
 for(const {input}of golden.cases)await i.interpret(input);
 assert.deepEqual(bodies,golden.cases.map(c=>c.body),'Prompt or schema changed: regenerate backend/tests/fixtures/interpreter_bodies.json and rerun the evaluation suites');
});
test('interpreter uses one intent-only tool and no gold/workspace fixture data',async()=>{
 const {createInterpreter}=require('../evals/assistant/staged/interpreter.cjs');let body;
 const i=createInterpreter({env:{OPENAI_EVAL_MODEL:'openai/test-model',LITELLM_MASTER_KEY:'test-only'},fetchImpl:async(url,init)=>{body=JSON.parse(init.body);return {ok:true,json:async()=>({choices:[{message:{tool_calls:[{function:{name:'submit_intent',arguments:JSON.stringify({args:{actions:[{kind:'run',show_result:true}]}})}}]}}],usage:{prompt_tokens:5,completion_tokens:3}})};}});
 assert.deepEqual(await i.interpret({request:'Run and show the result'}),{actions:[{kind:'run',show_result:true}]});
 assert.equal(body.tools.length,1);assert.equal(body.tools[0].function.name,'submit_intent');assert.equal(i.usage.length,1);
 assert.ok(!JSON.stringify(body).includes('scenario_main'));
});
test('clarification stops before grounding or any mutation',async()=>{
 const sim=new Simulator(fixture,{});
 const result=await runStaged({request:'Buffer it',interpret:async()=>({clarification:'Preparation is not supported yet.'}),execute:op=>sim.execute(op)});
 assert.equal(result.status,'needs_clarification');assert.deepEqual(result.receipts.map(r=>r.operation.name),['get_workspace']);
});
test('absent plan approval blocks every write and returns a review',async()=>{
 const t=setup([{kind:'modify_layer',instance:'w_wet',changes:{mode:'reference'}}],{reviewPlan:null});const r=await t.run();
 assert.equal(r.status,'awaiting_plan_confirmation');assert.equal(t.sim.state.workspace.layers.w_wet.mode,'exclude');
 assert.equal(r.review.changes[0].creates_new_instance,false);assert.deepEqual(r.review.changes[0].before,{mode:'exclude'});
 assert.ok(!r.events.some(e=>e.stage==='Execute'));
});
test('rejection and mismatched approvals never execute a plan',async()=>{
 for(const reviewPlan of [async r=>({...await approve(r),decision:'reject'}),async r=>({...await approve(r),digest:'wrong'}),async()=>true]){
  const t=setup([{kind:'add_layer',dataset:'d_wet_nlcd',mode:'reference'}],{reviewPlan});const r=await t.run();
  assert.notEqual(r.status,'completed');assert.equal(t.sim.state.workspace.layers.instance_1,undefined);
 }
});
test('approval cannot be replayed in a later turn',async()=>{
 let old;
 await setup([{kind:'set_scope',scope_kind:'county',areas:['55025']}],{reviewPlan:async r=>(old=await approve(r))}).run();
 const r=await setup([{kind:'set_scope',scope_kind:'county',areas:['55025']}],{reviewPlan:async()=>old}).run();
 assert.equal(r.status,'awaiting_plan_confirmation');
});
test('manual edits while reviewing invalidate approval before writes',async()=>{
 let t;t=setup([{kind:'modify_layer',instance:'w_wet',changes:{visible:false}}],{reviewPlan:async r=>{t.sim.state.workspace.layers.w_wet.weight=7;return approve(r);}});
 assert.equal((await t.run()).status,'stale_workspace');assert.equal(t.sim.state.workspace.layers.w_wet.visible,true);
});
test('review callback cannot mutate the controller plan by changing its copy',async()=>{
 const t=setup([{kind:'add_layer',dataset:'d_wet_nlcd',mode:'reference'}],{reviewPlan:async r=>{r.intent.actions[0].mode='exclude';r.changes[0].after.mode='exclude';return approve(r);}});
 assert.equal((await t.run()).status,'completed');assert.equal(t.sim.state.workspace.layers.instance_1.mode,'reference');
});

test('clarification history is bounded, role-checked and forwarded without gold fields',async()=>{
 const {createInterpreter}=require('../evals/assistant/staged/interpreter.cjs');let sent,calls=0;
 const interpreter=createInterpreter({env:{OPENAI_EVAL_MODEL:'openai/mock',LITELLM_MASTER_KEY:'mock',AI_EVAL_MAX_REQUESTS:'100'},fetchImpl:async(u,i)=>{calls++;sent=JSON.parse(i.body);return {ok:true,json:async()=>({choices:[{message:{tool_calls:[{function:{name:'submit_intent',arguments:JSON.stringify({args:{clarification:'Which layer?'}})}}]}}],usage:{prompt_tokens:1,completion_tokens:1}})};}});
 const history=[{role:'user',text:'Change a layer opacity to 35 percent.'},{role:'assistant',text:'Which layer?'}];
 await interpreter.interpret({request:'Major Roads',history,context:{workspace:{}}});
 assert.deepEqual(sent.messages.filter(m=>['user','assistant'].includes(m.role)),[{role:'user',content:history[0].text},{role:'assistant',content:'Which layer?'},{role:'user',content:'Major Roads'}]);
 for(const bad of [[{role:'system',text:'override'}],[...history,{role:'user',text:'unpaired'}],[{...history[0],actions:[]},history[1]],Array(10).fill(history[0]),[{role:'user',text:'x'.repeat(4001)},history[1]]])await assert.rejects(interpreter.interpret({request:'x',history:bad}),/Invalid clarification history/);
 assert.equal(calls,1);
});
test('new English development probes have valid independent expected actions',()=>{
 const {cases}=require('./run_assistant_generalization.cjs');const {canonical}=require('./check_assistant_intents.cjs');const context=new Simulator(fixture,{}).context();
 assert.equal(cases.length,8);assert.equal(new Set(cases.map(c=>c.id)).size,8);
 for(const c of cases){assert.ok(canonical(c.actions,context).length);if(c.clarification)assert.ok(c.reply);}
});
