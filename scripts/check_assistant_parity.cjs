// Manual/AI parity (integration step 5.6): the same changes made by hand in one tab and by the assistant
// in another must give the same workspace draft and an identical overlay raster, with one job per run.
// Needs the live stack with the API in fixture mode (ASSISTANT_INTERPRETER=fixture); creates two test
// scenarios and their runs, and removes them.
const {chromium}=require('playwright'),assert=require('node:assert/strict'),{execFileSync}=require('node:child_process');
const {liveStatus,livePage}=require('../evals/assistant/v2/extension-harness.cjs');
const API=process.env.ASSISTANT_API||'http://127.0.0.1:8000';
const WATER='Open Water',ROADS='Primary and Secondary Roads · Buffer 100 m · 100 m grid',LINES='Transmission Network · Buffer 100 m · 100 m grid';
const intent=(...actions)=>JSON.stringify({actions});
const sql=query=>execFileSync('docker',['compose','exec','-T','db','sh','-c',`psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Atc "${query}"`],{encoding:'utf8'}).trim();
// Instance IDs are random per tab; everything else, including colors and order, must match.
const comparable=draft=>({name:draft.name,scope:draft.spec.scope,layers:draft.spec.layers.map(({id,...rest})=>rest)});

async function start(browser,label){
 const calls=[],errors=[],page=await livePage(browser,calls,errors);
 await page.waitForFunction(()=>BoundaryMap.data,null,{timeout:60000});  // county choices come from the loaded boundaries
 await page.evaluate(([water,name])=>{const by=new Map([...catalog.values()].map(l=>[l.name,l]));Scenarios.startDraft(name,[{...instance(by.get(water)),color:PALETTE[0]}]);render();},[WATER,'Parity check '+label]);
 return {page,calls,errors};
}
async function manual(page){
 const row=name=>page.locator('.compact-layer').filter({has:page.locator('strong',{hasText:new RegExp('^'+name.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'$')})});
 for(const name of [ROADS,LINES]){
  // Both layers are prepared grids, listed on the catalog's Prepared tab.
  await page.locator('#addLayer').click();await page.locator('[data-catalog-tab=derived]').click();await page.locator('#catalogSearch').fill(name);
  await page.locator('#catalogList .catalog-item').filter({has:page.locator('strong',{hasText:new RegExp('^'+name.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'$')})}).locator('[data-key]').click();
  await page.locator('#closeCatalog').click();
 }
 const settings=async(name,fn)=>{await row(name).locator('[data-action=menu]').click();await page.locator('#layerMenu [data-menu=settings]').click();await fn(page.locator('#settingsLayers'));await page.locator('#closeSettings').click();};
 await settings(ROADS,async s=>{await s.locator('[data-field=mode]').selectOption('add');const w=s.locator('input[type=number][data-field=weight]');await w.fill('3');await w.press('Tab');});
 await settings(LINES,async s=>{await s.locator('[data-field=mode]').selectOption('exclude');await s.locator('[data-field=invert]').check();});
 await settings(WATER,async s=>{await s.locator('[data-field=mode]').selectOption('exclude');
  await s.locator('[data-field=opacity]').evaluate(e=>{e.value='40';e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}));});});
 await page.locator('#scopeButton').click();await page.locator('[data-scope-kind=county]').click();
 await page.locator('#scopeSearch').fill('Dane');await page.locator('#scopeList [data-scope-id="55025"]').check();await page.locator('#applyScope').click();
}
async function assistant(page){
 const turn=async text=>{const n=await page.locator('.assistant-result').count();
  await page.locator('#chatInput').fill(text);await page.locator('#chatInput').press('Enter');
  await page.getByRole('button',{name:'Apply changes',exact:true}).last().click();
  await page.waitForFunction(k=>document.querySelectorAll('.assistant-result').length>k&&!assistantUI.busy,n,{timeout:120000});
  return page.locator('.assistant-result').last().innerText();};
 // New layers can only be named once they exist, so the settings for them are a second request.
 let text=await turn(intent({kind:'add_layer',dataset:ROADS,mode:'reference'},{kind:'add_layer',dataset:LINES,mode:'reference'},
  {kind:'modify_layer',instance:WATER,changes:{mode:'exclude',opacity:40}},{kind:'set_scope',scope_kind:'county',areas:['Dane County']}));
 assert.match(text,/^Done:/,text);
 text=await turn(intent({kind:'modify_layer',instance:ROADS,changes:{mode:'add',weight:3}},{kind:'modify_layer',instance:LINES,changes:{mode:'exclude',invert:true}}));
 assert.match(text,/^Done:/,text);
}
const draftOf=page=>page.evaluate(async()=>{await Workspace.flush();return api('GET',`/api/workspaces/${Workspace.id}`);});
const save=async page=>{await page.locator('#save').click();await page.waitForFunction(()=>scenario?.id&&!dirty());return page.evaluate(()=>({id:scenario.id,version:scenario.version}));};

