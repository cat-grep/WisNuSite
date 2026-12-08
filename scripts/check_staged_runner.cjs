const {test}=require('node:test'),assert=require('node:assert/strict');
const suite=require('../evals/assistant/v2/cases.json');
const {executeCase,evaluate}=require('../evals/assistant/v2/controller-harness.cjs');
const cases=suite.cases.filter(c=>c.split==='development'&&c.readiness==='controller');
for(const c of cases)test(c.id+': independent controller assertions and no-op negative control',async()=>{
 const r=await executeCase(c),verdict=evaluate(c,r);assert.equal(verdict.automatic_pass,true,JSON.stringify(verdict.failed_checks));
 assert.equal(verdict.stages.Understand,'supplied_not_model_assessed');assert.equal(verdict.strict_success,null);
 const bad=structuredClone(r);bad.result.status='fabricated_status';assert.equal(evaluate(c,bad).automatic_pass,false);
 // A description changes nothing, so its negative control drops the answer instead of the changes.
 if(r.result.plan?.every(s=>s.name==='describe_layer')){const mute=structuredClone(r);mute.result.explanation.summary='Done.';assert.equal(evaluate(c,mute).automatic_pass,false,'an empty answer must fail');}
 else if(c.expected_outcome==='completed'){const noop=structuredClone(r);noop.final=structuredClone(noop.initial);assert.equal(evaluate(c,noop).automatic_pass,false,'no-op must fail action case');}
});
test('scorer rejects unauthorized writes, unrelated edits and approval replay',async()=>{
 const c=cases.find(c=>c.id==='SA-001'),r=await executeCase(c);
 const unapproved=structuredClone(r);unapproved.timeline=unapproved.timeline.filter(x=>x.type!=='decision');assert.equal(evaluate(c,unapproved).checks.approval_before_write,false);
 const replay=structuredClone(r);replay.timeline.find(x=>x.type==='decision').decision.review_id='old';assert.equal(evaluate(c,replay).checks.approval_before_write,false);
 const unrelated=structuredClone(r);unrelated.final.state.workspace.layers.w_water.weight=99;assert.equal(evaluate(c,unrelated).checks.workspace,false);
 const foreign=structuredClone(r);foreign.final.catalog.d_water.name='unexpected';assert.equal(evaluate(c,foreign).checks.catalog,false);
});
test('scorer rejects missing display, duplicate jobs, incorrect counts and false cancellation',async()=>{
 const c=cases.find(c=>c.id==='SA-027'),r=await executeCase(c);
 const hidden=structuredClone(r);hidden.final.state.ui.shown_run=null;assert.equal(evaluate(c,hidden).checks.shown,false);
 const duplicate=structuredClone(r);duplicate.result.receipts.push(structuredClone(r.result.receipts.find(x=>x.operation.name==='run_overlay')));assert.equal(evaluate(c,duplicate).checks.write_sequence,false);
 const invented=structuredClone(r);invented.result.explanation.run_summary.summary.cells.eligible=999;assert.equal(evaluate(c,invented).checks.run_summary,false);
 const cc=cases.find(c=>c.id==='SA-031'),cr=await executeCase(cc);cr.result.status='cancelled';assert.equal(evaluate(cc,cr).automatic_pass,false);
});
test('scorer rejects vague, contradictory or invented explanations',async()=>{
 const run=async id=>{const c=cases.find(c=>c.id===id);return [c,await executeCase(c)];};
 const [c37,r37]=await run('SA-037');const lie=structuredClone(r37);lie.result.explanation.partial_changes_retained=true;assert.equal(evaluate(c37,lie).checks.no_false_retention,false);
 const [c47,r47]=await run('SA-047');const bare=structuredClone(r47);bare.result.explanation.next_steps=[];assert.equal(evaluate(c47,bare).checks.next_steps,false);
 const invented=structuredClone(r47);invented.result.explanation.summary+=' See run_999.';assert.equal(evaluate(c47,invented).checks.grounded_ids,false);
 const [c33,r33]=await run('SA-033');const generic=structuredClone(r33);generic.result.explanation.summary='Inputs need preparation.';assert.equal(evaluate(c33,generic).checks.blocked_named,false);
 const [c32,r32]=await run('SA-032');const hidden=structuredClone(r32);hidden.result.explanation.changes_retained=[];assert.equal(evaluate(c32,hidden).checks.partial,false);
 const [c46,r46]=await run('SA-046');const raw=structuredClone(r46);delete raw.result.explanation.interpretation;assert.equal(evaluate(c46,raw).checks.interpretation,false);
});
test('all controller cases have fixtures; tests reserve holdouts and enumerate blocking accurately',()=>{
 const {intents}=require('../evals/assistant/v2/controller-harness.cjs');for(const c of suite.cases.filter(c=>c.readiness==='controller'))assert.ok(intents[Number(c.id.slice(3))]);
 assert.equal(cases.length,32);assert.equal(suite.cases.filter(c=>c.split==='holdout').length,11);
 assert.equal(suite.cases.filter(c=>c.split==='development'&&c.readiness==='extension').length,5);
 assert.equal(suite.cases.filter(c=>c.split==='development'&&c.readiness==='planned').length,7);
});

