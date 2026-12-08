// Layer information → Prepare again, with real preparation jobs. Creates a threshold → buffer → rasterize
// chain through the API and deletes it, with every layer prepared again from it. Workspace drafts are mocked.
const {chromium}=require('playwright'),assert=require('node:assert/strict'),{removeLayers}=require('./fixtures.cjs');
const BASE='http://127.0.0.1:8080',LINES='Transmission Network';
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
(async()=>{
 const browser=await chromium.launch({headless:true,...(process.env.BROWSER_CHANNEL?{channel:process.env.BROWSER_CHANNEL}:{})});
 let root=null;
 try{
  const page=await browser.newPage({viewport:{width:1440,height:1000}}),errors=[];page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(180000);
  let revision=0;await page.route('**/api/workspaces**',async route=>{if(route.request().method()==='GET')return route.fulfill({status:404,json:{detail:'Unknown workspace'}});
   revision++;await route.fulfill({status:route.request().method()==='POST'?201:200,json:{workspace_id:'redo-workspace',revision}});});
  // The re-import case: the first step's input is reported as imported again.
  let stale=false;await page.route('**/api/catalog/*/info',async route=>{const response=await route.fetch(),data=await response.json();if(stale)data.steps[0].source_changed=true;await route.fulfill({response,json:data});});
  const posts=[];page.on('request',r=>{if(r.method()==='POST'&&r.url().includes('/api/tools/'))posts.push(r.url().split('/').pop());});
  const call=async(method,path,data)=>{const r=await page.request.fetch(BASE+path,{method,data});assert(r.ok(),`${method} ${path}: ${r.status()}`);return r.json();};
  const prepare=async(tool,source,name,params)=>{
   const job=await call('POST','/api/tools/'+tool,{source_layer_id:source,name,params});
   for(;;){const j=await call('GET','/api/jobs/'+job.job_id);if(j.status==='completed')return j.output.layer;if(!['queued','running'].includes(j.status))throw new Error(`${tool}: ${j.error}`);await sleep(700);}
  };
  const lines=(await call('GET','/api/catalog')).items.find(l=>l.name===LINES),stamp='Redo check '+Date.now();
  const high=await prepare('threshold',lines.layer_id,`${stamp} · 345 kV`,{logic:'AND',input:'vector',rules:[{field:'voltage',op:'>=',value:345}]});root=high.layer_id;
  const buffer=await prepare('buffer',high.layer_id,`${stamp} · Buffer 1 mi`,{distance:1,unit:'mi'});
  const grid=await prepare('rasterize',buffer.layer_id,`${stamp} · Buffer 1 mi · 100 m grid`,{all_touched:false});

  await page.goto(BASE);await page.waitForFunction(()=>typeof scenario!=='undefined'&&scenario&&catalog.size>0);
  const id=await page.evaluate(gridId=>{const l={...instance(catalog.get(gridId),'add'),name:'Lines criterion',weight:2,invert:true};mutate(()=>state.layers.unshift(l));return l.id;},grid.layer_id);
  const current=()=>page.evaluate(id=>{const l=state.layers.find(x=>x.id===id),c=catalog.get(l.layerId);
   return {layerId:l.layerId,name:l.name,mode:l.mode,weight:l.weight,invert:l.invert,catalogName:c.name,steps:c.lineage.map(s=>({tool:s.tool,params:s.params,source:s.source_layer_id}))};},id);
  const openInfo=async()=>{await page.locator('.compact-layer [data-action=menu]').first().click();await page.locator('#layerMenu [data-menu=info]').click();await page.waitForSelector('#layerInfoBody .info-steps');};
  const openStep=async i=>{await openInfo();assert.equal(await page.locator('.info-redo').count(),3);await page.locator('.info-redo').nth(i).click();await page.waitForFunction(()=>$('toolDialog').open);};
  const finished=async()=>{await page.waitForFunction(()=>!Activity.active);assert.equal(await page.locator('#activityStage').textContent(),'Completed',await page.locator('#activityStatus').textContent());};

  // A chain: the buffer goes from 1 mi to 2 mi; the threshold output is reused and the grid is made again.
  await openStep(1);
  assert.equal(await page.locator('#layerInfoDialog').evaluate(d=>d.open),false,'the card closes first');
  assert.equal(await page.locator('#toolTitle').textContent(),'Buffer · Prepare again');
  assert(await page.locator('#toolSource').isDisabled());assert.equal(await page.locator('#toolSource option').textContent(),high.name);
  assert.equal(await page.locator('#toolDistance').inputValue(),'1');assert.equal(await page.locator('#toolUnit').inputValue(),'mi');
  assert.equal(await page.locator('#toolOutput').inputValue(),buffer.name);assert.equal(await page.locator('#createTool').textContent(),'Prepare again');
  await page.locator('#toolDistance').fill('2');posts.length=0;await page.locator('#createTool').click();await finished();
  assert.deepEqual(posts,['buffer','rasterize']);
  const chain=await current();
  assert.notEqual(chain.layerId,grid.layer_id);
  assert.deepEqual([chain.name,chain.mode,chain.weight,chain.invert],['Lines criterion','add',2,true],'the workspace layer keeps its settings');
  assert.deepEqual(chain.steps.map(s=>s.tool),['threshold','buffer','rasterize']);
  assert.equal(chain.steps[1].source,high.layer_id,'the threshold output is reused');
  assert.deepEqual(chain.steps[1].params,{distance:2,unit:'mi'});assert.deepEqual(chain.steps[2].params,{all_touched:false});
  assert.equal(chain.catalogName,`${stamp} · Buffer 2 mi · 100 m grid`,'names follow the new distance');
  assert(await page.evaluate(id=>catalog.has(id),grid.layer_id),'the previous layer stays in the catalog');
  assert.match(await page.locator('#activityStatus').textContent(),/2 steps prepared again/);
  await page.locator('#undo').click();assert.equal((await current()).layerId,grid.layer_id,'one Undo step restores the previous layer');
  await page.locator('#redo').click();assert.equal((await current()).layerId,chain.layerId);

  // A single step: the last one, now with all touched cells; nothing before it runs again.
  await openStep(2);assert.equal(await page.locator('#toolTouched').isChecked(),false);
  await page.locator('#toolTouched').check();posts.length=0;await page.locator('#createTool').click();await finished();
  assert.deepEqual(posts,['rasterize']);const single=await current();
  assert.equal(single.steps[2].source,chain.steps[2].source);assert.deepEqual(single.steps[2].params,{all_touched:true});
  assert.match(await page.locator('#activityStatus').textContent(),/1 step prepared again/);

  // The re-import warning offers the same action with the recorded settings; Cancel changes nothing.
  stale=true;await openInfo();
  const again=page.locator('.info-steps li').first().locator('.info-redo');
  assert.match(await again.textContent(),/Prepare again with the new data/);await again.click();await page.waitForFunction(()=>$('toolDialog').open);
  assert.equal(await page.locator('#toolTitle').textContent(),'Threshold · Prepare again');assert.equal(await page.locator('#toolSource option').textContent(),LINES);
  await page.waitForSelector('.tool-rule');
  assert.deepEqual([await page.locator('.tool-field').inputValue(),await page.locator('.tool-op').inputValue(),await page.locator('.tool-value').inputValue()],['voltage','>=','345']);
  const before=await current();posts.length=0;await page.locator('#closeTool').click();stale=false;
  assert.equal(await page.locator('#toolDialog').evaluate(d=>d.open),false);assert.deepEqual(posts,[]);assert.deepEqual(await current(),before);

  // The ordinary tool dialog is back to normal afterwards: workspace sources, editable, Create.
  await page.locator('.compact-layer [data-action=menu]').first().click();await page.locator('#layerMenu [data-menu=threshold]').click();
  assert(!await page.locator('#toolSource').isDisabled());assert.equal(await page.locator('#createTool').textContent(),'Create');
  assert.equal(await page.locator('#toolTitle').textContent(),'Threshold');await page.locator('#closeTool').click();
  assert.deepEqual(errors,[]);
  console.log('PASS: Prepare again for a chain (buffer 1 → 2 mi, grid repeated, threshold reused, names follow, settings kept, one Undo step), a single last step, the re-import warning with recorded settings, cancellation, and the normal tool dialog afterwards.');
 }finally{if(root)await removeLayers([root]);await browser.close();}
})().catch(e=>{console.error(e);process.exit(1)});
