// Assistant preparation end to end (M2): the same threshold → buffer chain made with the layer tools and by the
// assistant must give identical grids; then the assistant repeats the buffer with another distance and describes
// the layer. Needs the live stack with the API in fixture mode (ASSISTANT_INTERPRETER=fixture); deletes what it makes.
const {chromium}=require('playwright'),assert=require('node:assert/strict'),{execFileSync}=require('node:child_process');
const {liveStatus,livePage}=require('../evals/assistant/v2/extension-harness.cjs');
const API=process.env.ASSISTANT_API||'http://127.0.0.1:8000',LINES='Transmission Network';
const intent=(...actions)=>JSON.stringify({actions});
const sql=query=>execFileSync('docker',['compose','exec','-T','db','sh','-c',`psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Atc "${query}"`],{encoding:'utf8'}).trim();
const digest=layerId=>sql(`SELECT raster_table FROM app.layers WHERE layer_id = '${layerId}'`).replace(/^(.*)$/,t=>sql(`SELECT md5(string_agg(encode(ST_AsBinary(rast),'hex'), '' ORDER BY rid)) FROM ${t}`));

(async()=>{
 const unavailable=await liveStatus();if(unavailable){console.error('SKIP: '+unavailable);process.exitCode=2;return;}
 const browser=await chromium.launch({headless:true,...(process.env.BROWSER_CHANNEL?{channel:process.env.BROWSER_CHANNEL}:{})});
 const roots=[];
 try{
  const calls=[],errors=[],page=await livePage(browser,calls,errors);page.setDefaultTimeout(180000);
  await page.evaluate(name=>{const by=new Map([...catalog.values()].map(l=>[l.name,l]));Scenarios.startDraft('Prepare check',[{...instance(by.get(name)),color:PALETTE[0]}]);render();},LINES);
  const row=name=>page.locator('.compact-layer').filter({has:page.locator('strong',{hasText:name})}).first();
  const finished=()=>page.waitForFunction(()=>!Activity.active);
  const tool=async(layer,menu,fill)=>{await row(layer).locator('[data-action=menu]').click();await page.locator(`#layerMenu [data-menu=${menu}]`).click();
   await fill();const out=await page.locator('#toolOutput').inputValue();await page.locator('#createTool').click();await finished();await row(out).waitFor();return out;};

  // By hand: Threshold voltage ≥ 345, Buffer 1 mi, Rasterize (cell center).
  const high=await tool(LINES,'threshold',async()=>{await page.locator('.tool-field').selectOption('voltage');await page.locator('.tool-op').selectOption('>=');await page.locator('.tool-value').fill('345');});
  const buffered=await tool(high,'buffer',async()=>{await page.locator('#toolDistance').fill('1');await page.locator('#toolUnit').selectOption('mi');});
  const grid=await tool(buffered,'rasterize',async()=>{});
  const manual=await page.evaluate(name=>{const l=state.layers.find(x=>x.name===name);return catalog.get(l.layerId);},grid);roots.push(manual.lineage[1].source_layer_id);

  // The assistant: the same two steps; the 100 m grid step is added for it.
  const turn=async(text,review=true)=>{const n=await page.locator('.assistant-result').count(),plans=await page.locator('[aria-label="Operation plan"]').count();
   await page.locator('#chatInput').fill(text);await page.locator('#chatInput').press('Enter');
   if(review){await page.waitForFunction(k=>document.querySelectorAll('[aria-label="Operation plan"]').length>k,plans);const shown=await page.locator('[aria-label="Operation plan"]').last().innerText();
    await page.getByRole('button',{name:'Apply changes',exact:true}).last().click();
    await page.waitForFunction(k=>document.querySelectorAll('.assistant-result').length>k&&!assistantUI.busy,n);return {shown,text:await page.locator('.assistant-result').last().innerText()};}
   await page.waitForFunction(k=>document.querySelectorAll('.assistant-result').length>k&&!assistantUI.busy,n);return {text:await page.locator('.assistant-result').last().innerText()};};
  const before=await page.evaluate(()=>state.layers.length);
  const made=await turn(intent({kind:'prepare_layer',source:LINES,mode:'exclude',steps:[{tool:'threshold',logic:'AND',rules:[{field:'voltage',op:'>=',value:345}]},{tool:'buffer',distance:1,unit:'mi'}]}));
  assert.match(made.shown,new RegExp(`Threshold on ${LINES}`));assert.match(made.shown,/Buffer: 1 mi/);assert.match(made.shown,/100 m grid \(on the previous step\)[\s\S]*added automatically/);
  assert.match(made.text,new RegExp(`Prepared from ${LINES}`),made.text);assert.match(made.text,/added as a new exclude layer/);
  const ai=await page.evaluate(()=>{const l=state.layers[0];return {instance:l,layer:catalog.get(l.layerId)};});roots.push(ai.layer.lineage[1].source_layer_id);
  assert.equal(await page.evaluate(()=>state.layers.length),before+1,'only the final grid is added to the map');
  assert.equal(ai.instance.mode,'exclude');assert(ai.layer,'the page catalog knows the new layer');
  const steps=layer=>layer.lineage.map(s=>[s.tool,s.params]);
  assert.deepEqual(steps(ai.layer),steps(manual),'same recorded steps and settings');
  assert.equal(digest(ai.layer.layer_id),digest(manual.layer_id),'identical grids');
  assert.equal(await page.locator('#activityTitle').textContent(),'Prepare layer (assistant)');

  // Repeat the buffer with 2 mi: the grid is made again and the map layer switches; its settings stay.
  // Both chains now carry the same default name, so asking by name gets a question, not a guess.
  assert.equal(manual.name,ai.layer.name,'the browser and the assistant propose the same names');
  const asked=await turn(intent({kind:'redo_step',instance:ai.instance.name,step:'buffer',changes:{distance:2}}),false);
  assert.match(asked.text,/Several layers in the current map match/,asked.text);assert.equal(await page.evaluate(id=>state.layers.find(x=>x.id===id).layerId,ai.instance.id),ai.instance.layerId);
  const redo=await turn(intent({kind:'redo_step',instance:ai.instance.id,step:'buffer',changes:{distance:2}}));
  assert.match(redo.shown,/Switches to the layer prepared again/);assert.match(redo.text,new RegExp(`${ai.instance.name.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')} now uses`),redo.text);
  const again=await page.evaluate(id=>{const l=state.layers.find(x=>x.id===id);return {instance:l,layer:catalog.get(l.layerId)};},ai.instance.id);
  assert.notEqual(again.layer.layer_id,ai.layer.layer_id);assert.deepEqual({...again.instance,layerId:ai.instance.layerId},ai.instance);
  assert.equal(again.layer.lineage[1].source_layer_id,ai.layer.lineage[1].source_layer_id,'the threshold output is reused');
  assert.deepEqual(again.layer.lineage[1].params,{distance:2,unit:'mi'});

  // A description reads the record: no review card, no write.
  const writes=calls.length,described=await turn(intent({kind:'describe_layer',instance:ai.instance.id}),false);
  assert.match(described.text,/prepared from Transmission Network in 3 steps/);assert.match(described.text,/Threshold: voltage ≥ 345/);assert.match(described.text,/Buffer: 2 mi/);
  assert.deepEqual(calls.slice(writes).filter(c=>!c.startsWith('POST /api/assistant')),[],'a description writes nothing');
  assert.deepEqual(errors,[]);
  console.log(`PASS: manual and assistant threshold → buffer → grid give identical rasters (${manual.layer_id} = ${ai.layer.layer_id}), review shows the automatic grid step, only the result is added, same default names, a same-named layer gets a question, a repeated buffer switches the layer and keeps its settings, a description writes nothing.`);
 }finally{
  for(const id of roots)await fetch(`${API}/api/catalog/${id}`,{method:'DELETE'}).catch(()=>{});
  await browser.close();
 }
})().catch(e=>{console.error(e);process.exitCode=1;});
