// Real UI / mocked job transport: no database writes, including cancellation races.
const {chromium}=require('playwright'),assert=require('node:assert/strict'),fs=require('node:fs');
(async()=>{
 const browser=await chromium.launch({headless:true,...(process.env.BROWSER_CHANNEL?{channel:process.env.BROWSER_CHANNEL}:{})});
 try{
  const page=await browser.newPage({viewport:{width:1440,height:1000}}),errors=[];page.on('pageerror',e=>errors.push(e.message));
  // Workspace drafts stay local too: this check injects catalog entries the database does not have.
  let draftRevision=0;await page.route('**/api/workspaces**',async route=>{if(route.request().method()==='GET')return route.fulfill({status:404,json:{detail:'Unknown workspace'}});
   draftRevision++;await route.fulfill({status:route.request().method()==='POST'?201:200,json:{workspace_id:'activity-workspace',revision:draftRevision}});});
  await page.goto('http://127.0.0.1:8080');await page.waitForFunction(()=>typeof scenario!=='undefined'&&scenario&&state.layers.length>0);await page.waitForSelector('#countyBoundaries path');
  let status='running',cancelPosts=0,submissions=[],abortSubmission=false,abortPoll=false,cancelFails=false;
  const job=()=>({job_id:'test-job',status,progress:.3,message:'Reading input masks',output:{},error:status==='failed'?'Test preparation failed':null});
  await page.route('**/api/tools/**',async route=>{
   submissions.push({path:new URL(route.request().url()).pathname,key:route.request().headers()['idempotency-key']});
   if(abortSubmission){abortSubmission=false;await route.abort();return;}
   await route.fulfill({json:job()});
  });
  await page.route('**/api/jobs/**',async route=>{
   if(route.request().method()==='POST'){cancelPosts++;if(cancelFails){cancelFails=false;await route.abort();return;}}
   else if(abortPoll){abortPoll=false;await route.abort();return;}
   await route.fulfill({json:job()});
  });
  const launch=()=>page.evaluate(()=>{
   Activity.begin('Test preparation');window.activityTest=Activity.job('/api/tools/test',{value:1},'Buffer schools').then(()=>Activity.finish('Completed','Output retained.')).catch(e=>Activity.fail(e));
  });
  const finished=()=>page.waitForFunction(()=>!Activity.active);
  await launch();await page.waitForFunction(()=>document.querySelector('#activityPercent').textContent.includes('30%'));
  await page.locator('#activityWait').click();assert(await page.locator('#activityBadge').isVisible());
  await page.locator('#activityBadge').click();assert(await page.locator('#activityPanel').isVisible());
  fs.mkdirSync('data/processed',{recursive:true});await page.screenshot({path:'data/processed/activity-progress.png'});
  cancelFails=true;await page.locator('#activityCancel').click();await page.getByRole('button',{name:'Retry cancellation'}).waitFor();
  await page.locator('#activityCancel').click();assert(await page.locator('#activityCancel').isDisabled());
  assert(await page.evaluate(()=>Activity.active),'cancellation request is not terminal');status='cancelled';await finished();assert.equal(cancelPosts,2);
  // Recovery of uncertain submission must preserve the idempotency key.
  submissions=[];status='running';abortSubmission=true;await launch();
  await page.waitForFunction(()=>document.querySelector('#activityStatus').textContent.includes('Recovering'));
  await page.locator('#activityCancel').click();
  while(submissions.length<2)await new Promise(r=>setTimeout(r,100));
  assert.equal(submissions[0].key,submissions[1].key);
  status='completed';await finished();assert.equal(await page.locator('#activityStage').textContent(),'Completed');
  // Status loss does not report a failed or cancelled job.
  status='running';abortPoll=true;await launch();await page.waitForFunction(()=>document.querySelector('#activityStatus').textContent.includes('Status unavailable'));
  assert(await page.evaluate(()=>Activity.active));status='failed';await finished();assert((await page.locator('#activityStatus').textContent()).includes('Test preparation failed'));
  // Actual Run pre-processing cancels its child job and never submits rasterize/overlay.
  let overlayPosts=0;await page.route('**/api/runs',async route=>{if(route.request().method()==='POST'){overlayPosts++;await route.fulfill({json:job()});}else await route.continue();});
  status='running';submissions=[];
  await page.evaluate(()=>{
   const source={layer_id:'activity-school',name:'Activity schools',has_vector:true,geometry_type:'point',raster_semantics:null};catalog.set(source.layer_id,source);
   const l=instance(source,'exclude');state.layers=[l];render();window.pipelineTest=Overlay.prepareAndRun([],[l]);
  });
  await page.waitForFunction(()=>document.querySelector('#activityStage').textContent==='Buffer: Activity schools');
  await page.locator('#activityCancel').click();status='cancelled';await finished();
  assert.equal(overlayPosts,0);assert.deepEqual(submissions.map(s=>s.path),['/api/tools/buffer']);
  // Successful preparation arriving after a manual edit must not start a run or overwrite it.
  await page.unroute('**/api/tools/**');status='running';let prepared;
  await page.route('**/api/tools/**',async route=>{await route.fulfill({json:job()});});
  await page.unroute('**/api/jobs/**');
  await page.route('**/api/jobs/**',async route=>{await route.fulfill({json:{...job(),output:{layer:prepared}}});});
  prepared={layer_id:'activity-mask',name:'Prepared mask',has_vector:false,raster_semantics:'mask',overlay_ready:true};
  await page.evaluate(()=>{
   const source={layer_id:'activity-area',name:'Activity area',has_vector:true,geometry_type:'polygon',raster_semantics:null};catalog.set(source.layer_id,source);
   const l=instance(source,'exclude');state.layers=[l];render();window.pipelineTest=Overlay.prepareAndRun([l]);
  });
  await page.waitForFunction(()=>document.querySelector('#activityStage').textContent==='Rasterize: Activity area');
  await page.evaluate(()=>mutate(()=>state.name='Manual edit preserved'));status='completed';await finished();
  assert.equal(overlayPosts,0);assert.equal(await page.evaluate(()=>state.name),'Manual edit preserved');
  assert((await page.locator('#activityStatus').textContent()).includes('workspace changed'));
  // Mobile panel remains within viewport.
  await page.setViewportSize({width:390,height:844});const bounds=await page.locator('#activityPanel').boundingBox();assert(bounds.x>=0&&bounds.x+bounds.width<=390);
  assert.deepEqual(errors,[]);console.log('PASS: progress, minimize/reopen, cancellation acknowledgment/retry, submission idempotency, connection recovery, preparation cancellation, stale workspace and mobile layout.');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1);});
