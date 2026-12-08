const {test}=require('node:test'),assert=require('node:assert/strict');
const {evaluate}=require('../evals/assistant/harness/runner.cjs');
const {control}=require('../evals/assistant/harness/controls.cjs');
const {operationMatches}=require('../evals/assistant/harness/scorer.cjs');
const {normalized}=require('../evals/assistant/harness/scorer.cjs');
const fixture=require('../evals/assistant/v1/fixtures.json'),suite=require('../evals/assistant/v1/cases.json');
test('preparation accepts an observed instance resolving to the same source dataset',async()=>{
 const c=suite.cases.find(c=>c.id==='AI-017'),reference=control(c);
 const adapter={next:async input=>{const result=await reference.next(input);if(result.operation?.name==='threshold')result.operation.target='w_tx';return result;}};
 const result=await evaluate(fixture,c,adapter);
 assert.equal(result.score.automatic_pass,true);
});
test('only the current workspace target is equivalent for scope operations',async()=>{
 const c=suite.cases.find(c=>c.id==='AI-028'),reference=control(c);
 const adapter={next:async input=>{const result=await reference.next(input);if(result.operation?.name==='set_scope')result.operation.target=input.context.workspace.id;return result;}};
 assert.equal((await evaluate(fixture,c,adapter)).score.automatic_pass,true);
 const wrong=control(c);
 const bad={next:async input=>{const result=await wrong.next(input);if(result.operation?.name==='set_scope')result.operation.target='unrelated-workspace';return result;}};
 assert.equal((await evaluate(fixture,c,bad)).score.automatic_pass,false);
});
test('explicit false overlay preparation flag is a default, true stays consequential',async()=>{
 const c=suite.cases.find(c=>c.id==='AI-036');
 for(const [flag,pass]of [[false,true],[true,false]]){
  const reference=control(c);
  const adapter={next:async input=>{const result=await reference.next(input);if(result.operation?.name==='run_overlay')result.operation.args.uses_prepared_school_mask=flag;return result;}};
  assert.equal((await evaluate(fixture,c,adapter)).score.automatic_pass,pass);
 }
 const base={name:'run_overlay',target:'scenario',args:{version:2}};
 assert.deepEqual(normalized({...base,args:{...base.args,uses_prepared_school_mask:false}}),normalized(base));
 assert.notDeepEqual(normalized({...base,args:{...base.args,uses_prepared_school_mask:'false'}}),normalized(base));
});
test('target equivalence never permits modifying a different layer instance',()=>{
 const snapshot={state:{workspace:{layers:{a:{layer_id:'d_tx'},b:{layer_id:'d_tx'},c:{layer_id:'d_roads'}}}}};
 const op=(name,target)=>({name,target,args:{}});
 assert.equal(operationMatches(op('threshold','a'),op('threshold','d_tx'),snapshot),true);
 assert.equal(operationMatches(op('threshold','c'),op('threshold','d_tx'),snapshot),false);
 assert.equal(operationMatches(op('set_mode','a'),op('set_mode','b'),snapshot),false);
});
