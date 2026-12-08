// Assistant panel end to end: working-tree frontend, real API in fixture mode (requests are intent JSON,
// no model), real drafts, scenarios and one small overlay. Creates one test scenario and removes it.
// Start the API with: ASSISTANT_INTERPRETER=fixture docker compose up -d api
const {chromium}=require('playwright'),assert=require('node:assert/strict');
const {liveStatus,livePage}=require('../evals/assistant/v2/extension-harness.cjs');
const API=process.env.ASSISTANT_API||'http://127.0.0.1:8000';
const intent=(...actions)=>JSON.stringify({actions});
const ROADS='Primary and Secondary Roads',MASK='Primary and Secondary Roads · Buffer 100 m · 100 m grid';
(async()=>{
 const unavailable=await liveStatus();if(unavailable){console.error('SKIP: '+unavailable);process.exitCode=2;return;}
 const browser=await chromium.launch({headless:true,...(process.env.BROWSER_CHANNEL?{channel:process.env.BROWSER_CHANNEL}:{})});
 let scenarioId=null;const runs=[];
 try{
  const calls=[],errors=[],page=await livePage(browser,calls,errors);
  const send=async text=>{await page.locator('#chatInput').fill(text);await page.locator('#chatInput').press('Enter');};
  const results=page.locator('.assistant-result');
  const finished=async()=>{const n=await results.count();await page.waitForFunction(k=>document.querySelectorAll('.assistant-result').length>k&&!assistantUI.busy,n,{timeout:120000});return results.last().innerText();};
  const apply=()=>page.getByRole('button',{name:'Apply changes',exact:true}).last();
  const layer=name=>page.evaluate(n=>structuredClone(state.layers.find(l=>l.name===n)),name);
  await page.evaluate(([roads,mask])=>{const by=new Map([...catalog.values()].map(l=>[l.name,l]));
   Scenarios.startDraft('Assistant UI check',[{...instance(by.get(roads)),color:PALETTE[0]},{...instance(by.get(mask),'add'),color:PALETTE[1]}]);render();},[ROADS,MASK]);

  // Approve: the server writes the draft; the page adopts it as one undo step.
  let undoDepth=await page.evaluate(()=>past.length);
  await send(intent({kind:'set_scope',scope_kind:'county',areas:['Dane']},{kind:'modify_layer',instance:ROADS,changes:{visible:false}}));
  await apply().waitFor();assert.equal((await layer(ROADS)).visible,true,'no change before approval');
  await apply().click();let text=await finished();
  assert.match(text,/Done: .*Dane County.*Primary and Secondary Roads visibility: shown → hidden/);
  assert.equal((await layer(ROADS)).visible,false);assert.deepEqual(await page.evaluate(()=>state.scope),{kind:'county',ids:['55025']});
  assert.equal(await page.evaluate(()=>past.length),undoDepth+1,'one undo step for the whole plan');
  await page.locator('#undo').click();assert.equal((await layer(ROADS)).visible,true);
  await page.locator('#redo').click();assert.equal((await layer(ROADS)).visible,false);

  // Reject: nothing changes.
  await send(intent({kind:'modify_layer',instance:MASK,changes:{weight:3}}));await apply().waitFor();
  await page.getByRole('button',{name:'Reject',exact:true}).last().click();text=await finished();
  assert.match(text,/rejected the plan/);assert.equal((await layer(MASK)).weight,1);

  // Runs need a saved scenario, and the assistant never saves on its own.
  await send(intent({kind:'run',show_result:true}));text=await finished();assert.match(text,/Save or select a scenario/);
  await page.locator('#save').click();await page.waitForFunction(()=>scenario?.id&&!dirty());
  scenarioId=await page.evaluate(()=>scenario.id);
  await page.locator('#layers [data-field=enabled]').first().check();
  await send(intent({kind:'run',show_result:true}));text=await finished();assert.match(text,/unsaved changes/);
  await page.locator('#undo').click();await page.waitForFunction(()=>!dirty());

  // A full overlay: review, separate Run confirmation, progress, then the result on the map.
  await send(intent({kind:'run',show_result:true}));await apply().waitFor();await apply().click();
  await page.locator('[aria-label="Run confirmation"]').getByRole('button',{name:'Confirm run',exact:true}).click();
  await page.locator('#activityPanel').waitFor({state:'visible'});
  text=await finished();
  const shown=await page.evaluate(()=>result?.run?.run_id);if(shown)runs.push(shown);
  assert.match(text,new RegExp(`Overlay run ${shown} completed and is shown on the map`));
  assert.match(text,/project's PostGIS datasets/);
  assert.deepEqual(errors,[]);

  // Without a configured assistant the panel says so and sends nothing.
  const offCalls=[],off=await livePage(browser,offCalls,errors);
  await off.route('**/api/assistant/status',route=>route.fulfill({json:{enabled:false}}));await off.reload();
  await off.waitForFunction(()=>typeof assistantUI!=='undefined'&&catalog.size>0);
  await off.locator('#chatInput').fill('Hide Open Water');await off.locator('#chatInput').press('Enter');
  await off.getByText('not configured on this server').first().waitFor();
  assert.equal(offCalls.filter(c=>c.includes('/assistant/turns')).length,0);
  await off.unrouteAll({behavior:'ignoreErrors'});await off.close();await page.unrouteAll({behavior:'ignoreErrors'});
  console.log('PASS: approve and adopt as one undo step, reject, no-scenario and unsaved-change stops, confirmed overlay shown on the map, disabled assistant.');
 }finally{
  for(const id of runs)await fetch(`${API}/api/runs/${id}`,{method:'DELETE'}).catch(()=>{});
  if(scenarioId)await fetch(`${API}/api/scenarios/${scenarioId}`,{method:'DELETE'}).catch(()=>{});
  await browser.close();
 }
})().catch(e=>{console.error(e);process.exitCode=1;});
