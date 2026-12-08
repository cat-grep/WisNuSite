/* One visible workflow for manual preparation/overlay; reusable by assistant operations. */
const Activity=(()=>{
 let current=null,tick=null;
 const el=id=>document.getElementById(id),terminal=j=>['completed','failed','cancelled'].includes(j.status);
 class Cancelled extends Error{constructor(){super('Cancelled. Completed preparation outputs remain in Prepared layers.');}}
 function draw(){
  if(!current)return;
  const c=current,seconds=Math.floor(((c.ended||Date.now())-c.started)/1000);
  el('activityTitle').textContent=c.title;
  el('activityStage').textContent=c.stage;
  el('activityStatus').textContent=c.notice||(c.cancelled&&c.active?'Cancelling — waiting for the server to stop safely.':c.message);
  el('activityElapsed').textContent=`${Math.floor(seconds/60)}m ${seconds%60}s elapsed`;
  const p=el('activityProgress');
  if(c.progress==null)p.removeAttribute('value');else p.value=c.progress;
  el('activityPercent').textContent=c.progress==null?'':`${Math.round(c.progress*100)}% of this step`;
  el('activitySteps').textContent=c.steps.length?`Completed: ${c.steps.join(' → ')}`:'';
  el('activityCancel').hidden=!c.active;el('activityCancel').disabled=c.cancelled&&!c.cancelError;
  el('activityCancel').textContent=c.cancelError?'Retry cancellation':c.cancelled?'Cancelling…':'Cancel task';
  el('activityWait').textContent=c.active?'Keep waiting':'Close';
  // The badge stands in for a minimized task; a finished task the user closed leaves nothing behind.
  el('activityBadge').hidden=!el('activityPanel').hidden||!c.active&&c.dismissed;
  el('activityBadge').textContent=c.active?(c.cancelled?'Cancelling…':'Task in progress'):c.outcome;
 }
 function show(){if(current){el('activityPanel').hidden=false;draw();}}
 function begin(title){
  if(current?.active){show();throw new Error('Wait for the current task, or cancel it, before starting another.');}
  current={title,active:true,started:Date.now(),stage:'Starting',message:'Preparing request…',progress:null,steps:[],job:null,cancelled:false};
  clearInterval(tick);tick=setInterval(draw,1000);show();return current;
 }
 function stage(label){check();current.stage=label;current.progress=null;current.notice='';current.message='Preparing request…';draw();}
 function check(){if(current?.cancelled)throw new Cancelled();}
 function finish(outcome,message){
  current.active=false;current.ended=Date.now();current.outcome=outcome;current.stage=outcome;current.message=message;current.notice='';
  current.progress=outcome==='Completed'?1:null;clearInterval(tick);draw();
  // Finished while minimized: show the outcome briefly, then clear the badge.
  if(el('activityPanel').hidden){const c=current;setTimeout(()=>{if(current===c&&!c.active){c.dismissed=true;draw();}},10000);}
 }
 function fail(error){finish(error instanceof Cancelled?'Cancelled':'Stopped',error.message);}
 async function request(method,path,body,headers={}){
  return api(method,path,body,headers,{signal:AbortSignal.timeout(15000)});
 }
 async function cancel(){
  const c=current;if(!c?.active)return;
  c.cancelled=true;c.cancelError=false;c.notice='';draw();
  // An assistant job is cancelled through its turn, so the controller records and explains it.
  if(c.onCancel){try{await c.onCancel();}catch{c.cancelError=true;c.notice='Cancellation could not be sent. Retry cancellation.';}draw();return;}
  if(!c.job||terminal(c.job))return; // Submission may still be pending; job() cancels on receipt.
  try{await request('POST',`/api/jobs/${c.job.job_id}/cancel`);}
  catch{c.cancelError=true;c.notice='Cancellation could not be confirmed. The task may still be running. Retry cancellation.';}
  draw();
 }
 async function job(path,body,label){
  stage(label);const c=current,key=crypto.randomUUID();c.job=null;
  // Retry uncertain submissions with the SAME key, even if cancellation was requested,
  // so a job accepted before a lost response can be found and cancelled.
  for(;;){
   try{c.job=await request('POST',path,body,{'Idempotency-Key':key});c.notice='';break;}
   catch(error){if(error.status&&error.status<500)throw error;c.notice='Connection interrupted. Recovering the submitted job; no duplicate will be started.';draw();await sleep(1500);}
  }
  if(c.cancelled)await cancel();
  await follow(c);
  if(c.job.status==='cancelled')throw new Cancelled();
  if(c.job.status==='failed')throw new Error(c.job.error||'The server could not complete this step.');
  c.steps.push(label);c.progress=1;draw();return c.job;
 }
 async function follow(c){
  while(!terminal(c.job)){
   c.progress=c.job.status==='queued'?null:Math.min(.99,Math.max(0,c.job.progress||0));
   c.message=c.job.status==='queued'?'Queued — waiting for a worker.':c.job.message||'Working…';draw();await sleep(700);
   try{c.job=await request('GET',`/api/jobs/${c.job.job_id}`);if(!c.cancelError)c.notice='';}
   catch(error){c.notice=`Status unavailable${error.status===404?' (job not found)':''}. The task is not confirmed stopped. Retrying…`;draw();}
  }
 }
 // Progress for a job someone else submitted (the assistant); Cancel goes through onCancel.
 // A turn with several jobs (preparation steps, then perhaps an overlay) keeps one card: a later job takes over the card.
 async function track(jobId,label,onCancel,done='The overlay finished. The assistant is checking and showing the result.'){
  if(current?.active){if(current.tracked&&current.job?.job_id!==jobId){current.steps.push(current.stage);current.stage=label;current.done=done;current.job={job_id:jobId,status:'queued'};draw();}return;}
  begin(label);const c=current;c.stage=label;c.onCancel=onCancel;c.tracked=true;c.done=done;c.job={job_id:jobId,status:'queued'};
  try{
   await follow(c);
   if(c.job.status==='completed')finish('Completed',c.done);
   else finish(c.job.status==='cancelled'?'Cancelled':'Stopped',c.job.status==='cancelled'?'Cancelled. No result was stored.':c.job.error||'The server could not complete this step.');
  }catch(error){fail(error);}
 }
 function bind(){
  el('activityWait').onclick=()=>{el('activityPanel').hidden=true;if(current&&!current.active)current.dismissed=true;draw();};el('activityBadge').onclick=show;el('activityCancel').onclick=cancel;
  window.addEventListener('beforeunload',e=>{if(current?.active){e.preventDefault();e.returnValue='';}});
 }
 return {begin,stage,check,job,track,finish,fail,show,bind,Cancelled,get active(){return !!current?.active;},get cancelled(){return !!current?.cancelled;}};
})();
