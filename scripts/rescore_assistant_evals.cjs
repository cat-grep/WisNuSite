// Re-score saved evidence only. Never loads a provider adapter or makes API calls.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {runTrial}=require('../evals/assistant/harness/runner.cjs');
const {control}=require('../evals/assistant/harness/controls.cjs');
const {score}=require('../evals/assistant/harness/scorer.cjs');
async function main(){
 if(!process.argv[2])throw Error('Usage: node scripts/rescore_assistant_evals.cjs RUN_DIRECTORY');
 const dir=path.resolve(process.argv[2]),summary=JSON.parse(fs.readFileSync(path.join(dir,'summary.json')));
 const suite=require('../evals/assistant/v1/cases.json'),fixture=require('../evals/assistant/v1/fixtures.json');
 const hash=file=>crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
 for(const file of ['evals/assistant/v1/cases.json','evals/assistant/v1/fixtures.json'])
  if(hash(path.resolve(__dirname,'..',file))!==summary.hashes[file])throw Error('Fixture/case hash differs from original run');
 const trials=[];
 for(const row of summary.trials){
  const file=path.join(dir,`${row.case_id}-${row.repeat}.json`),trial=JSON.parse(fs.readFileSync(file));
  const c=suite.cases.find(c=>c.id===row.case_id);
  const oracle=await runTrial(fixture,c,control(c),{maxSteps:100,timeoutMs:30000});
  if(oracle.adapter_error||oracle.limit_reached)throw Error('Reference control failed');
  trials.push({case_id:row.case_id,repeat:row.repeat,evidence_sha256:hash(file),original_automatic_pass:row.automatic_pass,score:score(c,trial,oracle)});
 }
 const result={original_run_id:summary.run_id,created_at:new Date().toISOString(),model_calls:0,
  scorer_sha256:hash(path.resolve(__dirname,'../evals/assistant/harness/scorer.cjs')),
  automatic_passes:trials.filter(t=>t.score.automatic_pass).length,total_trials:trials.length,strict_successes:null,trials};
 const destination=path.join(dir,`rescore-${Date.now()}.json`);fs.writeFileSync(destination,JSON.stringify(result,null,2),{flag:'wx'});
 console.log(`${result.automatic_passes}/${result.total_trials} automatic passes; no new model calls. ${destination}`);
}
main().catch(e=>{console.error(e.message);process.exitCode=1;});
