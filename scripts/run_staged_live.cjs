// Live v2 development only; fault scripts and gold remain outside interpreter input.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const suite=require('../evals/assistant/v2/cases.json');
const {executeCase,evaluate}=require('../evals/assistant/v2/controller-harness.cjs');
const {createInterpreter}=require('../evals/assistant/staged/interpreter.cjs');
function select(ids){if(!ids)throw Error('Specify explicit development case IDs');const list=ids.split(',');if(new Set(list).size!==list.length||list.length>5)throw Error('Use up to five unique cases per batch');return list.map(id=>{const c=suite.cases.find(c=>c.id===id);if(!c||c.split!=='development'||c.readiness!=='controller')throw Error('Only controller-ready development cases are allowed');return c;});}
// Reserved holdouts run once, on a frozen implementation: every file that shapes the result is committed and
// unchanged, the commit is recorded, no case has holdout evidence yet, and every case runs (no early stop).
const FROZEN=['backend/app/assistant','evals','scripts/run_staged_live.cjs'];
function holdoutRun(ids,{git=args=>require('node:child_process').execFileSync('git',args,{encoding:'utf8'}).trim(),root='data/processed/assistant-evals'}={}){
 if(!ids)throw Error('Specify the holdout case IDs');const list=ids.split(',');if(new Set(list).size!==list.length)throw Error('Unique cases only');
 const cases=list.map(id=>{const c=suite.cases.find(c=>c.id===id);if(!c||c.split!=='holdout'||c.readiness!=='controller')throw Error(id+' is not a controller-ready holdout case');return c;});
 if(git(['status','--porcelain','--',...FROZEN]))throw Error('Freeze first: commit the assistant, evaluation and runner files; the holdout run records that commit');
 const done=fs.existsSync(root)?fs.readdirSync(root).filter(d=>d.startsWith('v2-holdout-')).flatMap(d=>{try{return JSON.parse(fs.readFileSync(path.join(root,d,'manifest.json'),'utf8')).case_ids;}catch{return [];}}):[];
 const again=list.filter(id=>done.includes(id));if(again.length)throw Error('Holdout cases run only once; already run: '+again.join(','));
 return {cases,commit:git(['rev-parse','HEAD'])};
}
async function main(){
 const holdout=process.argv[3]==='--holdout';
 if(process.argv.length!==(holdout?4:3))throw Error('Unexpected arguments');
 // Preconditions fail before any network access, so their reason is safe to print.
 let frozen=null,cases;
 try{frozen=holdout?holdoutRun(process.argv[2]):null;cases=holdout?frozen.cases:select(process.argv[2]);}catch(e){console.error(e.message);process.exitCode=1;return;}
 const dir=path.resolve(`data/processed/assistant-evals/v2-${holdout?'holdout':'live'}-`+new Date().toISOString().replace(/[:.]/g,'-'));fs.mkdirSync(dir,{recursive:true});
 const files=['evals/assistant/v2/cases.json','evals/assistant/v2/controller-harness.cjs','evals/assistant/v1/fixtures.json','evals/assistant/harness/simulator.cjs',...require('../evals/assistant/staged/bridge.cjs').SOURCES,'evals/assistant/staged/interpreter.cjs','backend/app/assistant/intent_contract.json','evals/assistant/adapters/litellm.cjs','evals/assistant/budget.cjs','scripts/run_staged_live.cjs'];
 const hashes=Object.fromEntries(files.map(f=>[f,crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex')]));const rows=[];
 fs.writeFileSync(path.join(dir,'manifest.json'),JSON.stringify({kind:holdout?'v2_live_holdout':'v2_live_development',case_ids:cases.map(c=>c.id),hashes,approval:'scripted_not_human',batch:process.env.AI_EVAL_BATCH,...(frozen?{commit:frozen.commit}:{})},null,2));
 for(const c of cases){
  const interpreter=createInterpreter(),start=performance.now();let calls=0;
  const record=await executeCase(c,{interpret:args=>{calls++;return interpreter.interpret(args);}}),score=evaluate(c,record);
  const row={case_id:c.id,status:record.result.status,automatic_pass:score.automatic_pass,failed_checks:score.failed_checks,usage:interpreter.usage,requests:calls,latency_ms:performance.now()-start};
  rows.push(row);fs.writeFileSync(path.join(dir,c.id+'.json'),JSON.stringify({...record,model_calls:calls,provider:interpreter.metadata,usage:interpreter.usage,score,latency_ms:row.latency_ms},null,2));
  console.log(`${c.id}: ${row.automatic_pass?'pass':'fail'}; ${row.status}; ${row.failed_checks.join(',')}`);
  if(!score.automatic_pass&&!holdout)break;  // development stops to inspect; a holdout case never reruns, so all run
 }
 fs.writeFileSync(path.join(dir,'summary.json'),JSON.stringify({kind:'v2_live_development',hashes,rows,planned:cases.length,strict_success:null},null,2));console.log('Evidence: '+dir);
 if(rows.some(r=>!r.automatic_pass))process.exitCode=1;
}
if(require.main===module)main().catch(()=>{console.error('Live v2 evaluation stopped; inspect ledger and retained evidence.');process.exitCode=1;});
module.exports={select,holdoutRun};
