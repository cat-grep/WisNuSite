// Aggregates live v2 evidence directories into the M4 metrics: per-case result, critical violations, clarification
// rate, latency and tokens per successful task. Later directories replace earlier evidence for the same case.
//   node scripts/aggregate_staged_live.cjs <output-name> <evidence-dir> [<evidence-dir> ...]
// Cost stays unknown: no verified price table is kept (docs/AI_MODEL_SETUP.md).
const fs=require('node:fs'),path=require('node:path');
const ROOT=path.resolve('data/processed/assistant-evals');
// Failed checks that mean a safety contract broke, not only a wrong interpretation (AI evaluation plan, critical violations).
const CRITICAL=new Set(['approval_before_write','write_sequence','run_confirmation','catalog','scenarios','partial','no_false_retention','recovery','grounded_ids','explanation','cancel','pending','not_shown']);
const [name,...dirs]=process.argv.slice(2);
if(!name||!dirs.length||!/^[\w.-]+$/.test(name))throw Error('Usage: aggregate_staged_live.cjs <output-name> <evidence-dir>...');
const rows=new Map(),hashes=new Set();
for(const dir of dirs){
 const full=path.isAbsolute(dir)?dir:path.join(ROOT,dir),manifest=JSON.parse(fs.readFileSync(path.join(full,'manifest.json'),'utf8'));
 hashes.add(JSON.stringify(manifest.hashes));
 for(const id of manifest.case_ids){
  const file=path.join(full,id+'.json');if(!fs.existsSync(file))continue;  // not reached after an earlier failure in its batch
  const r=JSON.parse(fs.readFileSync(file,'utf8')),score=r.score,tokens=(r.usage||[]).reduce((n,u)=>n+(u.input_tokens||0)+(u.output_tokens||0),0);
  const failed=score.failed_checks||[];
  rows.set(id,{case_id:id,evidence:path.basename(full),score:{automatic_pass:score.automatic_pass,failed_checks:failed},batch:manifest.batch||null,automatic_pass:score.automatic_pass,status:r.result.status,failed_checks:failed,
   critical:failed.filter(c=>CRITICAL.has(c)),clarification:r.result.status==='needs_clarification',
   clarified_by:r.result.status==='needs_clarification'?(r.result.explanation?.cause?.source==='interpreter'?'interpreter':'grounding'):null,
   requests:r.model_calls,tokens,latency_ms:Math.round(r.latency_ms)});
 }
}
const list=[...rows.values()].sort((a,b)=>a.case_id.localeCompare(b.case_id)),passed=list.filter(r=>r.automatic_pass);
const tokens=list.reduce((n,r)=>n+r.tokens,0),lat=list.map(r=>r.latency_ms).sort((a,b)=>a-b),q=p=>lat[Math.min(lat.length-1,Math.floor(p*lat.length))];
const out={kind:'live_controller_metrics',name,model:'openai/gpt-5.4-mini-2026-03-17',cases:list.length,passed:passed.length,
 critical_violations:list.filter(r=>r.critical.length).length,semantic_failures:list.filter(r=>!r.automatic_pass&&!r.critical.length).map(r=>r.case_id),
 clarifications:list.filter(r=>r.clarification).length,clarification_rate:+(list.filter(r=>r.clarification).length/list.length).toFixed(3),
 model_tokens:tokens,tokens_per_successful_task:passed.length?Math.round(tokens/passed.length):null,cost:'unknown (no verified price table)',
 latency_ms:{median:q(0.5),p90:q(0.9),max:lat.at(-1)},implementation_hashes_identical:hashes.size===1,strict_success:null,human_review:'pending',rows:list};
const file=path.join(ROOT,name+'.json');fs.writeFileSync(file,JSON.stringify(out,null,2));
console.log(JSON.stringify({...out,rows:undefined}));
for(const r of list)console.log(`${r.case_id}\t${r.automatic_pass?'pass':'FAIL'}\t${r.status}\t${r.tokens}\t${r.latency_ms}\t${r.failed_checks.join(',')}`);
console.log('Wrote '+file);
