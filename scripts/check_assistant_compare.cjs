// The assistant on the Compare page, end to end in the browser. Needs the API in test mode
// (ASSISTANT_INTERPRETER=fixture docker compose up -d api): each request is the intent JSON, so no model is called.
// Creates two fixture runs (A excludes Open Water; B also excludes Wetlands) and deletes them afterwards.
const {chromium}=require('playwright'),assert=require('node:assert/strict');
const {makeRun,removeScenarios}=require('./fixtures.cjs');
const BASE='http://127.0.0.1:8080';
(async()=>{
 const status=await fetch(BASE+'/api/assistant/status').then(r=>r.json());
 if(status.mode!=='fixture')throw new Error('Start the API in test mode first: ASSISTANT_INTERPRETER=fixture docker compose up -d api');
 const browser=await chromium.launch({headless:true,...(process.env.BROWSER_CHANNEL?{channel:process.env.BROWSER_CHANNEL}:{})});
 const made=[];
 try{
  const a=await makeRun('Assistant compare A',['Open Water']);made.push(a.scenarioId);
  const b=await makeRun('Assistant compare B',['Open Water','Wetlands']);made.push(b.scenarioId);
  const [runA,runB]=await Promise.all([a,b].map(f=>fetch(`${BASE}/api/runs/${f.runId}`).then(r=>r.json())));
  const page=await browser.newPage({viewport:{width:1600,height:1000}}),errors=[];page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(120000);
  await page.goto(BASE);await page.waitForFunction(()=>typeof scenario!=='undefined'&&scenario&&BoundaryMap.data);
  let answers=0;
  const ask=async intent=>{
   await page.locator('#chatInput').fill(JSON.stringify(intent));await page.locator('#chatInput').press('Enter');answers++;
   await page.waitForFunction(n=>document.querySelectorAll('#messages .assistant-result').length>=n,answers);
   return page.locator('#messages .assistant-result').last().textContent();
  };

  // The panel follows the user to Compare and keeps the conversation.
  await page.locator('#compareTab').click();
  assert.equal(await page.locator('#comparePage #chat').count(),1);assert(await page.locator('#chat').isVisible());
  assert.equal(await page.locator('#chatInput').getAttribute('placeholder'),'Ask about the compared runs…');

  // Naming two runs selects them on the page and answers with the same findings as the Differences panel.
  let text=await ask({actions:[{kind:'select_runs',runs:[String(runA.run_number),String(runB.run_number)]},{kind:'compare_runs',focus:'overview'}]});
  assert.deepEqual(await page.evaluate(()=>RunHistory.comparePair().map(r=>r.run_id)),[runA.run_id,runB.run_id]);
  const n=r=>`Run ${String(r.run_number).padStart(2,'0')}`;
  assert(text.startsWith(`Selected A = ${n(runA)} · Assistant compare A and B = ${n(runB)} · Assistant compare B on the Compare page.`),text);
  await page.waitForSelector('.diff-findings li');
  for(const finding of await page.locator('.diff-findings li').allTextContents())assert(text.includes(finding),`chat repeats "${finding}"`);
  assert.equal(await page.locator('#messages .assistant-review:not(.assistant-result):not(.assistant-progress)').count(),0,'no plan review for reading');

  // A view change and a zoom, acknowledged by the page.
  const res=await page.evaluate(()=>RunHistory.view.res);
  text=await ask({actions:[{kind:'set_compare_view',mode:'difference',area:'Dane'}]});
  assert.match(text,/Switched to the Difference view; zoomed both maps to Dane County\./);
  assert.equal(await page.evaluate(()=>RunHistory.mode),'difference');assert(await page.evaluate(r=>RunHistory.view.res<r,res));

  // Questions about areas and why, answered from the engine for the selected pair.
  text=await ask({actions:[{kind:'compare_runs',focus:'areas',order:'losses'}]});
  const areas=await page.evaluate(()=>Differences.areas(RunHistory.comparePair(),'county'));
  const worst=areas.rows.filter(r=>r.geoid).sort((x,y)=>x.change_km2-y.change_km2)[0];
  assert(text.includes(`Largest losses of eligible area by county, B compared with A: ${worst.name}`),text);
  text=await ask({actions:[{kind:'compare_runs',focus:'why',area:'Dane'}]});
  assert.match(text,/In Dane County: eligible area .* mi² in A and .* mi² in B/);assert.match(text,/Newly excluded: .*by Wetlands/);

  // The report opens as a preview for the user to print; a map change is pointed to the Map tab.
  text=await ask({actions:[{kind:'open_comparison_report'}]});
  assert(await page.evaluate(()=>document.querySelector("#printDialog").open));assert.match(text,/print it or save it as a PDF from there/);
  await page.locator('#closePrint').click();
  const revision=await page.evaluate(()=>Workspace.body().revision);
  text=await ask({actions:[{kind:'modify_layer',instance:'Open Water',changes:{visible:false}}]});
  assert.match(text,/Map changes are made on the Map tab/);assert.equal(await page.evaluate(()=>Workspace.body().revision),revision);

  // Collapsing the panel on Compare leaves a button to reopen it; back on the Map it sits in its place again.
  await page.locator('#collapseChat').click();assert(await page.locator('#compareChat').isVisible());
  await page.locator('#compareChat').click();assert(await page.locator('#chat').isVisible());
  await page.locator('#workspaceTab').click();assert.equal(await page.locator('#workspace #chat').count(),1);
  assert.equal(await page.locator('#chatInput').getAttribute('placeholder'),'Describe a change…');
  await page.locator('#compareTab').click();await page.screenshot({path:'data/processed/assistant-compare.png'});
  assert.deepEqual(errors,[]);
  console.log(`Assistant compare check passed: selection, ${answers} answers, Difference view and zoom, report preview, map change refused.`);
 }finally{await browser.close();await removeScenarios(made);}
})().catch(e=>{console.error(e);process.exit(1);});
