// Development probes; expected actions remain local and are never passed to inference.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {isDeepStrictEqual:equal}=require('node:util');
const {canonical}=require('./check_assistant_intents.cjs');
const {createInterpreter}=require('../evals/assistant/staged/interpreter.cjs');
const {Simulator}=require('../evals/assistant/harness/simulator.cjs');
const fixture=require('../evals/assistant/v1/fixtures.json');
const cases=JSON.parse(fs.readFileSync(path.resolve(__dirname,'../evals/assistant/staged/generalization-cases.json'),'utf8').replace(/^\uFEFF/,''));
async function main(){
 const context=new Simulator(fixture,{}).context();for(const c of cases)canonical(c.actions,context);
 const files=['evals/assistant/staged/generalization-cases.json','evals/assistant/staged/interpreter.cjs',...require('../evals/assistant/staged/bridge.cjs').SOURCES,'evals/assistant/v1/fixtures.json','evals/assistant/adapters/litellm.cjs','evals/assistant/budget.cjs','scripts/check_assistant_intents.cjs','scripts/run_assistant_generalization.cjs'];
 const hashes=Object.fromEntries(files.map(f=>[f,crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex')]));
 const dir=path.resolve('data/processed/assistant-evals/generalization-'+new Date().toISOString().replace(/[:.]/g,'-'));fs.mkdirSync(dir,{recursive:true});
 fs.writeFileSync(path.join(dir,'manifest.json'),JSON.stringify({kind:'english_development_probe',hashes,case_ids:cases.map(c=>c.id),max_requests:10,approval:'none',mutations:false},null,2));
 const rows=[];
 for(const c of cases){
  const interpreter=createInterpreter(),start=performance.now();let first,final,error,pass=false,firstPass=null;
  try{
   first=await interpreter.interpret({request:c.request,context,signal:AbortSignal.timeout(60000)});
   if(c.clarification){firstPass=typeof first.clarification==='string'&&!!first.clarification.trim();
    if(firstPass)final=await interpreter.interpret({request:c.reply,context,history:[{role:'user',text:c.request},{role:'assistant',text:first.clarification}],signal:AbortSignal.timeout(60000)});
   }else final=first;
   pass=!!final&&!final.clarification&&equal(canonical(final.actions,context),canonical(c.actions,context));
  }catch{error='Interpretation or grounding failed; inspect ledger before retrying';}
  const row={id:c.id,first,final,firstPass,pass,error,usage:interpreter.usage,metadata:interpreter.metadata,latency_ms:performance.now()-start};rows.push(row);
  fs.writeFileSync(path.join(dir,c.id+'.json'),JSON.stringify(row,null,2));console.log(`${c.id}: ${pass?'pass':'fail'}`);
  // A failed probe ends the batch; no automatic tuning or retry.
  if(!pass)break;
 }
 fs.writeFileSync(path.join(dir,'summary.json'),JSON.stringify({hashes,rows,passed:rows.filter(r=>r.pass).length,total:rows.length,planned:cases.length,strict_success:null},null,2));console.log('Evidence: '+dir);
}
if(require.main===module)main().catch(()=>{console.error('Generalization evaluation stopped; inspect local evidence.');process.exitCode=1;});
module.exports={cases};
