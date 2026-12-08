// Compare page: the Differences panel, the Difference view, results by area and the comparison downloads.
// Creates two fixture runs (A excludes Open Water; B also excludes Wetlands) and deletes them afterwards.
const {chromium}=require('playwright'),assert=require('node:assert/strict');
const {makeRun,removeScenarios}=require('./fixtures.cjs');
const BASE='http://127.0.0.1:8080';
(async()=>{
 const browser=await chromium.launch({headless:true,...(process.env.BROWSER_CHANNEL?{channel:process.env.BROWSER_CHANNEL}:{})});
 const made=[];
 try{
  const a=await makeRun('Comparison check A',['Open Water']);made.push(a.scenarioId);
  const b=await makeRun('Comparison check B',['Open Water','Wetlands']);made.push(b.scenarioId);
  const [runA,runB]=await Promise.all([a,b].map(f=>fetch(`${BASE}/api/runs/${f.runId}`).then(r=>r.json())));
  const page=await browser.newPage({viewport:{width:1440,height:1000}}),errors=[];page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(120000);
  await page.route('**/api/workspaces**',route=>route.fulfill({status:route.request().method()==='POST'?201:200,json:{workspace_id:'comparison-check',revision:1}}));
  await page.goto(BASE);await page.waitForFunction(()=>typeof scenario!=='undefined'&&scenario&&BoundaryMap.data);
  await page.locator('#compareTab').click();
  for(const run of [runA,runB])await page.locator(`#historyList input[data-run="${run.run_id}"]`).check();

  // The panel: findings from the server, totals equal to the two runs' own summaries (same statewide area).
  await page.waitForSelector('.diff-findings li');
  const findings=await page.locator('.diff-findings li').allTextContents();
  assert.match(findings[0],/^Settings: 1 input differs: Wetlands \(added in B\)\.$/,findings[0]);
  assert(!findings.some(f=>f.startsWith('Where both runs are eligible')),'Exclude-only runs have no scores to compare');
  assert(findings.some(f=>/^Newly excluded: .*mostly by Wetlands \(.*added in B\)\.$/.test(f)),findings.join('\n'));
  const api=await page.evaluate(()=>Differences.data);
  assert.equal(api.statistics.change.eligible,runB.summary.cells.eligible-runA.summary.cells.eligible);
  assert.equal(api.statistics.classes.newly_eligible,0,'B only adds an exclusion');
  assert.equal(await page.locator('.diff-grid tbody tr.changed').count(),1);

  // Difference view: one map from /api/comparisons, with a legend of the classes present.
  await page.locator('#diffMode').click();
  await page.waitForFunction(()=>document.querySelector('#compareA').getAttribute('src')?.startsWith('/api/comparisons/render.png?'));
  assert(await page.locator('.image-b').isHidden());
  const legend=await page.locator('#diffLegend').textContent();
  assert.match(legend,/Newly excluded/);assert.match(legend,/Excluded in both/);

  // Results by county: 72 rows, losses first, totals add up to the eligible change; a row zooms both maps.
  await page.waitForSelector('#diffAreas tbody tr');
  assert.equal(await page.locator('#diffAreas tbody tr').count(),72);
  const changes=(await page.locator('#diffAreas tbody tr td:nth-child(4)').allTextContents()).map(t=>Number(t.replace('−','-').replace('±','').replace(/,/g,'')));
  assert.deepEqual(changes,[...changes].sort((x,y)=>x-y),'sorted by change, largest loss first');
  const areas=await page.evaluate(()=>Differences.areas(RunHistory.comparePair(),'county'));
  // Square miles kept to 4 decimals per county: the sum is within a cell of the total.
  assert(Math.abs(areas.totals.change_mi2/(1e4/2589988.110336)-api.statistics.change.eligible)<1,'county changes add up to the total');
  const before=await page.evaluate(()=>RunHistory.view.res);
  await page.locator('#diffAreas tr[data-geoid="55025"]').click();
  await page.waitForFunction(r=>RunHistory.view.res<r,before);
  await page.locator('.diff-areas [data-kind=municipality]').click();
  await page.waitForFunction(()=>document.querySelectorAll('#diffAreas tbody tr').length>1000);

  // Export menu: the report plus four downloads named after the pair.
  await page.locator('#exportComparison').click();
  const links=await page.locator('#compareExportMenu a').evaluateAll(x=>x.map(l=>l.getAttribute('href')));
  assert.equal(links.length,4);
  const n=r=>'run-'+String(r.run_number).padStart(2,'0'),pair=`${n(runA)}-vs-${n(runB)}`;
  for(const [href,file] of links.map((h,i)=>[h,['summary.csv','by-county.csv','by-municipality.csv','difference.tif'][i]])){
   const r=await page.request.get(BASE+href);assert.equal(r.status(),200,href);
   assert.equal(r.headers()['content-disposition'],`attachment; filename="${pair}-${file}"`);
  }
  await page.locator('#compareExportMenu [data-report]').click();
  await page.waitForFunction(()=>document.querySelector('#printDialog').open);
  await page.screenshot({path:'data/processed/comparison-report-dialog.png'});
  await page.locator('#closePrint').click();
  await page.locator('#sideMode').click();
  await page.screenshot({path:'data/processed/comparison-panel.png',fullPage:true});
  assert.deepEqual(errors,[]);
  console.log(`Comparison check passed: ${findings.length} findings, ${api.statistics.classes.newly_excluded.toLocaleString('en-US')} cells newly excluded, 72 counties, downloads named ${pair}-*.`);
 }finally{await browser.close();await removeScenarios(made);}
})().catch(e=>{console.error(e);process.exit(1);});
