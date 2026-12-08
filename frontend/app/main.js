// Start: connect the assistant panel, load the catalog and the scenario, then draw.
function message(text,user=false){const div=document.createElement('div');div.className=user?'user-message':'assistant-message';div.textContent=text;div.style.marginTop='14px';$('messages').append(div);$('messages').scrollTop=$('messages').scrollHeight;}
assistantUI=AssistantPanel.mount({
 message,scopeLabel:Scope.label,
 intro:text=>{$('assistantNote').textContent=text;$('assistantNote').hidden=!text;},
 signature:()=>JSON.stringify(Workspace.body()),
 ensureWorkspace:Workspace.flush,
 beginApply(){applying=true;document.body.classList.add('assistant-applying');},
 endApply:Workspace.adopt,
 trackJob:(jobId,cancel,kind)=>kind==='prepare'?Activity.track(jobId,'Prepare layer (assistant)',cancel,'The step finished. The assistant is checking the prepared layer.')
  :Activity.track(jobId,'Run analysis (assistant)',cancel),
 // The server counts a run as shown only after this acknowledgement.
 async showRun(runId){result={run:await api('GET',`/api/runs/${runId}`)};resultVisible=true;RunHistory.load();render();return true;},
 // Where the request was typed; on Compare, the two runs compared there (A first).
 context:()=>({page:$('comparePage').hidden?'map':'compare',compare:RunHistory.comparePair().map(r=>r.run_id)}),
 // Compare page selection, view, zoom or report preview; the server counts it only with this acknowledgement.
 async compareView(args){
  const frame=()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
  RunHistory.openView(true);
  if(args.runs){await RunHistory.load();if(!RunHistory.select(args.runs))return {applied:false};}
  if(RunHistory.comparePair().length!==2)return {applied:false};
  if(args.mode)RunHistory.setMode(args.mode);
  // Selecting or switching fits both maps on the next frame; a zoom comes after it.
  await frame();
  if(args.focus&&!await Differences.zoomTo(args.focus.kind,args.focus.geoid))return {applied:false};
  if(args.report)PrintControls.open();
  return {applied:true,runs:RunHistory.comparePair().map(r=>r.run_id),mode:RunHistory.mode};
 }
});
function send(text){assistantUI.send(text);}
$('chatForm').onsubmit=e=>{e.preventDefault();send($('chatInput').value.trim());$('chatInput').value='';};$('chatInput').onkeydown=e=>{if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();$('chatForm').requestSubmit();}};document.querySelectorAll('[data-prompt]').forEach(b=>b.onclick=()=>send(b.dataset.prompt));
Activity.bind();
async function start(){
 BoundaryMap.bind();
 const boundaries=BoundaryMap.load();
 try{await CatalogDialog.load();await Scenarios.load();}
 catch(error){toast('Could not load the workspace: '+error.message,15000);}
 await boundaries;
 render();RunHistory.load();
}
window.addEventListener('boundariesloaded',()=>{if(scenario)render();});
PrintControls.update();
start();
