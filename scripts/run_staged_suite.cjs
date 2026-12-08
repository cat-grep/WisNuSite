// Offline only. Holdout execution is deliberately unavailable in this development runner.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const suite=require('../evals/assistant/v2/cases.json');const {executeCase,evaluate}=require('../evals/assistant/v2/controller-harness.cjs');
const {conversation,createBrowserAdapter,scoreExtension}=require('../evals/assistant/v2/extension-harness.cjs');
async function main(){
 if(process.argv.length>2)throw Error('This offline runner accepts no provider or holdout options');
 const dir=path.resolve('data/processed/assistant-evals/v2-offline-'+new Date().toISOString().replace(/[:.]/g,'-'));fs.mkdirSync(dir,{recursive:true});
 const files=['evals/assistant/v2/cases.json','evals/assistant/v2/controller-harness.cjs','evals/assistant/v1/fixtures.json','evals/assistant/harness/simulator.cjs',...require('../evals/assistant/staged/bridge.cjs').SOURCES,'scripts/run_staged_suite.cjs','evals/assistant/v2/extension-harness.cjs','evals/assistant/staged/interpreter.cjs','evals/assistant/adapters/litellm.cjs','frontend/assistant.js',...fs.readdirSync('frontend/app').sort().map(f=>'frontend/app/'+f),'frontend/index.html','frontend/style.css'];
 const hashes=Object.fromEntries(files.map(f=>[f,crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex')]));const rows=[];
 fs.writeFileSync(path.join(dir,'manifest.json'),JSON.stringify({kind:'offline_controller_contracts',model_calls:0,hashes},null,2));
 let browser,browserUnavailable;
 try{for(const c of suite.cases){
  if(c.split==='holdout'){rows.push({id:c.id,status:'reserved_holdout'});continue;}
  if(c.readiness==='planned'){rows.push({id:c.id,status:'blocked_capability'});continue;}
  let record,score;
  if(c.readiness==='extension'){
   if(c.id==='SA-007')record=await conversation(c);
   else{
    // Browser cases need the live stack in fixture mode; without it they are reported, not silently skipped.
    if(browserUnavailable===undefined)try{browser=await createBrowserAdapter();browserUnavailable=null;}catch(e){if(!e.blocked)throw e;browserUnavailable=e.message;}
    if(browserUnavailable){rows.push({id:c.id,status:'blocked_harness',reason:browserUnavailable});console.log(c.id+': blocked_harness ('+browserUnavailable+')');continue;}
    record=await browser.execute(c);
   }
   score=scoreExtension(record);
  }else{record=await executeCase(c);score=evaluate(c,record);}
 fs.writeFileSync(path.join(dir,c.id+'.json'),JSON.stringify({...record,score},null,2));
  rows.push({id:c.id,status:score.automatic_pass?'pass':'fail',evaluation_layer:record.evaluation_layer||'offline_controller_contracts',failed_checks:score.failed_checks});console.log(c.id+': '+rows.at(-1).status+(score.failed_checks.length?' ('+score.failed_checks.join(', ')+')':''));
 }
 }finally{await browser?.close();}
 const counts=rows.reduce((a,r)=>(a[r.status]=(a[r.status]||0)+1,a),{});
 fs.writeFileSync(path.join(dir,'summary.json'),JSON.stringify({kind:'offline_controller_contracts',model_calls:0,hashes,counts,rows,strict_success:null},null,2));console.log(JSON.stringify(counts));console.log('Evidence: '+dir);if(counts.fail)process.exitCode=1;
}
if(require.main===module)main().catch(e=>{console.error(e.message);process.exitCode=1;});
