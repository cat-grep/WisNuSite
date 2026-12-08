// Live interpretation only: no mutation tools, confirmations, or database calls.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {isDeepStrictEqual:equal}=require('node:util');
const {createInterpreter}=require('../evals/assistant/staged/interpreter.cjs');
const {validateIntent,ground}=require('../evals/assistant/staged/contracts.cjs');
const {Simulator}=require('../evals/assistant/harness/simulator.cjs');
const fixture=require('../evals/assistant/v1/fixtures.json'),cases=require('../evals/assistant/staged/intent-cases.json');
function canonical(actions,context){return ground(validateIntent({actions}),context,fixture.catalog,fixture.tool_data.boundaries).map(a=>{
 if(a.kind==='add_layer')return {kind:a.kind,id:a.dataset_id,mode:a.mode};
 if(a.kind==='modify_layer')return {kind:a.kind,id:a.instance_id,changes:a.changes};
 if(a.kind==='set_scope')return {kind:a.kind,scope_kind:a.scope_kind,ids:a.ids};
 return {kind:a.kind,show_result:a.show_result};
});}
async function main(){
 const context=new Simulator(fixture,{}).context();
 // Validate test expectations without sending them to the model.
 for(const c of cases)if(c.actions)canonical(c.actions,context);
 const dir=path.resolve('data/processed/assistant-evals/intents-'+new Date().toISOString().replace(/[:.]/g,'-'));fs.mkdirSync(dir,{recursive:true});
 const results=[];
 const ids=process.argv[2]?.split(',');if(ids?.some(id=>!cases.some(c=>c.id===id)))throw Error('Unknown intent case');
 for(const c of cases.filter(c=>!ids||ids.includes(c.id))){
  const interpreter=createInterpreter();let parsed,error,pass=false;
  try{parsed=await interpreter.interpret({request:c.request,context,signal:AbortSignal.timeout(60000)});pass=c.clarification?typeof parsed.clarification==='string':!parsed.clarification&&equal(canonical(parsed.actions,context),canonical(c.actions,context));}
  catch{error='Interpretation or intent validation failed';}
  const record={id:c.id,request:c.request,parsed,error,pass,usage:interpreter.usage,metadata:interpreter.metadata};results.push(record);
  fs.writeFileSync(path.join(dir,c.id+'.json'),JSON.stringify(record,null,2));console.log(`${c.id}: ${pass?'pass':'fail'}`);
 }
 const files=['evals/assistant/staged/interpreter.cjs',...require('../evals/assistant/staged/bridge.cjs').SOURCES,'evals/assistant/staged/intent-cases.json','evals/assistant/adapters/litellm.cjs','scripts/check_assistant_intents.cjs'];
 fs.writeFileSync(path.join(dir,'summary.json'),JSON.stringify({kind:'intent_development_probe',hashes:Object.fromEntries(files.map(f=>[f,crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex')])),passed:results.filter(r=>r.pass).length,total:results.length,results},null,2));
 console.log('Evidence: '+dir);
}
if(require.main===module)main().catch(()=>{console.error('Intent evaluation failed; check configuration.');process.exitCode=1;});
module.exports={canonical};
