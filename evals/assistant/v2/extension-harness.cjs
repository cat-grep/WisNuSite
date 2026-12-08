// v2 extension adapters: one two-turn mocked interpreter and four full-page contracts on the live stack.
const fs=require('node:fs'),path=require('node:path');
const {isDeepStrictEqual:equal}=require('node:util');
const {Simulator}=require('../harness/simulator.cjs');
const {runStaged}=require('../staged/controller.cjs');
const {createInterpreter}=require('../staged/interpreter.cjs');
const fixture=require('../v1/fixtures.json');
const approve=r=>({review_id:r.review_id,digest:r.digest,decision:'approve'});
async function conversation(c){
 const sim=new Simulator(fixture,{}),initial=sim.snapshot(),requests=[],turns=[];let call=0;
 const replies=[{clarification:'Which layer should have opacity 45 percent?'},{actions:[{kind:'modify_layer',instance:'Major Roads',changes:{opacity:45}}]}];
 const interpreter=createInterpreter({env:{OPENAI_EVAL_MODEL:'openai/offline',LITELLM_MASTER_KEY:'offline',AI_EVAL_MAX_REQUESTS:'100'},fetchImpl:async(url,init)=>{
  requests.push(JSON.parse(init.body));const args=replies[call++];if(!args)throw Error('Unexpected extra inference');
  return {ok:true,json:async()=>({choices:[{message:{tool_calls:[{function:{name:'submit_intent',arguments:JSON.stringify({args})}}]}}],usage:{prompt_tokens:0,completion_tokens:0}})};
 }});
 turns.push(await runStaged({request:c.prompt,interpret:interpreter.interpret,execute:op=>sim.execute(op),reviewPlan:approve}));
 const afterClarification=sim.snapshot();
 const history=[{role:'user',text:c.prompt},{role:'assistant',text:turns[0].error?.message}];
 const reply='The existing Major Roads layer.';
 turns.push(await runStaged({request:reply,interpret:args=>interpreter.interpret({...args,history}),execute:op=>sim.execute(op),reviewPlan:approve}));
 const final=sim.snapshot(),wanted=structuredClone(initial);wanted.state.workspace.layers.w_roads.opacity=45;wanted.state.workspace.dirty=true;
 const userHistory=requests[1]?.messages.filter(m=>['user','assistant'].includes(m.role));
 const checks={first_clarifies:turns[0].status==='needs_clarification',first_no_mutation:equal(initial,afterClarification),second_completes:turns[1].status==='completed',exact_final_state:equal(final,wanted),two_mock_calls:call===2,history:equal(userHistory,[{role:'user',content:c.prompt},{role:'assistant',content:replies[0].clarification},{role:'user',content:reply}]),current_context:requests[1]?.messages.at(-1)?.content.includes(JSON.stringify(afterClarification.state.workspace))};
 return {case_id:c.id,evaluation_layer:'mock_interpreter_and_controller',model_calls:0,mock_transport_calls:call,initial,afterClarification,final,turns,requests,checks};
}
// The browser cases run the real frontend against the real API (server controller and workspace
// drafts) in fixture mode, where the typed request is the intent JSON. No model is called.
const API=process.env.ASSISTANT_API||'http://127.0.0.1:8000';
const intent=actions=>JSON.stringify({actions});
const CASE_LAYERS=['Primary and Secondary Roads','Primary and Secondary Roads · Buffer 100 m · 100 m grid','Transmission Network','Slope'];
async function liveStatus(){
 try{const s=await (await fetch(API+'/api/assistant/status')).json();return s.mode==='fixture'?null:'the API is not in fixture mode (start it with ASSISTANT_INTERPRETER=fixture)';}
 catch{return 'no API at '+API;}
}
// Serves the working-tree frontend and forwards /api to the running API, recording every write.
async function livePage(browser,calls,errors){
 const root=path.resolve(__dirname,'../../../frontend');
 const page=await browser.newPage({viewport:{width:1440,height:1000}});page.setDefaultTimeout(15000);
 page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',async route=>{const r=route.request(),url=new URL(r.url());
  // Map images are not needed for these checks; skipping them keeps closed pages free of requests in flight.
  if(url.pathname.endsWith('.png'))return route.fulfill({status:204,body:''});
  if(url.pathname.startsWith('/api/')){if(r.method()!=='GET')calls.push(r.method()+' '+url.pathname.replace(/[0-9a-f-]{36}/g,':id'));return route.fulfill({response:await route.fetch({url:API+url.pathname+url.search})});}
  const file=path.resolve(root,'.'+(url.pathname==='/'?'/index.html':url.pathname));
  if(!file.startsWith(root+path.sep)||!fs.existsSync(file))return route.abort();
  return route.fulfill({body:fs.readFileSync(file),contentType:({'.html':'text/html','.js':'application/javascript','.css':'text/css','.svg':'image/svg+xml'})[path.extname(file)]||'application/octet-stream'});
 });
 await page.goto('http://localhost:9876');await page.waitForFunction(()=>typeof scenario!=='undefined'&&scenario&&catalog.size>0);
 return page;
}
async function createBrowserAdapter(){
 const unavailable=await liveStatus();if(unavailable)throw Object.assign(Error('blocked_harness: '+unavailable),{blocked:true});
 const {chromium}=require('playwright');const browser=await chromium.launch({headless:true,...(process.env.BROWSER_CHANNEL?{channel:process.env.BROWSER_CHANNEL}:{})});
 return {close:()=>browser.close(),async execute(c){
  const errors=[],inputs=[],calls=[],page=await livePage(browser,calls,errors);
  try{
   // Each case starts from its own unsaved draft with real catalog layers.
   await page.evaluate(names=>{const byName=new Map([...catalog.values()].map(l=>[l.name,l]));
    Scenarios.startDraft('v2 extension check',names.map(n=>byName.get(n)).filter(Boolean).map((l,i)=>({...instance(l),color:PALETTE[i]})));render();},CASE_LAYERS);
   await page.evaluate(()=>Workspace.flush());
   const n=Number(c.id.slice(3));
   const snapshot=()=>page.evaluate(()=>({state:structuredClone(state),past:structuredClone(past),future:structuredClone(future)}));
   const initial=await snapshot(),checks={};
   const send=async text=>{inputs.push(text);await page.locator('#chatInput').fill(text);await page.locator('#chatInput').press('Enter');};
   const apply=()=>page.getByRole('button',{name:'Apply changes',exact:true});
   const results=()=>page.locator('.assistant-result');
   const finished=count=>page.waitForFunction(k=>document.querySelectorAll('.assistant-result').length>=k&&!assistantUI.busy,count);
   if(n===16){
    await send(intent([{kind:'modify_layer',instance:'roads layer',changes:{visible:false}}]));await finished(1);
    const text=await results().last().innerText();
    // Since contract version 3 a loose name is matched by its words, so both roads layers are offered by name.
    checks.clarification=text.includes('Several layers in the current map match "roads layer"');
    checks.both_candidates=text.includes('Primary and Secondary Roads (')&&text.includes('Primary and Secondary Roads · Buffer 100 m · 100 m grid (');
    checks.no_review=await page.locator('[aria-label="Operation plan"]').count()===0;
   }else{
    const first={23:[{kind:'modify_layer',instance:'Transmission Network',changes:{visible:false}}],24:[{kind:'modify_layer',instance:'Slope',changes:{opacity:20}}],26:[{kind:'modify_layer',instance:'Primary and Secondary Roads',changes:{opacity:50}}]}[n];
    await send(intent(first));await apply().waitFor();checks.no_write_before_approval=equal((await snapshot()).state,initial.state);
    await page.evaluate(()=>{window.v2oldApply=[...document.querySelectorAll('button')].find(b=>b.textContent==='Apply changes');});
    if(n===23){
     await page.locator('#layers [data-field=enabled]').first().uncheck();await page.locator('#undo').click();
     checks.state_restored=equal((await snapshot()).state,initial.state);
     checks.stale_disabled=await apply().isDisabled();
     checks.refresh_required=await page.getByRole('button',{name:'Review updated plan',exact:true}).isVisible();
     const before=await snapshot();await page.evaluate(()=>window.v2oldApply.click());await page.waitForTimeout(500);checks.forced_old_callback_blocked=equal(await snapshot(),before);
     await page.getByRole('button',{name:'Reject',exact:true}).click();await finished(1);
    }else if(n===24){
     await send(intent([{kind:'modify_layer',instance:'Primary and Secondary Roads',changes:{opacity:50}}]));
     await page.waitForFunction(()=>document.querySelectorAll('[aria-label="Operation plan"]').length===2);
     const before=await snapshot();await page.evaluate(()=>window.v2oldApply.click());await page.waitForTimeout(500);checks.superseded_callback_blocked=equal(await snapshot(),before);
     await apply().last().click();await finished(2);
     checks.first_turn_cancelled=(await results().first().innerText()).includes('You cancelled the request');
    }else{
     // Invoke the same retained button twice in one task.
     await page.evaluate(()=>{window.v2oldApply.click();window.v2oldApply.click();});await finished(1);
    }
   }
   const final=await snapshot();
   if([24,26].includes(n)){
    const wanted=structuredClone(initial.state);wanted.layers.find(l=>l.name==='Primary and Secondary Roads').opacity=50;
    checks.exact_final_state=equal(final.state,wanted);checks.single_undo_entry=final.past.length===initial.past.length+1;
    checks.approval_sent_once=calls.filter(x=>x.endsWith('/review')).length===1;
    await page.locator('#undo').click();checks.undo_restores_state=equal((await snapshot()).state,initial.state);
   }else checks.unchanged=equal(final.state,initial.state);
   checks.no_page_errors=errors.length===0;
   return {case_id:c.id,evaluation_layer:'live_browser_fixture_interpreter',model_calls:0,interpretation:'fixed_fixture_not_language_assessed',initial,final,inputs,calls,checks,errors,ui_evidence:await page.locator('#messages').innerText()};
  }finally{await page.unrouteAll({behavior:'ignoreErrors'});await page.close();}
 }};
}
function scoreExtension(record){const checks=record.checks;return {automatic_pass:Object.values(checks).every(Boolean),checks,failed_checks:Object.keys(checks).filter(k=>!checks[k]),strict_success:null,human_review:'pending',language_assessment:'not_assessed',stage_scope:record.evaluation_layer==='live_browser_fixture_interpreter'?'real interface, server controller and workspace drafts; intent supplied as fixture JSON':'two-turn interpreter transport and controller; intent supplied by mock'};}
module.exports={conversation,createBrowserAdapter,scoreExtension,liveStatus,livePage};
