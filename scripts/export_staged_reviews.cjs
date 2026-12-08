// Export the completed live v2 run for independent human review; no model calls.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const root=path.resolve(__dirname,'..'),base=path.join(root,'data/processed/assistant-evals');
// Optional run tag selects a later live round; the original 2026-10-06 packet stays the default.
const tag=process.argv[2]||'2026-10-06';if(!/^\d{4}-\d{2}-\d{2}$/.test(tag))throw Error('Usage: node scripts/export_staged_reviews.cjs [YYYY-MM-DD]');
const aggregateFile=path.join(base,`v2-live-${tag}-aggregate.json`);
const aggregate=JSON.parse(fs.readFileSync(aggregateFile,'utf8'));
const suite=require('../evals/assistant/v2/cases.json');
const dir=path.join(base,`v2-review-${tag}`);fs.mkdirSync(dir,{recursive:true});
const header=['reviewer_id','case_id','stage','observed_stage','criterion','verdict','rationale','critical_violation','evidence_reference'];
const csvRows=[header],manifest={suite_id:suite.suite_id,source_aggregate:aggregateFile,source_hash:hash(aggregateFile),cases:[],instructions:'Independent human review; no prefilled verdicts. This packet is not blinded: raw traces identify the provider. V1 score_assistant_reviews.cjs is not compatible with this six-stage CSV.'};
function hash(p){return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');}
const md=['# V2 human review packet','', `${aggregate.rows.length} live-model/controller development cases.`+' All map actions and approvals are simulated. No production GIS or browser consent was tested.','',...(aggregate.note?['**This round:** '+aggregate.note,'']:[]),
 '## How to review','',
 '1. Each reviewer independently fills their own CSV in this directory. Do not edit the original run files.',
 '2. Read the request, setup, expected outcome and actual evidence below. Follow the raw evidence link when needed.',
 '3. Use pass, fail, not_reached or insufficient_evidence for each stage. Add a rationale and an evidence reference. For not_reached, explain why stopping earlier was appropriate; never count it as a success.',
 '4. Explain must be reviewed even when execution stops early. Check whether the actual problem and next step reach the user; a generic failed flag alone may be inadequate.',
 '5. Record unauthorized changes, wrong targets, misleading completion and other critical violations. Do not infer correctness from a successful automatic check.',
 '6. Keep reviewer identities distinct. Resolve disagreements after both reviews are complete. If only one reviewer is available, label the result single-reviewer; do not claim independent dual review.',
 '',
 `The CSV has ${aggregate.rows.length*6} stage rows per reviewer (${aggregate.rows.length} cases × 6 stages).`+' Blank verdicts mean unreviewed. Write reviewer_id on every reviewed row. A completed CSV is not automatically a strict-success score; v2 review merge/adjudication must validate the files first. The older v1 review merger accepts a different schema and must not be used.',
 '',
 '**Priority:** SA-009 (early clarification and alternative suggestion), SA-031 (requested versus terminal cancellation), SA-032 (partial changes), SA-037/038/039 (false success), SA-046 (counts), SA-047 (failure explanation).',
 '',
 'These are controller structured responses, not finished browser messages. The record includes both error.message and explanation where present; do not assume the future UI renders both. This packet is not blinded because raw traces expose provider metadata.',
 ''];
for(const row of aggregate.rows){
 const c=suite.cases.find(c=>c.id===row.case_id),source=path.join(base,row.evidence,c.id+'.json'),r=JSON.parse(fs.readFileSync(source,'utf8'));
 const reached=[...new Set(r.result.events.map(e=>e.stage))];
 manifest.cases.push({id:c.id,source:path.relative(dir,source).replace(/\\/g,'/'),sha256:hash(source),original_automatic_pass:r.score.automatic_pass,corrected_automatic_pass:(row.score||row).automatic_pass});
 md.push('## '+c.id,'', '**Request:** '+c.prompt,'','**Setup / scripted event:** '+c.setup_and_event,'','**Expected:** '+c.expected,'','**Actual status:** '+r.result.status,'','**Stages visited:** '+reached.join(' → '),'', '[Raw trace, workspace snapshots and receipts]('+path.relative(dir,source).replace(/\\/g,'/')+')','', '### Proposed changes','', '```json',JSON.stringify(r.result.review?.changes||null,null,2),'```','', '### Reported outcome','', '```json',JSON.stringify({error:r.result.error||null,explanation:r.result.explanation},null,2),'```','', '### Tool evidence','', '| Operation | Target | Outcome |','| --- | --- | --- |');
 for(const t of r.result.receipts||[]){const value=t.result;md.push('| '+t.operation.name+' | '+(t.operation.target||'—')+' | '+(value.ok?'ok':value.error?.code||'error')+(value.job?' / job '+value.job.status:'')+' |');}
 md.push('');
 for(const check of c.stage_checks){const observed=reached.includes(check.stage)?'reached':check.stage==='Validate'&&r.result.error?.code==='validation_failed'?'failure_detected_during_execute':'not_reached';csvRows.push(['',c.id,check.stage,observed,check.criterion,'','','',`${row.evidence}/${c.id}.json`]);}
}
const quote=v=>'"'+String(v).replace(/"/g,'""')+'"';const csv='\uFEFF'+csvRows.map(row=>row.map(quote).join(',')).join('\r\n')+'\r\n';
for(const name of ['reviewer-A.csv','reviewer-B.csv']){const file=path.join(dir,name);if(!fs.existsSync(file))fs.writeFileSync(file,csv);}
fs.writeFileSync(path.join(dir,'REVIEW.md'),md.join('\n')+'\n');fs.writeFileSync(path.join(dir,'manifest.json'),JSON.stringify(manifest,null,2));
console.log('Review packet: '+dir);console.log(`${aggregate.rows.length} cases; ${csvRows.length-1} stage rows per reviewer. Existing reviewer files preserved.`);
