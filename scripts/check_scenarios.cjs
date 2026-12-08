// New / Open / Save as copy / Delete and draft-scenario regression checks.
// Creates uniquely named "Check …" scenarios and deletes them again; one statewide overlay run
// is hidden, then deleted permanently.
require('node:fs').mkdirSync('data/processed',{recursive:true});
const {chromium}=require('playwright'),assert=require('node:assert/strict');
const BASE='http://127.0.0.1:8080';
(async()=>{const browser=await chromium.launch({headless:true,...(process.env.BROWSER_CHANNEL?{channel:process.env.BROWSER_CHANNEL}:{})});try{
 const page=await browser.newPage({viewport:{width:1440,height:1000}}),errors=[];
 page.setDefaultTimeout(45000);page.on('pageerror',e=>errors.push(e.message));
 const api=async(method,path,data)=>{const r=await page.request.fetch(BASE+path,{method,data});return {status:r.status(),body:await r.json().catch(()=>null)};};
 const current=()=>page.evaluate(()=>({id:scenario.id,version:scenario.version,name:state.name,layers:state.layers.length,dirty:dirty(),stored:localStorage.getItem('wisnusite-scenario')}));
 const menu=async id=>{await page.locator('#moreActions').click();await page.locator('#'+id).click();};
 const stamp=Date.now().toString(36),rename=async name=>{await page.locator('#scenarioName').fill(name);await page.locator('#scenarioName').press('Enter');};
 const openList=async filter=>{await menu('openScenario');await page.waitForFunction(()=>document.querySelector('#scenarioListStatus').textContent!=='Loading…');await page.locator('#scenarioFilter').fill(filter);};
 const listed=()=>page.locator('#scenarioList .list-main strong').allTextContents();
 // Opening the app starts an unsaved draft with the default context layers, all Reference.
 await page.goto(BASE);await page.waitForSelector('#countyBoundaries path');
 await page.waitForFunction(()=>document.querySelectorAll('.compact-layer').length>0);
 let draft=await current();assert.equal(draft.id,null);assert.equal(draft.stored,null);assert(!draft.dirty);
 assert.deepEqual(await page.evaluate(()=>state.layers.map(l=>[l.name,l.mode])),[['Transmission Network','reference'],['Primary and Secondary Roads','reference'],['Open Water','reference'],['Population Center (density-based)','reference'],['Energy Generation (Power Plants)','reference']]);
 assert.equal(await page.locator('#save').getAttribute('title'),'Not saved yet: Save stores this scenario');
 await page.locator('#moreActions').click();
 assert.deepEqual((await page.locator('#fileMenu button').allTextContents()).map(t=>t.trim()),['New scenario…','Open scenario…','Save as copy…','Export settings (JSON)','Import settings (JSON)']);
 await page.keyboard.press('Escape');
 // The first Save stores the draft as version 1.
 await rename(`Check original ${stamp}`);await page.locator('#save').click();await page.waitForFunction(()=>scenario.id&&!dirty());
 const original=await current();assert.equal(original.version,1);assert.equal(original.stored,original.id);
 // Edits are undoable and keep this browser's scenario remembered.
 await rename(`Check undo ${stamp}`);assert(await page.locator('#undo').isEnabled());assert.equal((await current()).stored,original.id);
 await page.locator('#undo').click();assert.equal((await current()).name,`Check original ${stamp}`);assert(!(await current()).dirty);
 await page.locator('#redo').click();assert.equal((await current()).name,`Check undo ${stamp}`);await page.locator('#undo').click();
 // Save as copy keeps unsaved edits in the copy only; the original stays at its saved version.
 await rename(`Check edited ${stamp}`);assert((await current()).dirty);
 await menu('saveCopy');assert.equal(await page.locator('#scenarioDialogName').inputValue(),`Check edited ${stamp} (copy)`);
 assert.equal(await page.locator('#scenarioDefaultsLabel').isVisible(),false);
 const copyName=`Check copy ${stamp}`;await page.locator('#scenarioDialogName').fill(copyName);await page.locator('#scenarioDialogSubmit').click();
 await page.waitForFunction(name=>state.name===name&&!dirty(),copyName);
 const copy=await current();assert.notEqual(copy.id,original.id);assert.equal(copy.version,1);assert.equal(copy.layers,original.layers);
 const stored=(await api('GET',`/api/scenarios/${original.id}`)).body;
 assert.equal(stored.name,`Check original ${stamp}`);assert.equal(stored.version,original.version);
 assert(await page.locator('#undo').isDisabled(),'a new workspace starts a fresh undo history');
 // Unsaved edits prompt before leaving: Cancel stays, Don't save continues.
 await page.locator('.compact-layer [data-field=enabled]').first().click();assert((await current()).dirty);
 await menu('newScenario');await page.locator('#unsavedDialog').waitFor();
 assert((await page.locator('#unsavedText').textContent()).includes('version 2'));
 await page.locator('#unsavedCancel').click();assert.equal(await page.locator('#scenarioDialog').isVisible(),false);
 assert.equal((await current()).id,copy.id);assert((await current()).dirty);
 await menu('newScenario');await page.locator('#unsavedDiscard').click();await page.locator('#scenarioDialog').waitFor();
 assert(await page.locator('#scenarioDefaultsLabel').isVisible());
 // A new scenario is a draft: nothing is stored until Save or Run overlay.
 const emptyName=`Check empty ${stamp}`;await page.locator('#scenarioDialogName').fill(emptyName);await page.locator('#scenarioDefaults').uncheck();
 await page.locator('#scenarioDialogSubmit').click();await page.waitForFunction(name=>state.name===name,emptyName);
 const empty=await current();assert.equal(empty.id,null);assert.equal(empty.layers,0);assert(!empty.dirty);
 assert.deepEqual(await page.evaluate(()=>state.scope),{kind:'state',ids:['55']});
 assert.equal(await page.locator('.compact-layer').count(),0);
 // Open lists stored scenarios only, filters by name, and reopens the copy without its discarded edit.
 await openList(stamp);assert.deepEqual(await listed(),[copyName,`Check original ${stamp}`]);
 assert.equal(await page.locator('#scenarioList .list-item.current').count(),0,'a draft is not in the list');
 await page.locator('#scenarioFilter').fill('no such scenario '+stamp);assert.equal(await page.locator('#scenarioList .list-item').count(),0);
 await page.locator('#scenarioFilter').fill(copyName);await page.locator('#scenarioList .list-main').click();
 await page.waitForFunction(name=>state.name===name,copyName);assert.equal(await page.locator('#openScenarioDialog').isVisible(),false);
 const reopened=await current();assert.equal(reopened.id,copy.id);assert.equal(reopened.version,1);assert(!reopened.dirty);
 // Save from the prompt writes a new version, then opens the other scenario.
 await rename(`Check copy v2 ${stamp}`);
 await openList(`Check original ${stamp}`);await page.locator('#scenarioList .list-main').click();
 await page.locator('#unsavedSave').click();await page.waitForFunction(name=>state.name===name,`Check original ${stamp}`);
 const copyV2=(await api('GET',`/api/scenarios/${copy.id}`)).body;assert.equal(copyV2.version,2);assert.equal(copyV2.name,`Check copy v2 ${stamp}`);
 // Delete asks in place; Cancel keeps the scenario. A scenario without runs is removed.
 await openList(stamp);assert.equal(await page.locator('#scenarioList .list-item.current strong').textContent(),`Check original ${stamp}`);
 const copyRow=page.locator('#scenarioList .list-item').filter({hasText:`Check copy v2 ${stamp}`});
 await copyRow.locator('[data-delete]').click();assert((await copyRow.textContent()).includes('This cannot be undone.'));
 await page.screenshot({path:'data/processed/scenarios-delete.png'});
 await copyRow.locator('[data-confirm-cancel]').click();assert.equal((await listed()).length,2);
 await copyRow.locator('[data-delete]').click();await copyRow.locator('[data-confirm-ok]').click();
 await page.waitForFunction(()=>document.querySelectorAll('#scenarioList .list-item').length===1);
 assert.equal((await api('GET',`/api/scenarios/${copy.id}`)).status,404);
 // Deleting the open scenario opens a new draft and forgets it in this browser.
 const originalRow=page.locator('#scenarioList .list-item').first();
 await originalRow.locator('[data-delete]').click();assert((await originalRow.textContent()).includes('You are editing it'));
 await originalRow.locator('[data-confirm-ok]').click();await page.waitForFunction(()=>!scenario.id);
 draft=await current();assert.equal(draft.stored,null);assert.equal(draft.name,'Untitled scenario');assert.equal(draft.layers,5);
 assert.equal((await api('GET',`/api/scenarios/${original.id}`)).status,404);
 assert.equal(await page.locator('#scenarioList .list-item').count(),0);await page.locator('#closeOpenScenario').click();
 // An edited draft prompts before leaving, and Save stores it.
 await rename(`Check draft ${stamp}`);await menu('newScenario');
 assert((await page.locator('#unsavedText').textContent()).includes('has not been saved yet'));
 await page.locator('#unsavedSave').click();await page.locator('#scenarioDialog').waitFor();await page.locator('#cancelScenarioDialog').click();
 const savedDraft=await current();assert(savedDraft.id);assert.equal(savedDraft.version,1);
 assert.equal((await api('DELETE',`/api/scenarios/${savedDraft.id}`)).body.retained,false);
 // Reload with a deleted scenario remembered falls back to a draft without storing anything.
 await page.reload();await page.waitForFunction(()=>typeof scenario!=='undefined'&&scenario&&state.layers.length===5);
 draft=await current();assert.equal(draft.id,null);assert.equal(draft.stored,null);
 // A scenario with runs is retired, not removed: its runs move to the archive and stay readable.
 const catalog=(await api('GET','/api/catalog')).body.items,water=catalog.find(l=>l.name==='Open Water');
 const runName=`Check run ${stamp}`,made=(await api('POST','/api/scenarios',{name:runName,spec:{scope:{kind:'state',ids:['55']},layers:[{id:'water',layer_id:water.layer_id,name:'Open Water',visible:true,mode:'exclude'}]}})).body;
 const job=(await api('POST','/api/runs',{scenario_id:made.scenario_id,version:1})).body;
 for(let i=0;i<300;i++){const j=(await api('GET',`/api/jobs/${job.job_id}`)).body;if(j.status==='completed')break;assert(['queued','running'].includes(j.status),`overlay ${j.status}: ${j.error}`);await page.waitForTimeout(1000);}
 const removed=(await api('DELETE',`/api/scenarios/${made.scenario_id}`)).body;
 assert.equal(removed.retained,true);assert.equal(removed.runs_archived,1);
 assert.equal((await api('GET',`/api/scenarios/${made.scenario_id}`)).status,404);
 assert(!(await api('GET','/api/scenarios')).body.items.some(s=>s.scenario_id===made.scenario_id));
 assert(!(await api('GET','/api/runs')).body.items.some(r=>r.run_id===job.job_id));
 assert((await api('GET','/api/runs?hidden=true&q='+encodeURIComponent(runName))).body.items.some(r=>r.run_id===job.job_id));
 assert.equal((await api('GET',`/api/runs/${job.job_id}`)).status,200);
 assert.equal((await api('DELETE',`/api/scenarios/${made.scenario_id}`)).status,404);
 // Hidden runs: restore to Run history, hide again, and delete permanently (row, job and raster).
 await page.locator('#compareTab').click();await page.locator('#browseSavedRuns').click();
 await page.locator('#savedRunsQuery').fill(runName);
 const hiddenRow=page.locator('#savedRunsResults .list-item');await page.waitForFunction(()=>document.querySelectorAll('#savedRunsResults .list-item').length===1);
 await hiddenRow.locator('[data-restore]').click();await page.waitForFunction(id=>RunHistory.runs.some(r=>r.run_id===id),job.job_id);
 await page.locator('#closeSavedRuns').click();
 const card=page.locator('.run-card').filter({hasText:runName});
 await card.locator('[data-delete-run]').click();assert((await card.textContent()).includes('permanently'));
 await card.locator('[data-confirm-cancel]').click();assert.equal(await card.locator('[data-hide]').count(),1);
 await card.locator('[data-hide]').click();await page.waitForFunction(id=>!RunHistory.runs.some(r=>r.run_id===id),job.job_id);
 await page.locator('#browseSavedRuns').click();await page.locator('#savedRunsQuery').fill(runName);
 await page.waitForFunction(()=>document.querySelectorAll('#savedRunsResults .list-item').length===1);
 await hiddenRow.locator('[data-delete-run]').click();await page.screenshot({path:'data/processed/hidden-runs-delete.png'});
 await hiddenRow.locator('[data-confirm-ok]').click();
 await page.waitForFunction(()=>document.querySelector('#savedRunsStatus').textContent==='No hidden runs match this filter.');
 assert.equal((await api('GET',`/api/runs/${job.job_id}`)).status,404);
 assert.equal((await api('DELETE',`/api/runs/${job.job_id}`)).status,404);
 assert.deepEqual(errors,[]);console.log('PASS: unsaved default draft (5 reference layers), first save, undo/redo, file menu, save as copy, unsaved prompt cancel/discard/save, draft new scenario, open list/filter, in-place delete with cancel, delete open scenario, reload fallback, retired scenario keeps hidden runs, hidden runs restore/hide/delete permanently.');
}finally{await browser.close();}})().catch(e=>{console.error(e);process.exit(1)});
