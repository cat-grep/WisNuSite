require('node:fs').mkdirSync('data/processed',{recursive:true});
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const BASE='http://127.0.0.1:8080';
const {removeScenarios}=require('./fixtures.cjs');
let created=null;  // the scenario this check stores; deleted afterwards
(async()=>{const browser=await chromium.launch({headless:true,...(process.env.BROWSER_CHANNEL?{channel:process.env.BROWSER_CHANNEL}:{})});try{
 const page=await browser.newPage({viewport:{width:1440,height:1000}});page.setDefaultTimeout(30000);const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto(BASE);await page.waitForFunction(()=>document.querySelectorAll('#countyBoundaries path').length===72);
 await page.waitForFunction(()=>document.querySelectorAll('#layers .compact-layer').length>=3);
 assert.equal(await page.locator('#stateBoundaries path').count(),49);assert.equal(await page.locator('#stateLabels text').count(),49);
 assert.equal(await page.locator('.map .map-legend,.map .north,.map .map-label').count(),0);
 assert.equal(await page.locator('#layerSettings').isVisible(),false);
 assert.equal(await page.locator('#layers [data-field=weight]').count(),0);
 await page.waitForFunction(()=>document.querySelectorAll('#dataLayers image').length>=3);
 // Opening the app starts an unsaved draft; the first Save stores it.
 assert.equal(await page.evaluate(()=>localStorage.getItem('wisnusite-scenario')),null);
 await page.locator('#save').click();await page.waitForFunction(()=>localStorage.getItem('wisnusite-scenario'));
 // Visibility and settings are saved to a new immutable scenario version.
 const scenarioId=await page.evaluate(()=>localStorage.getItem('wisnusite-scenario'));created=scenarioId;
 const before=await (await page.request.get(`${BASE}/api/scenarios/${scenarioId}`)).json();
 await page.locator('#layers [data-field=enabled]').first().uncheck();
 const openSettings=async()=>{await page.locator('.compact-layer [data-action=menu]').first().click();await page.locator('#layerMenu [data-menu=settings]').click();};
 assert.equal(await page.locator('#openSettings').count(),0);await openSettings();assert.equal(await page.locator('#settingsLayers .settings-card').count(),1);
 await page.locator('#settingsLayers [data-field=mode]').selectOption('add');
 await page.locator('#settingsLayers input[type=number][data-field=weight]').fill('6');await page.locator('#settingsLayers input[type=number][data-field=weight]').press('Tab');await page.locator('#closeSettings').click();
 await page.locator('#save').click();await page.waitForFunction(()=>document.querySelector('#save').textContent==='Save');
 const after=await (await page.request.get(`${BASE}/api/scenarios/${scenarioId}`)).json();
 assert.equal(after.version,before.version+1);assert.equal(after.spec.layers[0].visible,false);assert.equal(after.spec.layers[0].weight,6);
 const names=await page.locator('#layers strong').allTextContents();await page.locator('.drag-handle').first().dragTo(page.locator('.compact-layer').nth(2));assert.notDeepEqual(await page.locator('#layers strong').allTextContents(),names);
 await page.locator('#save').click();await page.waitForFunction(()=>document.querySelector('#save').textContent==='Save');
 await page.reload();await page.waitForFunction(()=>document.querySelectorAll('#countyBoundaries path').length===72);
 await page.waitForFunction(()=>document.querySelectorAll('#layers .compact-layer').length>=3);
 assert.notDeepEqual(await page.locator('#layers strong').allTextContents(),names,'Reloaded scenario keeps the saved order');
 await page.locator('#mapSvg').hover();for(let i=0;i<20;i++)await page.mouse.wheel(0,400);await page.waitForTimeout(300);
 assert.equal(Number((await page.locator('#mapSvg').getAttribute('viewBox')).split(' ')[2]),1600);assert(await page.locator('#zoomOut').isDisabled());
 await page.locator('#resetMap').click();await page.screenshot({path:'data/processed/map-first-desktop.png',fullPage:true});
 await openSettings();await page.screenshot({path:'data/processed/map-first-settings.png',fullPage:true});await page.locator('#closeSettings').click();
 await page.locator('#mapInfo').click();assert(await page.locator('#boundaryStatus').isVisible());await page.locator('#closeInfo').click();
 await page.setViewportSize({width:390,height:844});assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));await page.locator('#openLeft').click();await openSettings();assert(await page.locator('#closeSettings').isVisible());await page.locator('#closeSettings').click();await page.locator('#collapseLeft').click();
 await page.screenshot({path:'data/processed/map-first-mobile.png',fullPage:true});assert.deepEqual(errors,[]);console.log('PASS: CONUS, labels, real layer images, per-layer settings from menu, versioned save, drag reorder, reload, bounded navigation, mobile.');
}finally{await browser.close();await removeScenarios([created]);}})().catch(e=>{console.error(e);process.exit(1)});
