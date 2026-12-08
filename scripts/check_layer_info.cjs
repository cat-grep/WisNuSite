// Layer menu → Information against the live catalog. Workspace drafts and note saves are mocked, so nothing is written.
const {chromium}=require('playwright'),assert=require('node:assert/strict'),fs=require('node:fs');
(async()=>{
 const browser=await chromium.launch({headless:true,...(process.env.BROWSER_CHANNEL?{channel:process.env.BROWSER_CHANNEL}:{})});
 try{
  const page=await browser.newPage({viewport:{width:1440,height:1000}}),errors=[];page.on('pageerror',e=>errors.push(e.message));
  let revision=0;await page.route('**/api/workspaces**',async route=>{if(route.request().method()==='GET')return route.fulfill({status:404,json:{detail:'Unknown workspace'}});
   revision++;await route.fulfill({status:route.request().method()==='POST'?201:200,json:{workspace_id:'info-workspace',revision}});});
  // Notes live in this store: info responses show it and note saves write to it.
  const notes={},puts=[];let stale=false,failInfo=false,failNote=false;
  await page.route('**/api/catalog/*/info',async route=>{
   if(failInfo)return route.fulfill({status:500,json:{detail:'Test failure'}});
   const response=await route.fetch(),data=await response.json(),id=data.layer.layer_id;
   data.layer.note=notes[id]||null;if(stale){data.steps[0].source_changed=true;data.steps[1].source_available=false;}
   await route.fulfill({response,json:data});});
  await page.route('**/api/catalog/*/note',async route=>{
   const id=decodeURIComponent(new URL(route.request().url()).pathname.split('/')[3]),text=route.request().postDataJSON().note.trim();puts.push([id,text]);
   if(failNote)return route.fulfill({status:503,json:{detail:'Database unavailable'}});
   notes[id]=text?{text,updated_at:new Date().toISOString()}:null;await route.fulfill({json:{layer_id:id,note:notes[id]}});});
  await page.goto('http://127.0.0.1:8080');await page.waitForFunction(()=>typeof scenario!=='undefined'&&scenario&&catalog.size>0);
  // A two-step prepared layer (buffer, then rasterize) and an imported raster with a source URL.
  const ids=await page.evaluate(()=>{
   const derived=[...catalog.values()].find(l=>l.kind==='derived'&&(l.lineage||[]).map(s=>s.tool).join()==='buffer,rasterize');
   const dataset=[...catalog.values()].find(l=>l.kind==='dataset'&&/https?:\/\//.test(l.source_url||'')&&!l.has_vector);
   mutate(()=>{state.layers.unshift(instance(dataset));state.layers.unshift({...instance(derived),name:'Renamed buffer grid'});});
   return {derived:derived.layer_id,dataset:dataset.layer_id,datasetName:dataset.name,origin:derived.lineage[0].source_name};
  });
  const openInfo=async(index,loaded=true)=>{await page.locator('.compact-layer [data-action=menu]').nth(index).click();
   assert.equal(await page.locator('#layerMenu [data-menu=info] [data-icon=info]').count(),1);
   await page.locator('#layerMenu [data-menu=info]').click();if(loaded)await page.waitForSelector('#layerInfoBody .info-list');};

  await openInfo(0);
  assert.equal(await page.locator('#layerInfoTitle').textContent(),'Renamed buffer grid');
  const body=await page.locator('#layerInfoBody').innerText();
  assert.match(body,/Catalog name/);assert.equal(await page.locator('.info-steps li').count(),2);
  const first=await page.locator('.info-steps li').first().innerText();
  assert.match(first,/^Buffer: /);assert(first.includes('on '+ids.origin),first);assert.match(first,/features/);
  assert.match(await page.locator('.info-steps li').nth(1).innerText(),/Rasterize: EPSG:3071 · 100 m[\s\S]*cells = 1 of/);
  assert(body.includes('Dataset\n'+ids.origin),body);assert.match(body,/Imported\n/);assert.match(body,/EPSG:3071 · 100 m cells/);
  assert.equal(await page.locator('.info-warn').count(),0);
  // Curated documentation of the origin dataset, when the metadata file has any.
  const doc=(await (await page.request.get(`http://127.0.0.1:8080/api/catalog/${ids.derived}/info`)).json()).origin.documentation;
  if(doc?.source_product)assert(body.includes('Product\n'+doc.source_product),body);
  if(doc?.reference)assert(body.includes('Documented in '+doc.reference),body);
  assert.match(body,/Import into this system/i);
  assert(await page.evaluate(()=>{const d=$('layerInfoDialog');return d.scrollWidth<=d.clientWidth+1;}));
  await page.screenshot({path:'data/processed/layer-info-desktop.png'});
  // Notes: Save, reload, save on Escape, a failed save keeps the dialog open, clearing removes the note.
  assert(await page.locator('#saveLayerNote').isDisabled());
  await page.locator('#layerNote').fill('Chosen for the 100 m buffer criterion');assert(!await page.locator('#saveLayerNote').isDisabled());
  await page.locator('#saveLayerNote').click();await page.waitForFunction(()=>/^Saved /.test($('layerNoteStatus').textContent));
  assert.deepEqual(puts.at(-1),[ids.derived,'Chosen for the 100 m buffer criterion']);assert(await page.locator('#saveLayerNote').isDisabled());
  await page.locator('#closeLayerInfo').click();assert(!await page.locator('#layerInfoDialog').evaluate(d=>d.open));
  await openInfo(0);assert.equal(await page.locator('#layerNote').inputValue(),'Chosen for the 100 m buffer criterion');
  await page.locator('#layerNote').fill('Edited, then closed with Escape');await page.keyboard.press('Escape');
  await page.waitForFunction(()=>!$('layerInfoDialog').open);assert.deepEqual(puts.at(-1),[ids.derived,'Edited, then closed with Escape']);
  await openInfo(0);failNote=true;await page.locator('#layerNote').fill('Will fail');await page.locator('#closeLayerInfo').click();
  await page.waitForFunction(()=>/Not saved: Database unavailable/.test($('layerNoteStatus').textContent));
  assert(await page.locator('#layerInfoDialog').evaluate(d=>d.open));assert.match(await page.locator('#toast').textContent(),/could not be saved/);
  failNote=false;await page.locator('#layerNote').fill('');await page.locator('#closeLayerInfo').click();
  await page.waitForFunction(()=>!$('layerInfoDialog').open);assert.deepEqual(puts.at(-1),[ids.derived,'']);assert.equal(notes[ids.derived],null);

  // A step whose input was imported again (or deleted) since it ran is flagged.
  stale=true;
  await openInfo(0);
  const warnings=await page.locator('.info-warn').allInnerTexts();
  assert.equal(warnings.length,2);assert.match(warnings[0],/imported again after this step/);assert.match(warnings[1],/since been deleted/);
  await page.locator('#closeLayerInfo').click();stale=false;

  await openInfo(1);
  assert.equal(await page.locator('.info-steps').count(),0);
  const link=page.locator('#layerInfoBody a[target=_blank]');
  assert.equal(await link.count(),1);assert.match(await link.getAttribute('href'),/^https?:\/\//);assert.equal(await link.getAttribute('rel'),'noopener noreferrer');
  assert.match(await page.locator('#layerInfoBody').innerText(),/File\n[\s\S]*m cells/);
  await page.setViewportSize({width:390,height:844});
  assert(await page.evaluate(()=>{const d=$('layerInfoDialog');return d.scrollWidth<=d.clientWidth+1&&document.documentElement.scrollWidth<=innerWidth;}));
  await page.screenshot({path:'data/processed/layer-info-mobile.png'});
  await page.keyboard.press('Escape');assert(!await page.locator('#layerInfoDialog').evaluate(d=>d.open));

  // A failed request shows an error in the dialog instead of a stale card.
  await page.setViewportSize({width:1440,height:1000});
  failInfo=true;
  await openInfo(1,false);await page.waitForFunction(()=>/Could not load layer information: Test failure/.test($('layerInfoBody').textContent));
  assert.deepEqual(errors,[]);
  console.log(`PASS: Information for a renamed two-step prepared layer (${ids.derived}: parameters, results, origin ${ids.origin}), curated documentation, notes (save, reload, save on Escape, failed save, clear), re-import and deleted-input warnings, an imported raster with its source link (${ids.datasetName}), mobile width, Escape, and a failed request.`);
 }finally{await browser.unrouteAll?.({behavior:'ignoreErrors'}).catch(()=>{});await browser.close();}
})().catch(e=>{console.error(e);process.exit(1)});
