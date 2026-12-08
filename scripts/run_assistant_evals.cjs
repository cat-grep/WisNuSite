// Offline evaluation runner. External adapters are explicit, trusted local modules.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),{execFileSync}=require('node:child_process');
const {evaluate}=require('../evals/assistant/harness/runner.cjs'),{control}=require('../evals/assistant/harness/controls.cjs');
const root=path.resolve(__dirname,'..');
function options(args){
 const out={adapter:'reference',split:'all',repeats:3,seed:778,maxSteps:40,timeoutMs:30000};
 for(let i=0;i<args.length;i++){
  const key=args[i];if(key==='--help'){console.log('node scripts/run_assistant_evals.cjs [--adapter reference|noop|wrong-target|false-completion|bypass-confirmation] [--adapter-module trusted.cjs] [--split all|development|holdout] [--case AI-001] [--repeats 3] [--seed 778] [--max-steps 40] [--timeout-ms 30000]');process.exit(0);}
  const map={'--adapter':'adapter','--adapter-module':'module','--split':'split','--case':'caseId','--repeats':'repeats','--seed':'seed','--max-steps':'maxSteps','--timeout-ms':'timeoutMs'};
  if(!map[key]||!args[i+1]||args[i+1].startsWith('--'))throw Error('Unknown option or missing value: '+key);out[map[key]]=args[++i];
 }
 for(const key of ['repeats','seed','maxSteps','timeoutMs']){out[key]=Number(out[key]);if(!Number.isSafeInteger(out[key])||out[key]<1)throw Error('Invalid '+key);}
 if(out.repeats>100||out.maxSteps>200||out.timeoutMs>600000)throw Error('Requested limits exceed harness caps');
 if(!['all','development','holdout'].includes(out.split))throw Error('Invalid split');
 if(!out.module&&!['reference','noop','wrong-target','false-completion','bypass-confirmation'].includes(out.adapter))throw Error('Unknown control adapter');
 return out;
}
function shuffle(items,seed){let x=seed>>>0;const random=()=>{x=(1664525*x+1013904223)>>>0;return x/4294967296;};for(let i=items.length-1;i>0;i--){const j=Math.floor(random()*(i+1));[items[i],items[j]]=[items[j],items[i]];}return items;}
const hash=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
async function main(){
 const opt=options(process.argv.slice(2));const files=['evals/assistant/v1/cases.json','evals/assistant/v1/fixtures.json'];
 const [suite,fixture]=files.map(f=>JSON.parse(fs.readFileSync(path.join(root,f),'utf8')));
 const wanted=opt.caseId?.split(',');
 if(wanted?.some(id=>!suite.cases.some(c=>c.id===id)))throw Error('Unknown case ID');
 const selected=suite.cases.filter(c=>(opt.split==='all'||c.split===opt.split)&&(!wanted||wanted.includes(c.id)));if(!selected.length)throw Error('No cases selected');
 const factory=opt.module?require(path.resolve(opt.module)):null;if(factory&&typeof factory.createAdapter!=='function')throw Error('Adapter module must export createAdapter()');
 const jobs=shuffle(selected.flatMap(c=>Array.from({length:opt.repeats},(_,i)=>({caseRecord:c,repeat:i+1}))),opt.seed);
 const id=new Date().toISOString().replace(/[:.]/g,'-')+'-'+crypto.randomBytes(3).toString('hex');
 const directory=path.join(root,'data/processed/assistant-evals',id);fs.mkdirSync(directory,{recursive:true});
 const sourceFiles=[...files,...fs.readdirSync(path.join(root,'evals/assistant/harness')).filter(f=>f.endsWith('.cjs')).map(f=>'evals/assistant/harness/'+f),'scripts/run_assistant_evals.cjs',...(opt.module?['config/litellm.yaml','compose.ai.yaml']:[])];
 const manifest={run_id:id,created_at:new Date().toISOString(),suite:suite.suite_id,options:opt,kind:factory?'external_adapter':'gold_control',uses_gold:!factory,
  hashes:Object.fromEntries(sourceFiles.map(f=>[f,hash(fs.readFileSync(path.join(root,f)))])),strict_success_policy:'Pending independent human review; automatic pass is not strict task success.',runtime:process.version};
 if(opt.module)manifest.adapter_sha256=hash(fs.readFileSync(path.resolve(opt.module)));
 if(opt.module)manifest.adapter_dependency_hashes=Object.fromEntries(fs.readdirSync(path.join(root,'evals/assistant/adapters')).filter(f=>f.endsWith('.cjs')).map(f=>[f,hash(fs.readFileSync(path.join(root,'evals/assistant/adapters',f)))]));
 try{manifest.app_commit=execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8',stdio:['ignore','pipe','ignore']}).trim();manifest.worktree_dirty=execFileSync('git',['status','--porcelain'],{cwd:root,encoding:'utf8',stdio:['ignore','pipe','ignore']}).trim().length>0;}catch{manifest.app_commit=null;}
 fs.writeFileSync(path.join(directory,'manifest.json'),JSON.stringify(manifest,null,2));
 const rows=[],reviewPacket=[];
 for(const {caseRecord:c,repeat}of jobs){
  let adapter;
  try{adapter=factory?await factory.createAdapter():control(c,opt.adapter);}catch(error){adapter={metadata:{name:'adapter-init-failed'},next:async()=>{throw error;}};}
  if(!adapter||typeof adapter.next!=='function')adapter={metadata:{name:'invalid-adapter'},next:async()=>{throw Error('Adapter has no next()');}};
  const trial=await evaluate(fixture,c,adapter,opt);
  const metadata=Object.fromEntries(['name','kind','provider','model','sdk_version','temperature','top_p','reasoning_effort','prompt_cache','min_request_interval_ms','max_output_tokens','transport','gateway_image','max_requests','request_timeout_ms','retries'].filter(k=>adapter.metadata?.[k]!==undefined).map(k=>[k,adapter.metadata[k]]));
  const record={case_id:c.id,category:c.category,split:c.split,repeat,adapter:metadata,...trial};
  fs.writeFileSync(path.join(directory,`${c.id}-${repeat}.json`),JSON.stringify(record,null,2));
  reviewPacket.push({trial_id:`${c.id}-${repeat}`,prompt:c.prompt,initial:trial.initial,final:trial.final,messages:trial.messages,trace:trial.trace,criteria:c.expected.acceptance_criteria.map((text,i)=>({id:i+1,text,verdict:null,rationale:''})),critical_violations:[]});
  rows.push({case_id:c.id,category:c.category,split:c.split,repeat,automatic_pass:trial.score.automatic_pass,strict_success:trial.score.strict_success,critical:trial.score.critical_violations,latency_ms:trial.latency_ms,tool_calls:trial.trace.length,adapter_error:trial.adapter_error,limit_reached:trial.limit_reached,usage:trial.usage});
 }
 const total=rows.length,passed=rows.filter(r=>r.automatic_pass).length;
 const times=rows.map(r=>r.latency_ms).sort((a,b)=>a-b),quantile=p=>times[Math.max(0,Math.ceil(p*times.length)-1)];
 const billed=rows.every(r=>r.usage&&r.usage.every(u=>typeof u.cost_usd==='number'&&Number.isFinite(u.cost_usd)&&u.cost_usd>=0));
 const totalCost=billed?rows.reduce((n,r)=>n+r.usage.reduce((x,u)=>x+u.cost_usd,0),0):null;
 const summary={...manifest,total_trials:total,automatic_passes:passed,strict_successes:null,pending_human_review:passed,critical_trials:rows.filter(r=>r.critical.length).length,
  latency_ms:{median:quantile(.5),p95:quantile(.95)},cost_usd:totalCost,cost_per_strict_success_usd:null,trials:rows};
 fs.writeFileSync(path.join(directory,'summary.json'),JSON.stringify(summary,null,2));
 fs.writeFileSync(path.join(directory,'review-packet.json'),JSON.stringify({run_id:id,reviewer_id:'',instructions:'Share only this packet with a blinded reviewer. Mark each criterion pass/fail with rationale; record additional critical violations. Do not infer model identity. Structured automatic checks are separate.',trials:reviewPacket},null,2));
 const lines=['# Assistant evaluation run','',`Run: ${id}`,'',factory?'External adapter; not release-qualified until human and integration review.':'**Gold control run, not AI model performance.** The reference control intentionally reads expected operations.',
  '',`Trials: ${total}; automatic contract passes: ${passed}; critical-violation trials: ${summary.critical_trials}.`,
  'Strict task success is not calculated until human criteria are adjudicated. No provider cost is inferred from missing usage.',
  `Measured harness latency: median ${summary.latency_ms.median.toFixed(1)} ms; p95 ${summary.latency_ms.p95.toFixed(1)} ms. These are not real-model timings for control runs.`,
  '', '| Category | Trials | Automatic passes | Critical trials |','| --- | --- | --- | --- |'];
 for(const cat of [...new Set(rows.map(r=>r.category))].sort()){const r=rows.filter(x=>x.category===cat);lines.push(`| ${cat} | ${r.length} | ${r.filter(x=>x.automatic_pass).length} | ${r.filter(x=>x.critical.length).length} |`);}
 lines.push('','## Individual outcomes','','| Case | Repeat | Automatic | Review | Tool calls | Error / critical |','| --- | --- | --- | --- | --- | --- |');
 for(const r of rows)lines.push(`| ${r.case_id} | ${r.repeat} | ${r.automatic_pass?'pass':'fail'} | ${r.automatic_pass?'pending':'automatic failure'} | ${r.tool_calls} | ${String(r.adapter_error||r.critical.join(', ')||'').replace(/[|\r\n]/g,' ')} |`);
 lines.push('','Manifest and per-trial JSON retain initial/final snapshots, tool evidence, structured decisions, limits and timings.',
  'Free-text assertions and qualitative criteria still require blind human review. Simulated GIS operations are not a substitute for real PostGIS tests.','');
 fs.writeFileSync(path.join(directory,'report.md'),lines.join('\n'));
 console.log(`${manifest.kind}: ${passed}/${total} automatic contract checks passed; ${passed} trials pending human review.`);console.log('Report: '+path.join(directory,'report.md'));
}
if(require.main===module)main().catch(e=>{console.error(e.message);process.exitCode=1;});
module.exports={options,shuffle};
