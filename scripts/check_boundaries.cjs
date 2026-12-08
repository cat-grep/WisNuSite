require('node:fs').mkdirSync('data/processed',{recursive:true});
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const BASE='http://127.0.0.1:8080';
(async()=>{
 const browser=await chromium.launch({headless:true,...(process.env.BROWSER_CHANNEL?{channel:process.env.BROWSER_CHANNEL}:{})});
 try{
  const page=await browser.newPage({viewport:{width:1440,height:1000}}),errors=[];page.setDefaultTimeout(30000);
  page.on('pageerror',e=>errors.push(e.message));
  const response=await page.request.get(`${BASE}/api/boundaries`);assert.equal(response.status(),200);
  const data=await response.json();assert.equal(data.features.filter(f=>f.properties.kind==='county').length,72);
  const wi=data.features.find(f=>f.id==='state-55');assert(wi);
  const coordinate=wi.geometry.coordinates.flat(2)[0];assert(coordinate[0]<-86&&coordinate[0]>-94);assert(coordinate[1]>42&&coordinate[1]<48);
  const catalog=await (await page.request.get(`${BASE}/api/layers?limit=500`)).json();
  const refs=catalog.items.filter(i=>i.dataset_id.startsWith('admin_'));assert.equal(refs.length,4);assert(refs.some(i=>i.dataset_id==='admin_municipalities'));
  const countries=data.features.filter(f=>f.properties.kind==='country');assert(countries.some(f=>f.properties.geoid==='CAN'));assert(!countries.some(f=>f.properties.geoid==='USA'));
  assert(refs.every(i=>i.available&&i.has_vector&&!i.has_raster));
  await page.goto(BASE);await page.waitForFunction(()=>document.querySelectorAll('#countyBoundaries path').length===72);
  await page.waitForFunction(()=>document.querySelectorAll('#layers .compact-layer').length>=1);
  assert.equal(await page.locator('#stateOutline').count(),0);
  await page.locator('#toggleTable').click();await page.locator('#tableLayer').selectOption('admin:county');
  assert.equal(await page.locator('#tableBody tbody tr').count(),72);
  assert((await page.locator('#tableBody').textContent()).includes('Dane'));
  await page.locator('#toggleTable').click();
  // A click describes the 100 m cell: every workspace layer (hidden ones too), the place, and external map links.
  for(const box of await page.locator('#layers [data-field=enabled]').all())await box.uncheck();
  await page.locator('path[data-kind=county][data-geoid="55025"]').click();
  await page.waitForFunction(()=>document.querySelector('#boundaryName').textContent==='Dane County');
  assert.equal(await page.locator('#mapPopup tbody tr').count(),await page.locator('#layers .compact-layer').count());
  assert.deepEqual(await page.locator('#mapPopup .popup-links a').allTextContents(),['Street View','Google Earth']);
  assert((await page.locator('#mapPopup .popup-links a').first().getAttribute('href')).startsWith('https://www.google.com/maps/@?api=1&map_action=pano'));
  assert.equal(await page.locator('#mapPopup dl').count(),0,'no boundary attribute list');
  await page.locator('#closePopup').click();
  // Cities, towns and villages load on demand.
  await page.locator('#showMunicipalities').check();await page.waitForFunction(()=>document.querySelectorAll('#municipalBoundaries path').length===1913);
  await page.locator('#showMunicipalities').uncheck();assert.equal(await page.locator('#municipalBoundaries').isVisible(),false);
  const initial=await page.locator('#mapSvg').getAttribute('viewBox');await page.locator('#zoomIn').click();assert.notEqual(await page.locator('#mapSvg').getAttribute('viewBox'),initial);
  await page.locator('#resetMap').click();assert.equal(await page.locator('#mapSvg').getAttribute('viewBox'),initial);
  await page.locator('#showCounties').uncheck();assert.equal(await page.locator('#countyBoundaries').isVisible(),false);await page.locator('#showCounties').check();
  await page.screenshot({path:'data/processed/real-boundaries-desktop.png',fullPage:true});
  await page.setViewportSize({width:390,height:844});assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await page.screenshot({path:'data/processed/real-boundaries-mobile.png',fullPage:true});
  await page.route('**/api/boundaries',route=>route.fulfill({status:503,body:'unavailable'}));await page.reload();
  await page.waitForFunction(()=>!document.querySelector('#retryBoundaries').hidden);assert.equal(await page.locator('#mapSvg path').count(),0);
  await page.unroute('**/api/boundaries');await page.locator('#retryBoundaries').click();await page.waitForFunction(()=>document.querySelectorAll('#countyBoundaries path').length===72);
  assert.deepEqual(errors,[]);console.log('PASS: boundary API, countries, 72 real counties, attributes, boundary popup, navigation, mobile, error/retry.');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1)});
