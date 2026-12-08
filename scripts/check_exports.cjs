// Run export menu and results-by-area table in the browser. Creates one fixture run and deletes it.
// The exported contents themselves are checked against the stored summary by scripts/check_exports.py.
const {chromium}=require('playwright'),assert=require('node:assert/strict');
const {makeRun,removeScenarios}=require('./fixtures.cjs');
const BASE='http://127.0.0.1:8080';
(async()=>{
 const browser=await chromium.launch({headless:true,...(process.env.BROWSER_CHANNEL?{channel:process.env.BROWSER_CHANNEL}:{})});
 let fixture;
 try{
  fixture=await makeRun('Export check',['Open Water']);
  const page=await browser.newPage({viewport:{width:1440,height:1000}}),errors=[];page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(120000);
  await page.route('**/api/workspaces**',route=>route.fulfill({status:route.request().method()==='POST'?201:200,json:{workspace_id:'export-check',revision:1}}));
  await page.goto(BASE);await page.waitForFunction(()=>typeof scenario!=='undefined'&&scenario&&BoundaryMap.data);
  const run=await page.evaluate(async id=>{result={run:await api('GET','/api/runs/'+id)};resultVisible=true;render();return result.run;},fixture.runId);

  // The legend's Export menu: four downloads named after the run, then the area tables.
  await page.locator('#exportResult').click();
  const links=await page.locator('#exportMenu a').evaluateAll(a=>a.map(x=>[x.textContent,x.getAttribute('href'),x.hasAttribute('download')]));
  assert.deepEqual(links.map(l=>l[0]),['Result raster (GeoTIFF)','Summary (CSV)','By county (CSV)','By municipality (CSV)']);
  assert(links.every(l=>l[2]&&l[1].startsWith(`/api/runs/${run.run_id}/`)));
  const n=String(run.run_number).padStart(2,'0'),names=['result.tif','summary.csv','by-county.csv','by-municipality.csv'];
  for(const [i,[,href]] of links.entries()){const r=await page.request.get(BASE+href);assert.equal(r.status(),200,href);
   assert.equal(r.headers()['content-disposition'],`attachment; filename="run-${n}-${names[i]}"`);}
  await page.keyboard.press('Escape');assert(await page.locator('#exportMenu').isHidden());

  // Results by county in the drawer: every county, totals equal to the run, sortable, a row zooms to its county.
  await page.locator('#exportResult').click();await page.locator('#exportMenu [data-area=county]').click();
  await page.waitForSelector('.area-table tbody tr');
  assert.equal(await page.locator('#tableLayer').inputValue(),'run:county');
  assert.equal(await page.locator('.area-table tbody tr').count(),72);
  const hint=await page.locator('.attribute-head .hint').textContent();
  const total=await page.evaluate(n=>areaText(n*CELL_MI2),run.summary.cells.in_scope);
  assert(hint.includes(`72 counties · totals equal Run ${n} (${total} mi²)`),hint);
  assert.deepEqual(await page.locator('.area-table th').allTextContents(),['Name ▲','Area mi²','Eligible mi²','Eligible %','Excluded mi²','No data mi²'],'no score columns without Add inputs');
  const share=()=>page.locator('.area-table tbody tr td:nth-child(4)').allTextContents().then(v=>v.map(Number));
  await page.locator('[data-sort=eligible_percent]').click();let values=await share();assert.deepEqual(values,[...values].sort((a,b)=>a-b));
  await page.locator('[data-sort=eligible_percent]').click();values=await share();assert.deepEqual(values,[...values].sort((a,b)=>b-a));
  const before=await page.evaluate(()=>BoundaryMap.printView?.()?.bbox||document.querySelector('#mapSvg').getAttribute('viewBox'));
  await page.locator('.area-table tbody tr[data-geoid="55025"]').click();
  await page.waitForFunction(b=>(BoundaryMap.printView?.()?.bbox||document.querySelector('#mapSvg').getAttribute('viewBox'))!==b,before);
  await page.screenshot({path:'data/processed/export-table.png'});

  // A history card offers the same menu; the municipality table follows the run.
  await page.locator('#compareTab').click();await page.waitForSelector(`[data-export="${run.run_id}"]`);
  await page.locator(`[data-export="${run.run_id}"]`).click();assert.equal(await page.locator('#exportMenu a').count(),4);
  await page.locator('#exportMenu [data-area=municipality]').click();
  await page.waitForFunction(()=>!document.querySelector('#workspace').hidden&&document.querySelectorAll('.area-table tbody tr').length>1000);
  assert.match(await page.locator('.area-table th').first().textContent(),/Name/);assert.equal(await page.locator('.area-table th').nth(1).textContent(),'County');
  assert.deepEqual(errors,[]);
  console.log(`PASS: export menu (4 named downloads) from the legend and a history card, results by county (72 rows, totals = Run ${n}, sortable, zoom on click) and by municipality.`);
 }finally{if(fixture)await removeScenarios([fixture.scenarioId]);await browser.close();}
})().catch(e=>{console.error(e);process.exit(1)});
