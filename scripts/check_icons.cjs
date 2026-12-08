require('node:fs').mkdirSync('data/processed',{recursive:true});
// Browser smoke test for local Lucide assets and dynamic control rendering.
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
(async()=>{const browser=await chromium.launch({headless:true,...(process.env.BROWSER_CHANNEL?{channel:process.env.BROWSER_CHANNEL}:{})});try{
 const page=await browser.newPage({viewport:{width:1440,height:1000}}),errors=[],external=[];
 page.setDefaultTimeout(30000);page.on('pageerror',e=>errors.push(e.message));
 page.on('request',r=>{if(/^https?:/.test(r.url())&&!r.url().startsWith('http://127.0.0.1:8080/'))external.push(r.url());});
 await page.goto('http://127.0.0.1:8080');await page.waitForFunction(()=>document.querySelectorAll('.compact-layer').length>=3);
 const sprite=await page.request.get('http://127.0.0.1:8080/vendor/lucide/icons.svg');assert(sprite.ok());
 const markup=await sprite.text();assert.equal((markup.match(/<symbol /g)||[]).length,43);
 assert((await (await page.request.get('http://127.0.0.1:8080/vendor/lucide/LICENSE')).text()).includes('ISC License'));
 await page.waitForFunction(()=>document.querySelector('#zoomIn .ui-icon use').getBBox().width>0);
 const audit=async()=>{const icons=await page.locator('.ui-icon').evaluateAll(nodes=>nodes.map(n=>({name:n.dataset.icon,hidden:n.getAttribute('aria-hidden'),focus:n.getAttribute('focusable')})));assert(icons.length>25);for(const icon of icons){assert(markup.includes(`id="${icon.name}"`),icon.name);assert.equal(icon.hidden,'true');assert.equal(icon.focus,'false');}};
 await audit();assert.equal(await page.locator('#calculate [data-icon=play]').count(),1);
 await page.locator('.compact-layer [data-action=menu]').first().click();
 assert.equal(await page.locator('#layerMenu [data-menu=settings] [data-icon=sliders-horizontal]').count(),1);
 await page.locator('#layerMenu [data-menu=settings]').click();await page.locator('#settingsLayers [data-field=mode]').selectOption('add');await page.locator('#closeSettings').click();
 assert.equal(await page.locator('.drag-handle [data-icon=grip-vertical]').count(),await page.locator('.compact-layer').count());
 await page.locator('#addLayer').click();await page.waitForFunction(()=>document.querySelector('#catalogList [data-key]'));assert(await page.locator('#catalogList [data-icon=plus]').count()>0);await page.locator('#closeCatalog').click();
 // Exercise run/progress rendering without submitting a real analysis.
 await page.evaluate(()=>{runJob={job_id:'icon-check',progress:.5};Overlay.renderResults();});
 assert.equal(await page.locator('#calculate [data-icon=info]').count(),1);
 await page.evaluate(()=>{runJob=null;Overlay.renderResults();});assert.equal(await page.locator('#calculate [data-icon=play]').count(),1);
 await audit();await page.screenshot({path:'data/processed/lucide-desktop.png',fullPage:true});
 await page.setViewportSize({width:390,height:844});assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
 await page.locator('#openLeft').click();await page.locator('#collapseLeft').click();await page.locator('#openChat').click();await page.locator('#collapseChat').click();
 await page.screenshot({path:'data/processed/lucide-mobile.png',fullPage:true});
 assert.deepEqual(errors,[]);assert.deepEqual(external,[]);console.log('PASS: local Lucide sprite/license, rendered SVGs, regenerated layer/menu/catalog icons, Run/View progress state, mobile, no remote assets or JS errors.');
}finally{await browser.close();}})().catch(e=>{console.error(e);process.exit(1)});
