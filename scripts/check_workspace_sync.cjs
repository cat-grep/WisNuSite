// Workspace draft sync against the running stack: edits reach the server draft, stale writes are
// rejected, and a duplicated tab forks its own draft. Creates unsaved drafts only (pruned after 14 days).
const {chromium}=require('playwright'),assert=require('node:assert/strict');
const BASE='http://127.0.0.1:8080';
(async()=>{const browser=await chromium.launch({headless:true,...(process.env.BROWSER_CHANNEL?{channel:process.env.BROWSER_CHANNEL}:{})});try{
 const context=await browser.newContext({viewport:{width:1440,height:1000}}),page=await context.newPage(),errors=[];
 page.setDefaultTimeout(45000);page.on('pageerror',e=>errors.push(e.message));
 const api=async(method,path,data)=>{const r=await page.request.fetch(BASE+path,{method,data});return {status:r.status(),body:await r.json().catch(()=>null)};};
 // jsonb reorders object keys, so compare with sorted keys.
 const canon=v=>Array.isArray(v)?v.map(canon):v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().map(k=>[k,canon(v[k])])):v;
 const key=d=>JSON.stringify(canon({name:d.name,spec:d.spec}));
 // Wait until the server draft for this tab equals the page state; returns the draft.
 const synced=async p=>{let draft,local;for(let i=0;i<50;i++){
  const id=await p.evaluate(()=>sessionStorage.getItem('wisnusite-workspace'));local=await p.evaluate(()=>({name:state.name,spec:spec()}));
  if(id){draft=(await api('GET','/api/workspaces/'+id)).body;if(draft&&key(draft)===key(local))return draft;}
  await p.waitForTimeout(100);}
  assert.fail('draft never matched page: '+JSON.stringify({draft:draft&&key(draft),local}).slice(0,400));};
 await page.goto(BASE);await page.waitForFunction(()=>document.querySelectorAll('.compact-layer').length>0);
 const first=await synced(page);assert.equal(first.scenario_id,null);
 // A manual edit and its Undo each reach the draft with a higher revision.
 await page.locator('#layers [data-field=enabled]').first().uncheck();
 const edited=await synced(page);assert.equal(edited.spec.layers[0].visible,false);assert(edited.revision>first.revision);
 await page.locator('#undo').click();
 const undone=await synced(page);assert.equal(undone.spec.layers[0].visible,true);assert(undone.revision>edited.revision);
 // A writer holding an old revision cannot overwrite the newer draft.
 const stale=await api('PUT','/api/workspaces/'+undone.workspace_id,{name:'stale',spec:edited.spec,revision:edited.revision});
 assert.equal(stale.status,409);assert.equal(stale.body.detail.current_revision,undone.revision);
 assert.equal((await api('GET','/api/workspaces/'+undone.workspace_id)).body.name,undone.name);
 // A duplicated tab copies sessionStorage; its first conflicting write forks a separate draft.
 const twin=await context.newPage();twin.on('pageerror',e=>errors.push(e.message));
 await twin.addInitScript(id=>sessionStorage.setItem('wisnusite-workspace',id),undone.workspace_id);
 await twin.goto(BASE);await twin.waitForFunction(()=>document.querySelectorAll('.compact-layer').length>0);
 await twin.locator('#scenarioName').fill('Twin tab draft');await twin.locator('#scenarioName').press('Enter');
 await page.locator('#scenarioName').fill('Original tab draft');await page.locator('#scenarioName').press('Enter');
 const [a,b]=[await synced(page),await synced(twin)];
 assert.notEqual(a.workspace_id,b.workspace_id);assert.equal(a.name,'Original tab draft');assert.equal(b.name,'Twin tab draft');
 assert.deepEqual(errors,[]);
 console.log('PASS: edits and Undo sync with increasing revisions, stale write rejected, duplicated tab forks its own draft.');
}finally{await browser.close();}})().catch(e=>{console.error(e);process.exit(1);});
