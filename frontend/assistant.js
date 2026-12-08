/* Assistant panel. The server runs the six-stage controller on this tab's workspace draft;
   this panel shows what a turn waits for and answers only with the user's own decisions. */
window.AssistantPanel={mount(host){
 const box=document.getElementById('messages'),TURN_KEY='wisnusite-turn';
 let enabled=false,turn=null,history=[],review=null;
 const node=(tag,text,cls)=>{const e=document.createElement(tag);if(text!=null)e.textContent=text;if(cls)e.className=cls;return e;};
 const button=(label,fn,cls)=>{const b=node('button',label,cls);b.type='button';b.onclick=fn;return b;};
 const scroll=()=>{box.scrollTop=box.scrollHeight;};
 const LABELS={visible:'Visible / included in overlay',mode:'Mode',weight:'Weight',invert:'Invert 0/1',color:'Color',opacity:'Opacity'};
 const show=(field,v)=>v===undefined||v===null?'unset':field==='visible'||field==='invert'?(v?'On':'Off'):field==='opacity'?v+'%':field==='mode'?String(v)[0].toUpperCase()+String(v).slice(1):String(v);

 async function start(){
  try{const s=await api('GET','/api/assistant/status');enabled=!!s.enabled;host.intro(enabled?(s.mode==='fixture'?'Test mode: requests are read as JSON intents, not by a model.':''):'The AI assistant is not configured on this server. All map tools work without it.');}
  catch{enabled=false;host.intro('The assistant is unavailable right now. All map tools work without it.');}
  let saved=null;try{saved=sessionStorage.getItem(TURN_KEY);}catch{}
  // A reload during a turn reconnects to it; the server kept working.
  if(saved){turn={id:saved,request:'',answered:new Set(),applying:false};note('Reconnected to the assistant request in progress.');poll();}
 }
 function note(text){const p=node('p',text,'assistant-plan-status');p.setAttribute('role','status');box.append(p);scroll();return p;}
 function progress(text){if(!turn)return;if(!turn.line){turn.line=node('section',null,'assistant-review assistant-progress');turn.lineText=node('p','','assistant-plan-status');turn.lineText.setAttribute('role','status');
   turn.line.append(turn.lineText,node('div',null,'assistant-review-actions'));turn.line.lastChild.append(button('Cancel request',cancel));box.append(turn.line);scroll();}
  turn.lineText.textContent=text;}

 async function send(text){
  text=text.trim();if(!text)return;
  if(!enabled){host.message(text,true);host.message('The AI assistant is not configured on this server. Use the map controls instead.');return;}
  // A new request retires a plan still awaiting review; work already approved is never interrupted this way.
  if(turn&&review?.turn===turn){const old=review;review=null;old.controls.replaceChildren();old.status.textContent='Replaced by a new request. Nothing was changed.';await cancel();await waitIdle();}
  if(turn){host.message('The assistant is still working on the previous request. Wait for it, or cancel it first.');return;}
  host.message(text,true);
  turn={id:null,request:text,answered:new Set(),applying:false};progress('Reading the map…');
  try{
   const workspace_id=await host.ensureWorkspace();
   const started=await api('POST','/api/assistant/turns',{workspace_id,request:text,history,...host.context()});
   turn.id=started.turn_id;try{sessionStorage.setItem(TURN_KEY,turn.id);}catch{}
   poll();
  }catch(error){end();host.message(error.message||'The request could not be sent.');}
 }
 async function poll(){
  const mine=turn;
  while(turn===mine){
   let t;
   try{t=await api('GET',`/api/assistant/turns/${mine.id}`);mine.offline=false;}
   catch(error){if(error.status===404){end();host.message('The assistant request is no longer available. Check the map before asking again.');return;}
    if(!mine.offline){mine.offline=true;progress('Connection interrupted. Reconnecting; the request keeps running on the server…');}await sleep(1500);continue;}
   if(turn!==mine)return;
   if(t.state==='finished'){await finish(t.result);return;}
   if(t.job_id&&t.job_id!==mine.job){mine.job=t.job_id;host.trackJob(t.job_id,cancel,t.job_kind);}
   // Several view changes can follow one another; each wait is answered once.
   if(t.waiting_for!=='compare_view')mine.answered.delete('view');
   if(t.waiting_for==='review'&&!mine.answered.has('review:'+t.review.review_id))showReview(t.review);
   else if(t.waiting_for==='compare_view'&&!mine.answered.has('view'))applyView(t.compare_view);
   else if(t.waiting_for==='run_confirmation'&&!mine.answered.has('confirm'))showConfirmation(t.run_confirmation);
   else if(t.waiting_for==='display'&&!mine.answered.has('display:'+t.display.run_id))acknowledge(t.display.run_id);
   else if(!t.waiting_for)progress(t.cancel_requested?'Cancelling…':t.activity+'…');
   await sleep(t.waiting_for?800:400);
  }
 }

 const STEP_TITLES={threshold:'Threshold',buffer:'Buffer',rasterize:'100 m grid'};
 function describe(c){
  // Preparation steps make new layers in Prepared layers; the source is never changed.
  if(STEP_TITLES[c.operation])return [`${STEP_TITLES[c.operation]}${c.input==='previous step'?' (on the previous step)':` on ${c.input_name||c.input}`}`,
   c.label+(c.automatic?' · added automatically so the features can be used in overlay':'')];
  if(c.operation==='set_source')return [`${c.name} · Layer`,'Switches to the layer prepared again; name, mode, weight, inversion and color stay. The previous layer stays in Prepared layers'];
  if(c.operation==='add_layer')return [`Add ${c.name||c.dataset_id}`,`New ${c.after.mode} layer; existing layers stay as they are`];
  if(c.operation==='set_scope')return ['Analysis area',`${host.scopeLabel(c.before)} → ${host.scopeLabel(c.after)}`];
  if(c.operation==='run_overlay')return ['Run overlay',`Saved version ${c.version}; you confirm the run separately${c.show_result?' and the result is shown on the map':''}`];
  const field=Object.keys(c.after)[0];return [`${c.name} · ${LABELS[field]||field}`,`${show(field,c.before[field])} → ${show(field,c.after[field])}`];
 }
 function showReview(r){
  turn.answered.add('review:'+r.review_id);if(turn.line)turn.line.hidden=true;
  const card=node('section',null,'assistant-review');card.setAttribute('aria-label','Operation plan');
  card.append(node('strong','Review changes'));const dl=node('dl');
  for(const c of r.changes){const [k,v]=describe(c);dl.append(node('dt',k),node('dd',v));}
  card.append(dl);
  if(r.changes.some(c=>c.after?.visible===false))card.append(node('small','Hidden layers do not participate in the next overlay. Mode and weight stay unchanged.'));
  if(r.changes.some(c=>STEP_TITLES[c.operation]))card.append(node('small','Each step runs as a job you can follow and cancel in the task card. Its layer stays in Prepared layers even if a later step fails.'));
  const status=node('p','Nothing changes until you approve.','assistant-plan-status');status.setAttribute('role','status');
  const controls=node('div',null,'assistant-review-actions'),mine=turn,writes=r.changes.some(c=>c.operation!=='run_overlay');
  const plan={card,status,controls,signature:host.signature(),stale:false,turn:mine};
  const decide=async decision=>{
   // A stale plan can still be rejected; only approval needs a current plan.
   if(review!==plan||turn!==mine||plan.stale&&decision==='approve')return;
   // Consume the approval before any await so a double click cannot answer twice.
   review=null;controls.replaceChildren();status.textContent=decision==='approve'?'Approved. Applying…':'Rejected. Nothing was changed.';
   try{
    if(decision==='approve'&&writes){await host.ensureWorkspace();host.beginApply();mine.applying=true;}
    await api('POST',`/api/assistant/turns/${mine.id}/review`,{review_id:r.review_id,digest:r.digest,decision});
   }catch(error){status.textContent='Your answer could not be delivered: '+error.message;}
   if(turn===mine&&turn.line)turn.line.hidden=false;
  };
  plan.approve=button('Apply changes',()=>decide('approve'),'primary');
  plan.refresh=button('Review updated plan',async()=>{if(review!==plan)return;review=null;const text=mine.request;await cancel();await waitIdle();send(text);});plan.refresh.hidden=true;
  controls.append(plan.approve,button('Reject',()=>decide('reject')),plan.refresh);
  card.append(status,controls);box.append(card);review=plan;scroll();plan.approve.focus();
 }
 function changed(){
  // A manual edit after the plan was made: the server would refuse it anyway; say so before the click.
  if(review&&!review.stale&&review.signature!==host.signature()){review.stale=true;review.approve.disabled=true;review.status.textContent='The map changed after this plan was made. Review an updated plan before applying.';review.refresh.hidden=false;}
 }
 function showConfirmation(args){
  turn.answered.add('confirm');if(turn.line)turn.line.hidden=true;
  const card=node('section',null,'assistant-review');card.setAttribute('aria-label','Run confirmation');
  card.append(node('strong','Run this overlay?'));const dl=node('dl');
  dl.append(node('dt','Analysis area'),node('dd',host.scopeLabel(args.scope)));
  for(const l of args.inputs)dl.append(node('dt',l.name),node('dd',l.mode==='add'?`Add · weight ${l.weight}${l.invert?' · inverted':''}`:`Exclude${l.invert?' · inverted':''}`));
  const status=node('p','The run starts only after you confirm.','assistant-plan-status'),controls=node('div',null,'assistant-review-actions'),mine=turn;
  let answered=false;
  const answer=async approved=>{if(answered||turn!==mine)return;answered=true;controls.replaceChildren();status.textContent=approved?'Confirmed. Starting the run…':'Not run.';
   try{await api('POST',`/api/assistant/turns/${mine.id}/confirm`,{approved});}catch(error){status.textContent='Your answer could not be delivered: '+error.message;}
   if(turn===mine&&turn.line)turn.line.hidden=false;};
  controls.append(button('Confirm run',()=>answer(true),'primary'),button('Not now',()=>answer(false)));
  card.append(dl,status,controls);box.append(card);scroll();
 }
 async function acknowledge(run_id){
  const mine=turn;mine.answered.add('display:'+run_id);
  let shown=false;try{shown=await host.showRun(run_id);}catch{}
  try{await api('POST',`/api/assistant/turns/${mine.id}/display`,{run_id,shown});}catch{}
 }
 async function applyView(args){
  const mine=turn;mine.answered.add('view');
  let ack={applied:false};try{ack=await host.compareView(args);}catch{}
  try{await api('POST',`/api/assistant/turns/${mine.id}/compare_view`,ack);}catch{}
 }
 async function finish(result){
  const mine=turn,e=result.explanation||{};
  if(mine.applying)await host.endApply();
  end();
  const card=node('section',null,'assistant-review assistant-result');card.setAttribute('aria-label','Assistant result');
  card.append(node('p',e.summary||'The request finished.'));
  if(e.next_steps?.length){card.append(node('strong','Next steps'));const ul=node('ul');e.next_steps.forEach(s=>ul.append(node('li',s)));card.append(ul);}
  box.append(card);scroll();
  // Follow-up answers to a question keep the conversation; anything else starts fresh.
  if(['needs_clarification','ambiguous'].includes(result.status)){history=[...history,{role:'user',text:mine.request},{role:'assistant',text:e.summary}].slice(-8);}
  else history=[];
 }
 function end(){if(turn?.line)turn.line.remove();turn=null;review=null;try{sessionStorage.removeItem(TURN_KEY);}catch{}}
 async function cancel(){const mine=turn;if(!mine?.id)return;progress('Cancelling…');try{await api('POST',`/api/assistant/turns/${mine.id}/cancel`);}catch(error){toast('Cancellation could not be sent: '+error.message);}}
 async function waitIdle(){for(let i=0;i<100&&turn;i++)await sleep(100);}
 start();
 return {send,workspaceChanged:changed,get busy(){return !!turn;}};
}};