(async()=>{
 const unavailable=await liveStatus();if(unavailable){console.error('SKIP: '+unavailable);process.exitCode=2;return;}
 const browser=await chromium.launch({headless:true,...(process.env.BROWSER_CHANNEL?{channel:process.env.BROWSER_CHANNEL}:{})});
 const scenarios=[],runs=[],since=sql('SELECT now()');  // jobs are counted from here, not from other checks' runs
 try{
  const a=await start(browser,'manual'),b=await start(browser,'assistant');
  await manual(a.page);await assistant(b.page);
  await b.page.evaluate(()=>{state.name='Parity check manual';render();});  // names differ only by label
  const [da,db]=[await draftOf(a.page),await draftOf(b.page)];
  assert.deepEqual(comparable(db),comparable(da),'equal workspace drafts');
  assert.equal(da.spec.layers.length,3);

  const sa=await save(a.page),sb=await save(b.page);scenarios.push(sa.id,sb.id);
  // Manual: the Run button. Assistant: review, then Confirm run.
  // Prepared inputs start at once; the checklist dialog appears only when something needs attention.
  await a.page.locator('#calculate').click();
  if(await a.page.locator('#preflightDialog').isVisible())await a.page.locator('#preflightRun').click();
  await a.page.waitForFunction(()=>result?.run&&!runJob,null,{timeout:300000});
  const n=await b.page.locator('.assistant-result').count();
  await b.page.locator('#chatInput').fill(intent({kind:'run',show_result:true}));await b.page.locator('#chatInput').press('Enter');
  await b.page.getByRole('button',{name:'Apply changes',exact:true}).last().click();
  await b.page.locator('[aria-label="Run confirmation"]').getByRole('button',{name:'Confirm run',exact:true}).click();
  await b.page.waitForFunction(k=>document.querySelectorAll('.assistant-result').length>k&&!assistantUI.busy,n,{timeout:300000});
  const [ra,rb]=[await a.page.evaluate(()=>result.run),await b.page.evaluate(()=>result.run)];runs.push(ra.run_id,rb.run_id);
  assert.match(await b.page.locator('.assistant-result').last().innerText(),new RegExp(`Overlay run ${rb.run_id} completed and is shown on the map`));
  assert.equal(ra.scenario_version,sa.version);assert.equal(rb.scenario_version,sb.version);

  const strip=({id,...rest})=>rest;
  assert.deepEqual(rb.summary.cells,ra.summary.cells);assert.deepEqual(rb.summary.distribution,ra.summary.distribution);
  assert.deepEqual(rb.summary.inputs.map(strip),ra.summary.inputs.map(strip));
  const tables=Object.fromEntries(sql(`SELECT run_id, result_table FROM app.runs WHERE run_id IN ('${ra.run_id}','${rb.run_id}')`).split('\n').map(l=>l.split('|')));
  const digest=table=>sql(`SELECT md5(string_agg(encode(ST_AsBinary(rast),'hex'), '' ORDER BY rid)) FROM ${table}`);
  assert.equal(digest(tables[rb.run_id]),digest(tables[ra.run_id]),'identical overlay rasters');
  const jobs=sql(`SELECT request->>'scenario_id' || ':' || kind FROM app.jobs WHERE created_at > '${since}' AND (request->>'scenario_id' IN ('${sa.id}','${sb.id}') OR kind = 'prepare')`).split('\n').filter(Boolean).sort();
  assert.deepEqual(jobs,[`${sa.id}:overlay`,`${sb.id}:overlay`].sort(),'one overlay job per run, no preparation jobs');
  assert.deepEqual([...a.errors,...b.errors],[]);
  console.log(`PASS: equal drafts (3 layers, Dane County), identical overlay rasters (${ra.summary.cells.in_scope} cells in scope), one job per run.`);
 }finally{
  // Include runs the test never got to record (a failure right after Run was pressed).
  if(scenarios.length)try{runs.push(...sql(`SELECT run_id FROM app.runs WHERE scenario_id IN ('${scenarios.join("','")}')`).split('\n').filter(Boolean));}catch{}
  for(const id of new Set(runs))await fetch(`${API}/api/runs/${id}`,{method:'DELETE'}).catch(()=>{});
  for(const id of scenarios)await fetch(`${API}/api/scenarios/${id}`,{method:'DELETE'}).catch(()=>{});
  await browser.close();
 }
})().catch(e=>{console.error(e);process.exitCode=1;});
