// Real Run-button lifecycle. Creates only named test scenarios/runs and removes them.
const {chromium}=require('playwright'),assert=require('node:assert/strict');
(async()=>{
 const browser=await chromium.launch({headless:true,...(process.env.BROWSER_CHANNEL?{channel:process.env.BROWSER_CHANNEL}:{})});
 const page=await browser.newPage();let scenarioId;
 const call=async(method,path,data)=>{const r=await page.request.fetch('http://127.0.0.1:8080'+path,{method,data});assert(r.ok(),`${method} ${path}: ${r.status()}`);return r.json();};
 try{
  page.setDefaultTimeout(90000);await page.goto('http://127.0.0.1:8080');await page.waitForFunction(()=>typeof scenario!=='undefined'&&scenario&&state.layers.length>0);
  await page.evaluate(()=>{
   const source=[...catalog.values()].find(l=>l.overlay_ready&&l.geometry_type==='polygon');if(!source)throw new Error('Import a polygon mask for live testing.');
   Scenarios.startDraft('Check activity '+Date.now(),[instance(source,'exclude')]);render();
  });
  await page.locator('#calculate').click();await page.waitForFunction(()=>scenario.id&&Activity.active);scenarioId=await page.evaluate(()=>scenario.id);
  await page.waitForFunction(()=>document.querySelector('#activityStage').textContent==='Overlay');
  await page.locator('#activityCancel').click();await page.waitForFunction(()=>!Activity.active);
  assert(['Cancelled','Completed'].includes(await page.locator('#activityStage').textContent()));
  await page.locator('#calculate').click();await page.waitForFunction(()=>Activity.active);await page.waitForFunction(()=>!Activity.active);
  assert.equal(await page.locator('#activityStage').textContent(),'Completed');
  assert(await page.evaluate(()=>!!result?.run?.run_id));
  console.log('PASS: real Run-button submission, cancellation/late-completion handling, rerun, saved result.');
 }finally{
  if(!scenarioId)scenarioId=await page.evaluate(()=>typeof scenario!=='undefined'?scenario?.id:null).catch(()=>null);
  if(scenarioId){
   for(const run of (await call('GET','/api/runs')).items.filter(r=>r.scenario_id===scenarioId))await call('DELETE',`/api/runs/${run.run_id}`);
   await call('DELETE',`/api/scenarios/${scenarioId}`);
  }
  await browser.close();
 }
})().catch(e=>{console.error(e);process.exit(1);});
