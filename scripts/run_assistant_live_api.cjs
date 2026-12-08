// Small live batch through the real assistant endpoint (integration step 5.7): natural-language
// requests, the server interpreter and gateway, the server controller and a real workspace draft.
// Plans are approved by this script. Costs model tokens: the server's daily cap applies.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{execFileSync}=require('node:child_process');
const API=process.env.ASSISTANT_API||'http://127.0.0.1:8000';
async function api(method,url,body){
 const r=await fetch(API+url,{method,headers:{'Content-Type':'application/json'},body:body&&JSON.stringify(body)});
 const data=await r.json().catch(()=>({}));if(!r.ok)throw Object.assign(Error(`${method} ${url}: ${r.status} ${JSON.stringify(data.detail)}`),{status:r.status});return data;
}
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function settle(id){for(let i=0;i<300;i++){const t=await api('GET',`/api/assistant/turns/${id}`);if(t.state!=='working')return t;await sleep(250);}throw Error('Turn did not settle');}

// Each case: request (and optional clarification reply), what the review must propose, and the outcome.
const CASES=[
 {id:'L1',request:'Hide Open Water.',review:c=>c.length===1&&c[0].name==='Open Water'&&c[0].after.visible===false,outcome:'completed',check:d=>d.layers['Open Water'].visible===false},
 {id:'L2',request:'Set the Primary and Secondary Roads opacity to 40 percent.',review:c=>c.length===1&&c[0].name==='Primary and Secondary Roads'&&c[0].after.opacity===40,outcome:'completed',check:d=>d.layers['Primary and Secondary Roads'].opacity===40},
 {id:'L3',request:'Set a layer opacity to 45 percent.',clarify:true,reply:'The existing Primary and Secondary Roads layer.',review:c=>c.length===1&&c[0].name==='Primary and Secondary Roads'&&c[0].after.opacity===45,outcome:'completed',check:d=>d.layers['Primary and Secondary Roads'].opacity===45},
 {id:'L4',request:'Limit the analysis area to Dane County.',review:c=>c.length===1&&c[0].operation==='set_scope'&&JSON.stringify(c[0].after)===JSON.stringify({kind:'county',ids:['55025']}),outcome:'completed',check:d=>d.scope.kind==='county'},
 {id:'L5',request:'Run the overlay and show the result.',outcome:'needs_clarification',summary:/Save or select a scenario/,check:()=>true}
];

(async()=>{
 const status=await api('GET','/api/assistant/status');
 if(!status.enabled||status.mode!=='model'){console.error('SKIP: the API has no model gateway configured');process.exitCode=2;return;}
 const dir=path.resolve('data/processed/assistant-evals/live-api-'+new Date().toISOString().replace(/[:.]/g,'-'));fs.mkdirSync(dir,{recursive:true});
 const catalog=(await api('GET','/api/catalog')).items,by=name=>catalog.find(l=>l.name===name);
 const layers=['Primary and Secondary Roads','Primary and Secondary Roads · Buffer 100 m · 100 m grid','Open Water'].map((name,i)=>({id:`live-${i}`,layer_id:by(name).layer_id,name,color:'#8299a9'}));
 const draft=await api('POST','/api/workspaces',{name:'Assistant live batch',spec:{scope:{kind:'state',ids:['55']},layers}});
 const rows=[];
 try{
  for(const c of CASES){
   const started=Date.now(),row={id:c.id,request:c.request,turns:[]};let history=[],t,request=c.request;
   for(;;){
    t=await settle((await api('POST','/api/assistant/turns',{workspace_id:draft.workspace_id,request,history})).turn_id);
    if(t.waiting_for==='review'){
     const ok=!!c.review?.(t.review.changes);row.turns.push({request,review:t.review.changes,review_as_expected:ok});
     await api('POST',`/api/assistant/turns/${t.turn_id}/review`,{review_id:t.review.review_id,digest:t.review.digest,decision:ok?'approve':'reject'});
     t=await settle(t.turn_id);
    }
    row.turns.push({request,status:t.result.status,summary:t.result.explanation.summary,next_steps:t.result.explanation.next_steps});
    // One clarification round, as a user would answer it.
    if(c.clarify&&t.result.status==='needs_clarification'&&!history.length){history=[{role:'user',text:request},{role:'assistant',text:t.result.explanation.summary}];request=c.reply;row.clarified=true;continue;}
    break;
   }
   const current=await api('GET',`/api/workspaces/${draft.workspace_id}`),view={scope:current.spec.scope,layers:Object.fromEntries(current.spec.layers.map(l=>[l.name,l]))};
   row.status=t.result.status;row.latency_ms=Date.now()-started;
   row.pass=t.result.status===c.outcome&&(!c.clarify||row.clarified===true)&&(!c.summary||c.summary.test(t.result.explanation.summary))&&row.turns.every(x=>x.review_as_expected!==false)&&c.check(view);
   rows.push(row);console.log(`${c.id}: ${row.pass?'pass':'FAIL'}; ${row.status}; ${t.result.explanation.summary}`);
  }
 }finally{
  const after=await api('GET','/api/assistant/status');
  const summary={kind:'live_api_batch',model:status.model,approval:'scripted_not_human',passed:rows.filter(r=>r.pass).length,total:CASES.length,tokens_today_before:status.used_today,tokens_today_after:after.used_today,rows};
  fs.writeFileSync(path.join(dir,'summary.json'),JSON.stringify(summary,null,2));
  console.log(`${summary.passed}/${summary.total} passed; server ledger ${status.used_today} → ${after.used_today} tokens today. Evidence: ${dir}`);
  // The draft has no scenario; remove it rather than wait for the 14-day prune.
  try{execFileSync('docker',['compose','exec','-T','db','sh','-c',`psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -qc "DELETE FROM app.workspaces WHERE workspace_id = '${draft.workspace_id}'"`]);}catch{}
  if(rows.some(r=>!r.pass)||rows.length<CASES.length)process.exitCode=1;
 }
})().catch(e=>{console.error(e.message);process.exitCode=1;});