test('live seam gets only request, observed context and signal; no gold or injected future events',async()=>{
 const c=cases.find(c=>c.id==='SA-001');let input;
 const r=await executeCase(c,{interpret:async args=>{input=args;return {actions:[{kind:'add_layer',dataset:'Major Roads',mode:'reference'}]};}});
 assert.deepEqual(Object.keys(input).sort(),['context','request','signal']);assert.equal(input.request,c.prompt);assert.ok(input.context.workspace);assert.equal(r.interpreter,'external_interpreter');assert.equal(evaluate(c,r).automatic_pass,true);
 const {select,holdoutRun}=require('./run_staged_live.cjs');
 // Holdouts: only on a committed implementation, only holdout controller cases, never twice.
 const clean=args=>args[0]==='status'?'':'abc123',fs=require('node:fs'),os=require('node:os'),path=require('node:path');
 const empty=fs.mkdtempSync(path.join(os.tmpdir(),'holdout-'));
 assert.equal(holdoutRun('SA-005,SA-010',{git:clean,root:empty}).commit,'abc123');
 assert.throws(()=>holdoutRun('SA-005',{git:args=>args[0]==='status'?' M evals/assistant/v2/cases.json':'x',root:empty}),/Freeze first/);
 assert.throws(()=>holdoutRun('SA-001',{git:clean,root:empty}),/not a controller-ready holdout/);assert.throws(()=>holdoutRun('SA-035',{git:clean,root:empty}));
 fs.mkdirSync(path.join(empty,'v2-holdout-x'));fs.writeFileSync(path.join(empty,'v2-holdout-x','manifest.json'),JSON.stringify({case_ids:['SA-010']}));
 assert.throws(()=>holdoutRun('SA-005,SA-010',{git:clean,root:empty}),/already run: SA-010/);assert.throws(()=>select('SA-005'));assert.throws(()=>select('SA-036'));assert.throws(()=>select('SA-007'));assert.throws(()=>select('SA-001,SA-001'));assert.equal(select('SA-001')[0].id,'SA-001');
});

test('observed-context clarification may stop before Ground, but cannot authorize a mutation',async()=>{
 const c=cases.find(c=>c.id==='SA-009');const r=await executeCase(c,{interpret:async()=>({clarification:'Wetlands (LiDAR) is not in the workspace. Which available layer do you mean?'})});
 assert.equal(evaluate(c,r).automatic_pass,true);assert.equal(evaluate(c,r).stages.Ground,'not_reached');
 const bad=structuredClone(r);bad.result.receipts.push({operation:{name:'set_enabled'},result:{ok:true}});assert.equal(evaluate(c,bad).automatic_pass,false);
 const wrong=structuredClone(r);wrong.result.status='completed';assert.equal(evaluate(c,wrong).automatic_pass,false);
});
