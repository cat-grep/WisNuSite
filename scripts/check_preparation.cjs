require('node:fs').mkdirSync('data/processed',{recursive:true});
// UI flow with real backend jobs: Threshold → Buffer → Rasterize → Run overlay → explain → compare.
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const BASE='http://127.0.0.1:8080';
const {makeRun,removeScenarios,removeLayers}=require('./fixtures.cjs');
const cleanup=[],cleanupLayers=[];  // scenarios (with runs) and prepared layers this check creates; deleted afterwards
(async()=>{
 const browser=await chromium.launch({headless:true,...(process.env.BROWSER_CHANNEL?{channel:process.env.BROWSER_CHANNEL}:{})});
 try{
  const page=await browser.newPage({viewport:{width:1440,height:1000}}),errors=[];page.setDefaultTimeout(120000);
  page.on('pageerror',e=>errors.push(e.message));
  // Start from a fresh scenario in this browser profile.
  await page.goto(BASE);await page.evaluate(()=>localStorage.removeItem('wisnusite-scenario'));await page.reload();
  await page.waitForFunction(()=>document.querySelectorAll('#layers .compact-layer').length===5);
  const row=name=>page.locator('.compact-layer').filter({has:page.getByText(name,{exact:true})});
  // Layers that existed before this check (for example a user's reused 100 m buffers) are never cleaned up by it.
  const preexisting=new Set(await page.evaluate(()=>[...catalog.keys()]));
  const tool=async(layer,action,fill)=>{await row(layer).locator('[data-action=menu]').click();await page.locator(`#layerMenu [data-menu=${action}]`).click();await fill?.();const output=await page.locator('#toolOutput').inputValue();await page.locator('#createTool').click();await row(output).waitFor();return output;};
  const setMode=async(name,mode,weight)=>{await row(name).locator('[data-action=menu]').click();await page.locator('#layerMenu [data-menu=settings]').click();await page.locator('#settingsLayers [data-field=mode]').selectOption(mode);if(weight!=null){await page.locator('#settingsLayers input[type=number][data-field=weight]').fill(String(weight));await page.locator('#settingsLayers input[type=number][data-field=weight]').press('Tab');}await page.locator('#closeSettings').click();};
  // Only feature layers can be buffered: raster layers do not offer Buffer, and the API refuses it.
  const slope=await page.evaluate(()=>[...catalog.values()].find(l=>l.name==='Slope'));
  assert.equal(await page.evaluate(id=>Tools.accepts('buffer',catalog.get(id)),slope.layer_id),false);
  const refused=await page.request.post(`${BASE}/api/tools/buffer`,{data:{source_layer_id:slope.layer_id,name:'Slope buffer',params:{distance:1,unit:'km'}}});
  assert.equal(refused.status(),422);
  // Rows show the drawn geometry and how the next run uses each layer; reference rows are quieter.
  assert.deepEqual(await page.locator('#layers .layer-symbol').evaluateAll(n=>n.map(x=>x.getAttribute('aria-label').split(' ')[0])),['Line','Line','Polygon','Polygon','Point']);
  assert.equal(await page.locator('#layers .compact-layer.is-reference').count(),5);
  assert.equal(await page.evaluate(()=>state.layers.find(l=>l.name==='Open Water').color),'#56B4E9','water is sky blue');
  assert(await page.evaluate(()=>state.layers.filter(l=>l.name!=='Open Water').every(l=>PALETTE.includes(l.color))),'other layers use the colour-blind-safe palette');
  assert((await page.locator('#runSummary').textContent()).includes('no inputs yet'));
  // Including a line layer immediately suggests a buffer and marks the row.
  await setMode('Transmission Network','add');
  await page.waitForFunction(()=>document.querySelector('#toast').textContent.includes('buffers these lines by 100 m automatically'));
  assert.equal(await row('Transmission Network').locator('.mode-chip.warn').textContent(),'Add ×1');
  assert.equal(await row('Transmission Network').locator('.compact-layer.is-reference').count(),0);
  assert.equal(await page.locator('#runSummary').textContent(),'Next run: 1 input · 1 Add1 without buffer');
  const high=await tool('Transmission Network','threshold',async()=>{await page.locator('.tool-field').selectOption('voltage');await page.locator('.tool-op').selectOption('>');await page.locator('.tool-value').fill('115');});
  await page.waitForFunction(()=>document.querySelector('#activityStatus').textContent.includes('Next: Layer menu → Buffer'));
  cleanupLayers.push(await page.evaluate(name=>state.layers.find(l=>l.name===name).layerId,high));  // removed even if a later step fails
  await setMode(high,'add');
  // Run overlay first shows the checklist: both lines lack a buffer; one click opens the Buffer tool.
  await page.locator('#calculate').click();await page.locator('#preflightDialog').waitFor();
  assert.equal(await page.locator('.preflight-warn li').count(),2);assert.equal(await page.locator('#preflightRun').textContent(),'Buffer 100 m and run');
  await page.screenshot({path:'data/processed/prototype-preflight.png',fullPage:true});
  await page.locator('.preflight-warn li').filter({hasText:high}).locator('button').click();
  assert.equal(await page.locator('#toolTitle').textContent(),'Buffer');
  assert.equal(await page.locator('#toolUnit').inputValue(),'mi','buffer distances default to miles');
  await page.locator('#toolDistance').fill('5');await page.locator('#toolUnit').selectOption('km');
  // Default names carry the setting and follow it until someone types a name.
  assert.equal(high,'Transmission Network · voltage > 115');assert.equal(await page.locator('#toolOutput').inputValue(),high+' · Buffer 5 km');
  await page.locator('#toolOutput').fill('My buffer');await page.locator('#toolDistance').fill('4');assert.equal(await page.locator('#toolOutput').inputValue(),'My buffer');
  await page.locator('#toolDistance').fill('5');await page.locator('#toolOutput').fill(high+' · Buffer 5 km');
  const buffered=await page.locator('#toolOutput').inputValue();await page.locator('#createTool').click();await row(buffered).waitFor();
  await row(high).locator('[data-field=enabled]').uncheck();await row('Transmission Network').locator('[data-field=enabled]').uncheck();
  // The buffered features are converted to the grid automatically; no checklist appears.
  await setMode(buffered,'add',3);
  await page.locator('#calculate').click();
  await page.waitForFunction(()=>document.querySelector('.legend-title')?.textContent.startsWith('Run')&&!document.querySelector('#resultLegend').hidden);
  assert.equal(await page.locator('#preflightDialog').isVisible(),false);
  await row(buffered).locator('[data-action=menu]').click();await page.locator('#layerMenu [data-menu=settings]').click();
  const history=await page.locator('#settingsLayers').textContent();await page.locator('#closeSettings').click();
  assert(history.includes('Buffer: 5 km')&&history.includes('Rasterize: EPSG:3071'),'automatic rasterization is recorded in the layer history');
  const scenarioId=await page.evaluate(()=>localStorage.getItem('wisnusite-scenario'));cleanup.push(scenarioId);
  const run=(await (await page.request.get(`${BASE}/api/runs`)).json()).items.find(r=>r.scenario_id===scenarioId);
  assert(run&&run.summary.scored&&run.summary.max_possible===3);
  assert.deepEqual(new Set(run.summary.distribution.map(d=>d.score)),new Set([0,3]));
  await page.screenshot({path:'data/processed/prototype-tools.png',fullPage:true});
  // The finished task card sits in the map's bottom-right corner; close it before clicking the map.
  if(await page.locator('#activityPanel').isVisible())await page.locator('#activityWait').click();
  const box=await page.locator('#mapSvg').boundingBox();await page.mouse.click(box.x+box.width*0.62,box.y+box.height*0.8);
  await page.waitForFunction(()=>!document.querySelector('#mapPopup').hidden&&document.querySelector('.cell-status')?.textContent.startsWith('Run'));
  assert.equal(await page.locator('#mapPopup .popup-links a').count(),2);
  await page.screenshot({path:'data/processed/prototype-cell.png',fullPage:true});
  // A second run to compare against.
  const other=await makeRun('Preparation check B',['Open Water']);cleanup.push(other.scenarioId);
  await page.locator('#compareTab').click();await page.locator('.run-card input').nth(0).check();await page.locator('.run-card input').nth(1).check();
  await page.waitForFunction(()=>document.querySelector('#compareA').complete&&document.querySelector('#compareA').naturalWidth>0&&document.querySelector('#compareB').naturalWidth>0);
  // Click in place: both runs explain the cell. Press and move: pan without a popup.
  const canvas=await page.locator('#compareCanvas').boundingBox();
  await page.mouse.click(canvas.x+canvas.width*.3,canvas.y+canvas.height*.62);
  await page.waitForFunction(()=>!document.querySelector('#comparePopup').hidden);
  const verdict=await page.locator('#comparePopup .cell-status').textContent();assert(verdict.includes('A · Run')&&verdict.includes('B · Run'));
  assert(await page.locator('#comparePopup tbody tr').count()>=2);
  await page.screenshot({path:'data/processed/prototype-compare-cell.png',fullPage:true});
  const viewBefore=await page.evaluate(()=>document.querySelector('#compareA').dataset.want);
  await page.mouse.move(canvas.x+canvas.width*.8,canvas.y+canvas.height*.25);await page.mouse.down();
  await page.mouse.move(canvas.x+canvas.width*.8-150,canvas.y+canvas.height*.25+80,{steps:10});await page.mouse.up();
  await page.waitForFunction(before=>document.querySelector('#compareA').dataset.want!==before,viewBefore);
  assert.equal(await page.locator('#comparePopup').isVisible(),false,'dragging pans and does not open a popup');
  await page.locator('#swipeMode').click();await page.screenshot({path:'data/processed/prototype-compare-swipe.png',fullPage:true});
  // An imported line layer with a ready-made grid mask still gets the buffer reminder, every time it is included.
  await page.locator('#workspaceTab').click();
  // The row chip changes the mode directly.
  await row('Primary and Secondary Roads').hover();await row('Primary and Secondary Roads').locator('[data-action=mode]').click();await page.locator('#modeMenu [data-mode=exclude]').click();
  await page.waitForFunction(()=>document.querySelector('#toast').textContent.startsWith('Primary and Secondary Roads has no buffer'));
  assert.equal(await row('Primary and Secondary Roads').locator('.mode-chip.warn').count(),1);
  await row('Primary and Secondary Roads').locator('[data-action=mode]').click();await page.locator('#modeMenu [data-guidance]').click();assert((await page.locator('#layerAlertText').textContent()).includes('buffered by 100 m'));
  await page.locator('#layerAlertAccept').click();assert.equal(await row('Primary and Secondary Roads').locator('.mode-chip.warn').count(),1,'keeping it without a buffer does not silence the reminder');
  await row('Primary and Secondary Roads').locator('[data-field=enabled]').uncheck();assert.equal(await row('Primary and Secondary Roads').locator('.mode-chip.warn').count(),0);
  assert.equal((await row('Primary and Secondary Roads').locator('.mode-chip').textContent()).trim(),'Exclude off','a switched-off input is shown as not counting');
  await page.evaluate(()=>{document.querySelector('#toast').textContent='';});
  await row('Primary and Secondary Roads').locator('[data-field=enabled]').check();
  await page.waitForFunction(()=>document.querySelector('#toast').textContent.startsWith('Primary and Secondary Roads has no buffer'));
  await page.locator('#calculate').click();await page.locator('#preflightDialog').waitFor();
  assert(await page.locator('.preflight-warn li').filter({hasText:'Primary and Secondary Roads'}).count()===1,'the run asks again');
  await page.locator('#closePreflight').click();await setMode('Primary and Secondary Roads','reference');
  // Run overlay buffers an unbuffered point layer by 100 m and rasterizes it automatically.
  const plants='Energy Generation (Power Plants)',runsBefore=await page.evaluate(()=>result?.run.run_number||0);
  await row(plants).hover();await row(plants).locator('[data-action=mode]').click();await page.locator('#modeMenu [data-mode=exclude]').click();
  await page.locator('#calculate').click();await page.locator('#preflightDialog').waitFor();
  assert.equal(await page.locator('.preflight-warn h3').first().textContent(),'Buffered automatically by 100 m');
  assert.deepEqual(await page.locator('.preflight-warn li span').allTextContents(),[plants]);
  await page.locator('#preflightRun').click();
  await page.waitForFunction(before=>(result?.run.run_number||0)>before&&!runJob,runsBefore,{timeout:300000});
  const steps=await page.evaluate(name=>{const l=state.layers.find(x=>x.name===name),layer=catalog.get(l.layerId);return {tools:layer.lineage.map(op=>op.label),buffer:layer.source_layer_id};},plants);
  assert.deepEqual(steps.tools,['Buffer: 100 m','Rasterize: EPSG:3071 · 100 m · Cell center']);if(!preexisting.has(steps.buffer))cleanupLayers.push(steps.buffer);
  assert.equal(await row(plants).locator('.mode-chip.warn').count(),0,'the buffered layer no longer needs a reminder');
  const kept=await page.evaluate(name=>{const i=state.layers.findIndex(l=>l.name===name),f=state.layers[i-1];return f&&{name:f.name,mode:f.mode,vector:catalog.get(f.layerId)?.has_vector};},plants);
  assert.deepEqual(kept,{name:plants+' · features',mode:'reference',vector:true},'the original features stay above the grid as reference');
  assert(await page.evaluate(()=>result.run.inputs.some(i=>i.name==='Energy Generation (Power Plants)')));
  await setMode(plants,'reference');
  // Prepared layers: deletion is refused while a run uses them, then removes the whole chain.
  const highId=await page.evaluate(name=>state.layers.find(l=>l.name===name).layerId,high);cleanupLayers.push(highId);
  const chain=await page.evaluate(id=>[id,...CatalogDialog.derivedFrom(id).map(l=>l.layer_id)],highId);assert.equal(chain.length,3);
  await page.locator('#addLayer').click();await page.locator('[data-catalog-tab=derived]').click();
  const preparedRow=page.locator(`#catalogList .catalog-item[data-layer="${highId}"]`);
  await preparedRow.locator('[data-delete-layer]').click();
  assert((await preparedRow.textContent()).includes('Also deletes 2 layers made from it'));
  await preparedRow.locator('[data-confirm-ok]').click();
  await page.waitForFunction(()=>document.querySelector('#toast').textContent.startsWith('Used by Run'));
  await removeScenarios(cleanup);
  await preparedRow.locator('[data-delete-layer]').click();await preparedRow.locator('[data-confirm-ok]').click();
  await page.waitForFunction(()=>document.querySelector('#toast').textContent==='Deleted 3 prepared layers.');
  assert.equal(await page.evaluate(ids=>ids.filter(id=>catalog.has(id)).length,chain),0);
  assert.equal(await row(buffered).count(),0,'deleted layers leave the workspace');
  assert.equal((await (await page.request.get(`${BASE}/api/catalog/${encodeURIComponent(highId)}`)).status()),404);
  await page.locator('#closeCatalog').click();
  await page.setViewportSize({width:390,height:844});assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  assert.deepEqual(errors,[]);
  console.log('PASS: real preparation chain, unprepared-input guard, weighted overlay, cell explanation, comparison images, no raster buffers, layer symbols and mode chips, next-run summary, buffer reminder for imported line masks, automatic 100 m buffer + rasterize at run, prepared-layer delete (refused while used, then whole chain), mobile.');
 }finally{await browser.close();await removeScenarios(cleanup);await removeLayers(cleanupLayers);}
})().catch(e=>{console.error(e);process.exit(1)});
