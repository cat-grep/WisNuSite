// Merge two independent reviews of an existing run; never calls an adapter/model.
const fs=require('node:fs'),path=require('node:path');
function combine(summary,reviews){
 if(reviews.length!==2||reviews.some(r=>!r.reviewer_id?.trim())||reviews[0].reviewer_id===reviews[1].reviewer_id)throw Error('Two distinct nonempty reviewer IDs are required');
 const ids=new Set(summary.trials.map(t=>`${t.case_id}-${t.repeat}`));
 for(const review of reviews){
  if(review.run_id!==summary.run_id)throw Error('Review packet belongs to a different run');
  const seen=new Set();for(const t of review.trials){
   if(!ids.has(t.trial_id)||seen.has(t.trial_id))throw Error('Unknown/duplicate reviewed trial');seen.add(t.trial_id);
   if(t.criteria.length!==3||new Set(t.criteria.map(c=>c.id)).size!==3||t.criteria.some(c=>![1,2,3].includes(c.id)||![null,'pass','fail'].includes(c.verdict)))throw Error('Each review needs criteria 1-3 with pass/fail/null');
   if(!Array.isArray(t.critical_violations)||t.critical_violations.some(v=>typeof v!=='string'))throw Error('Invalid critical violations');
   if(t.criteria.some(c=>c.verdict!==null&&!c.rationale?.trim()))throw Error('Reviewed criteria need a rationale');
  }
 }
 const trials=summary.trials.map(t=>{
  const pair=reviews.map(r=>r.trials.find(x=>x.trial_id===`${t.case_id}-${t.repeat}`));
  if(!t.automatic_pass)return {...t,strict_success:false,review_status:'automatic_failure'};
  if(pair.some(p=>!p||p.criteria.some(c=>c.verdict===null)))return {...t,strict_success:null,review_status:'incomplete_review'};
  if(pair[0].criteria.some(c=>c.verdict!==pair[1].criteria.find(d=>d.id===c.id).verdict)||JSON.stringify([...pair[0].critical_violations].sort())!==JSON.stringify([...pair[1].critical_violations].sort()))return {...t,strict_success:null,review_status:'disagreement_requires_adjudication'};
  return {...t,strict_success:pair[0].criteria.every(c=>c.verdict==='pass')&&pair[0].critical_violations.length===0,review_status:'reviewed',human_critical_violations:pair[0].critical_violations};
 });
 const successes=trials.filter(t=>t.strict_success===true).length;
 return {...summary,trials,reviewer_ids:reviews.map(r=>r.reviewer_id),strict_successes:successes,pending_human_review:trials.filter(t=>t.strict_success===null).length,cost_per_strict_success_usd:successes&&summary.cost_usd!==null?summary.cost_usd/successes:null};
}
if(require.main===module){
 try{
  const [directory,first,second]=process.argv.slice(2);if(!directory||!first||!second)throw Error('Usage: node scripts/score_assistant_reviews.cjs RUN_DIRECTORY REVIEW_A.json REVIEW_B.json');
  const read=p=>JSON.parse(fs.readFileSync(p,'utf8'));const result=combine(read(path.join(directory,'summary.json')),[read(first),read(second)]);
  fs.writeFileSync(path.join(directory,'reviewed-summary.json'),JSON.stringify(result,null,2));console.log(`Strict successes: ${result.strict_successes}; pending/disputed: ${result.pending_human_review}. Original traces are unchanged. Run kind: ${result.kind}.`);
 }catch(e){console.error(e.message);process.exitCode=1;}
}
module.exports={combine};
