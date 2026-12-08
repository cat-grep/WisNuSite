// Explicit live-provider evaluation of the bounded six-stage prototype.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {Simulator}=require('../evals/assistant/harness/simulator.cjs');
const {runTrial}=require('../evals/assistant/harness/runner.cjs');
const {control}=require('../evals/assistant/harness/controls.cjs');
const {score}=require('../evals/assistant/harness/scorer.cjs');
const {runStaged}=require('../evals/assistant/staged/controller.cjs');
const {createInterpreter}=require('../evals/assistant/staged/interpreter.cjs');
async function main(){
 const suite=require('../evals/assistant/v1/cases.json'),fixture=require('../evals/assistant/v1/fixtures.json');
 const args=process.argv.slice(2),simulateApproval=args.includes('--simulate-plan-approval'),interactive=args.includes('--review');
 const ids=args.find(a=>!a.startsWith('--'))?.split(',')||['AI-001','AI-008','AI-028','AI-036'];
 if(args.some(a=>a.startsWith('--')&&!['--simulate-plan-approval','--review'].includes(a))||simulateApproval&&interactive)throw Error('Unknown or conflicting options');
 const cases=ids.map(id=>suite.cases.find(c=>c.id===id&&c.split==='development'));
 if(cases.some(c=>!c)||new Set(ids).size!==ids.length)throw Error('Specify unique development case IDs');
 const dir=path.resolve('data/processed/assistant-evals/staged-'+new Date().toISOString().replace(/[:.]/g,'-'));fs.mkdirSync(dir,{recursive:true});
 const files=['cases.json','fixtures.json'].map(f=>'evals/assistant/v1/'+f).concat(['evals/assistant/staged/interpreter.cjs'],require('../evals/assistant/staged/bridge.cjs').SOURCES,['evals/assistant/adapters/litellm.cjs','evals/assistant/harness/scorer.cjs','evals/assistant/harness/simulator.cjs']);
 const hashes=Object.fromEntries(files.map(f=>[f,crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex')]));
 const rows=[];
 for(const c of cases){
  const sim=new Simulator(fixture,{setup:c.setup,event_scripts:c.event_scripts}),interpreter=createInterpreter(),start=performance.now();
  // Interpretation receives the prompt and observable workspace, never gold answers.
  // Explicit test-only approval. Default is a non-mutating plan preview.
  const reviewPlan=simulateApproval?async r=>({review_id:r.review_id,digest:r.digest,decision:'approve'}):interactive?async(r,signal)=>{
   console.log(JSON.stringify({request:r.request,changes:r.changes},null,2));
   const rl=require('node:readline/promises').createInterface({input:process.stdin,output:process.stdout});
   try{const answer=await rl.question('Approve this exact plan? Type approve; any other answer rejects: ',{signal});
    return {review_id:r.review_id,digest:r.digest,decision:answer.trim()==='approve'?'approve':'reject'};
   }finally{rl.close();}
  }:undefined;
  const result=await runStaged({request:c.prompt,interpret:interpreter.interpret,execute:op=>sim.execute(op),reviewPlan,signal:AbortSignal.timeout(180000)});
  const oracle=await runTrial(fixture,c,control(c),{maxSteps:100,timeoutMs:30000});
  const trial={initial:sim.initial,final:sim.snapshot(),trace:sim.trace,limit_reached:result.error?.code==='limit',adapter_error:result.status==='completed'?null:result.error?.code||result.status};
  const verdict=score(c,trial,oracle);
  const record={case_id:c.id,plan_approval:simulateApproval?'simulated_not_human':interactive?'interactive':'preview_only',provider:interpreter.metadata,hashes,latency_ms:performance.now()-start,usage:interpreter.usage,result,...trial,score:verdict};
  fs.writeFileSync(path.join(dir,c.id+'.json'),JSON.stringify(record,null,2));
  rows.push({case_id:c.id,status:result.status,automatic_pass:verdict.automatic_pass,usage:interpreter.usage});
  console.log(`${c.id}: ${result.status}; automatic check ${verdict.automatic_pass?'pass':'fail'}`);
 }
 fs.writeFileSync(path.join(dir,'summary.json'),JSON.stringify({kind:'six_stage_exploratory',hashes,rows,strict_successes:null},null,2));
 console.log('Evidence: '+dir);
}
main().catch(()=>{console.error('Staged evaluation failed. Check local configuration and retained evidence.');process.exitCode=1;});
