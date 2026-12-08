// Browser print regression checks. Creates two fixture runs and deletes them afterwards.
require('node:fs').mkdirSync('data/processed',{recursive:true});
const {chromium}=require('playwright'),assert=require('node:assert/strict');
const {makeRun,removeScenarios}=require('./fixtures.cjs');
let fixtures=[];
(async()=>{const browser=await chromium.launch({headless:true,...(process.env.BROWSER_CHANNEL?{channel:process.env.BROWSER_CHANNEL}:{})});try{
 fixtures=[await makeRun('Print check A',['Open Water']),await makeRun('Print check B',['Open Water','Wetlands'])];
 const page=await browser.newPage({viewport:{width:1440,height:1000}}),errors=[];
 page.setDefaultTimeout(45000);page.on('pageerror',e=>errors.push(e.message));
 await page.goto('http://127.0.0.1:8080');await page.waitForSelector('#countyBoundaries path');
 await page.waitForFunction(()=>document.querySelectorAll('.compact-layer').length>0);
 // Display a stored run without changing scenario data.
 await page.evaluate(async()=>{const {items}=await api('GET','/api/runs');if(items.length){result={run:items[0]};resultVisible=true;render();}});
 const original=await page.locator('#mapSvg').getAttribute('viewBox');
 // Print sits beside Save in the header; Export/Import moved into the ⋯ menu.
 assert.equal(await page.locator('.header-actions #printMap').count(),1);assert.equal(await page.locator('.map-controls #printMap').count(),0);
 assert.equal(await page.locator('#fileMenu').isVisible(),false);await page.locator('#moreActions').click();
 assert.deepEqual((await page.locator('#fileMenu button').allTextContents()).map(t=>t.trim()),['New scenario…','Open scenario…','Save as copy…','Export settings (JSON)','Import settings (JSON)']);await page.keyboard.press('Escape');
 const view=await page.evaluate(()=>BoundaryMap.printView());
 // Ctrl+P opens the formatted preview rather than printing the application.
 await page.locator('#mapSvg').click({position:{x:5,y:5}});await page.keyboard.press('Escape');await page.keyboard.press('Control+p');
 await page.waitForFunction(()=>document.querySelector('#printDialog').open&&!document.querySelector('#printSubmit').disabled);
 const frame=page.frameLocator('#printFrame');assert.equal(await frame.locator('.map svg').count(),1);
 // The printed extent contains the frozen view and matches the paper map frame's shape.
 const checkExtent=async()=>{
  const vb=(await frame.locator('.map>svg').getAttribute('viewBox')).split(' ').map(Number),box=await frame.locator('.map').boundingBox();
  assert(vb[0]<=view.x0+1e-6&&vb[1]<=view.y0+1e-6&&vb[0]+vb[2]>=view.x1-1e-6&&vb[1]+vb[3]>=view.y1-1e-6,'printed extent contains the view');
  assert(Math.abs(vb[2]/vb[3]-box.width/box.height)<.02,'printed extent fills the map frame');return vb.join(' ');
 };
 assert.equal(await frame.locator('#mapPopup,.map-controls,.topbar').count(),0);
 assert(await frame.locator('.map image').count()>0);
 assert(await frame.locator('.map image').evaluateAll(nodes=>nodes.every(n=>n.getAttribute('href').startsWith('data:image/'))));
 const frozen=await checkExtent();
 await page.evaluate(()=>{BoundaryMap.zoom(.8);});
 assert.equal(await frame.locator('.map>svg').getAttribute('viewBox'),frozen);
 // Title/notes are plain text; no markup can execute in the preview. Typing updates the preview by itself.
 await page.locator('#printTitle').fill('<b>Screening map</b>');await page.locator('#printNotes').fill('Notes: '+ 'Long note '.repeat(90));
 await page.waitForFunction(()=>!document.querySelector('#printSubmit').disabled&&document.querySelector('#printFrame').contentDocument.querySelector('h1')?.textContent==='<b>Screening map</b>');
 assert.equal(await frame.locator('h1 b').count(),0);
 const hasRun=await page.evaluate(()=>!document.querySelector('#printSummary').disabled);
 if(hasRun)assert.equal(await frame.locator('table.summary').count(),1,'result summary is included by default when a run is shown');
 for(const paper of ['A4','Letter'])for(const orientation of ['portrait','landscape']){
  await page.locator('#printPaper').selectOption(paper);await page.locator('#printOrientation').selectOption(orientation);
  await page.waitForFunction(()=>!document.querySelector('#printSubmit').disabled);
  await checkExtent();
  if(orientation==='landscape')assert.equal(await frame.locator('.sheet .side .legend').count(),1,'landscape puts the legend beside the map');
  const html=await frame.locator('html').evaluate(n=>n.outerHTML);
  const pdf=await browser.newPage();await pdf.setContent(html);await pdf.emulateMedia({media:'print'});
  await pdf.pdf({path:`data/processed/print-${paper}-${orientation}.pdf`,preferCSSPageSize:true,printBackground:true});
  await pdf.close();
 }
 await page.screenshot({path:'data/processed/print-preview.png'});
 // The whole analysis area can be printed regardless of the current zoom.
 await page.locator('#printExtent').selectOption('area');await page.waitForFunction(()=>!document.querySelector('#printSubmit').disabled);
 const areaBox=(await frame.locator('.map>svg').getAttribute('viewBox')).split(' ').map(Number);assert(areaBox[2]>0&&areaBox.join(' ')!==frozen);
 await page.locator('#printExtent').selectOption('view');await page.waitForFunction(()=>!document.querySelector('#printSubmit').disabled);
 // Avoid opening the OS print dialog: verify the correct frame is invoked.
 await page.evaluate(()=>{document.querySelector('#printFrame').contentWindow.print=()=>window.printInvoked=true;});
 await page.locator('#printSubmit').click();assert(await page.evaluate(()=>window.printInvoked));
 await page.locator('#closePrint').click();assert.equal(await page.locator('#printDialog').isVisible(),false);
 await page.evaluate(()=>BoundaryMap.reset());
 // Failed own-data image blocks printing and offers retry.
 await page.route('**/api/**/render.png?*',r=>r.abort());
 await page.locator('#printMap').click();await page.waitForSelector('#printRetry:visible');assert(await page.locator('#printSubmit').isDisabled());
 await page.unroute('**/api/**/render.png?*');await page.locator('#printRetry').click();await page.waitForFunction(()=>!document.querySelector('#printSubmit').disabled);
 await page.locator('#closePrint').click();
 // Imagery failure must be explicit, then allow user-chosen omission.
 await page.route('https://basemap.nationalmap.gov/**',r=>r.abort());await page.locator('#showImagery').check();
 await page.locator('#printMap').click();await page.waitForSelector('#printRetry:visible');assert(await page.locator('#printSubmit').isDisabled());
 await page.locator('#printImagery').uncheck();await page.waitForFunction(()=>!document.querySelector('#printSubmit').disabled);
 assert((await frame.locator('footer').textContent()).includes('Imagery intentionally omitted'));
 assert.equal(await frame.locator('#imageryTiles').count(),0);
 await page.locator('#closePrint').click();await page.locator('#showImagery').uncheck();await page.unroute('https://basemap.nationalmap.gov/**');
 // Comparison report: A, B and the difference at one extent and scale, findings, settings, statistics, areas and why.
 await page.locator('#compareTab').click();await page.waitForFunction(()=>document.querySelectorAll('.run-card input').length>=2);
 assert(await page.locator('#printMap').isDisabled(),'print waits for two selected runs');
 await page.locator('.run-card input').nth(0).check();await page.locator('.run-card input').nth(1).check();
 await page.waitForFunction(()=>document.querySelector('#compareA').naturalWidth>0);
 await page.locator('#printMap').click();await page.waitForFunction(()=>!document.querySelector('#printSubmit').disabled);
 assert.equal(await page.locator('#printDialogTitle').textContent(),'Print comparison');
 assert.equal(await frame.locator('.trio .map img').count(),3);
 const sources=await frame.locator('.trio .map img').evaluateAll(n=>n.map(i=>i.getAttribute('src').slice(0,11)));assert.deepEqual(sources,['data:image/','data:image/','data:image/']);
 assert(await frame.locator('.findings li').count()>=2);assert(await frame.locator('table.params tr').count()>=2);assert.equal(await frame.locator('table.summary tr:first-child th').count(),4);
 assert.equal(await frame.locator('.choropleth path').count(),72);assert(await frame.locator('table.areas').count()>=3);
 for(const orientation of ['landscape','portrait']){
  await page.locator('#printOrientation').selectOption(orientation);await page.waitForFunction(()=>!document.querySelector('#printSubmit').disabled);
  const html=await frame.locator('html').evaluate(n=>n.outerHTML),pdf=await browser.newPage();await pdf.setContent(html);await pdf.emulateMedia({media:'print'});
  await pdf.pdf({path:`data/processed/print-compare-${orientation}.pdf`,preferCSSPageSize:true,printBackground:true});await pdf.close();
 }
 await page.screenshot({path:'data/processed/print-compare-preview.png'});await page.locator('#closePrint').click();
 // Printing the application screen from the browser menu shows only a pointer to the Print button.
 await page.emulateMedia({media:'print'});assert(await page.locator('.print-fallback').isVisible());assert.equal(await page.locator('.topbar').isVisible(),false);await page.emulateMedia({media:'screen'});
 assert.deepEqual(errors,[]);console.log('PASS: header Print + file menu, Ctrl+P, extent fitted to paper and frozen, analysis-area extent, embedded images, four paper layouts/PDFs, landscape side legend, escaped text, print handoff, close, data failure/retry, explicit imagery omission, comparison print and PDFs, browser-menu fallback.');
}finally{await browser.close();await removeScenarios(fixtures.map(f=>f.scenarioId));}})().catch(e=>{console.error(e);process.exit(1)});
