// History & compare: run list, hidden runs and the two-run comparison.
const RunHistory=(()=>{
let runs=[],selectedRuns=[],compareMode='side',diffKey=null;
async function loadRuns(){try{runs=(await api('GET','/api/runs')).items;}catch(error){toast(error.message);}renderHistory();}
function openView(compare){
 $('workspace').hidden=compare;$('comparePage').hidden=!compare;
 $('workspaceTab').classList.toggle('active',!compare);$('compareTab').classList.toggle('active',compare);
 $('workspaceTab').setAttribute('aria-current',compare?'false':'page');$('compareTab').setAttribute('aria-current',compare?'page':'false');
 if(compare)loadRuns();
 placeChat();
 PrintControls.update();
}
// The assistant panel goes with the open page and keeps its conversation; on Compare it answers about the compared runs.
function placeChat(){
 const compare=!$('comparePage').hidden;
 (compare?$('comparePage'):$('workspace')).append($('rightSplit'),$('chat'));
 $('comparePage').classList.toggle('with-chat',compare&&!$('chat').hidden);
 $('compareChat').hidden=!compare||!$('chat').hidden;
 $('chatInput').placeholder=compare?'Ask about the compared runs…':'Describe a change…';
 $('assistantIntro').textContent=compare?'Ask how two runs differ, where, and why; or have the assistant select runs, switch the view or open the comparison report. Map changes are made on the Map tab.'
  :'Edit layers on the left or describe changes here — both update the same scenario. Nothing changes until you approve the plan.';
 $('compareSuggestions').hidden=!compare;$('compareSuggestions').previousElementSibling.hidden=compare;
}
$('compareChat').innerHTML=uiIcon('message-circle')+'<span>Assistant</span>';
// Reopens the panel exactly as the Map page's own button does (width, splitter and placement).
$('compareChat').onclick=()=>{$('openChat').click();$('chatInput').focus();};
$('workspaceTab').onclick=()=>openView(false);$('compareTab').onclick=()=>openView(true);
function renderHistory(){
 $('historyCount').textContent=runs.length;
 $('historyList').innerHTML=runs.length?runs.map(r=>{const c=r.summary.cells;return `<label class="run-card ${selectedRuns.includes(r.run_id)?'chosen':''}"><input type="checkbox" data-run="${esc(r.run_id)}" ${selectedRuns.includes(r.run_id)?'checked':''} ${selectedRuns.length===2&&!selectedRuns.includes(r.run_id)?'disabled':''}><span><strong>${esc(runLabel(r))}</strong><small>${esc(new Date(r.created_at).toLocaleString('en-US'))} · version ${r.scenario_version}</small><small>${r.inputs.length} input${r.inputs.length===1?'':'s'} · ${pct(c.eligible,c.in_scope)} eligible · ${pct(c.excluded,c.in_scope)} excluded</small><span class="run-actions"><button type="button" class="run-show run-icon" data-show="${esc(r.run_id)}" title="Show on map" aria-label="Show ${esc(runLabel(r))} on map">${uiIcon('map')}</button><button type="button" class="run-show run-icon" data-hide="${esc(r.run_id)}" title="Hide from Run history" aria-label="Hide ${esc(runLabel(r))}">${uiIcon('eye-off')}</button><button type="button" class="run-show run-icon" data-export="${esc(r.run_id)}" aria-haspopup="menu" title="Export" aria-label="Export ${esc(runLabel(r))}">${uiIcon('download')}</button><button type="button" class="icon list-delete" data-delete-run="${esc(r.run_id)}" title="Delete run permanently" aria-label="Delete ${esc(runLabel(r))}">${uiIcon('trash-2')}</button></span></span></label>`;}).join(''):'<div class="history-empty">No runs yet.<br>Use Run overlay on the Map to save your first result.</div>';
 $('selectionStatus').textContent=`${selectedRuns.length} of 2 selected${selectedRuns.length===2?' · Uncheck a run to replace it':''}`;
 renderComparison();
}
$('historyList').onchange=e=>{const id=e.target.dataset.run;if(!id)return;if(e.target.checked&&selectedRuns.length<2)selectedRuns.push(id);else selectedRuns=selectedRuns.filter(x=>x!==id);renderHistory();};
// Drop a run from this page's state after it is hidden or deleted.
function forgetRun(id){runs=runs.filter(r=>r.run_id!==id);selectedRuns=selectedRuns.filter(x=>x!==id);if(result?.run.run_id===id)result=null;$('mapPopup').hidden=true;$('comparePopup').hidden=true;render();renderHistory();}
// Permanent: the run row, its job and its result raster are removed.
function askDeleteRun(row,run,done,cancel=done){
 confirmInPlace(row,`<strong>Delete ${esc(runLabel(run))} permanently?</strong> Its result raster is removed; this cannot be undone.`,async()=>{
  try{await api('DELETE','/api/runs/'+run.run_id);toast(`Deleted ${runLabel(run)}.`);await done();return true;}
  catch(error){toast(error.message);return false;}
 },cancel);
}
$('historyList').onclick=async e=>{
 const button=e.target.closest('[data-show],[data-hide],[data-delete-run],[data-export]');if(!button)return;e.preventDefault();
 if(button.dataset.export){const run=runs.find(r=>r.run_id===button.dataset.export);if(run)RunExport.open(button,run);return;}
 if(button.dataset.show){result={run:runs.find(r=>r.run_id===button.dataset.show)};resultVisible=true;openView(false);render();return;}
 const id=button.dataset.hide||button.dataset.deleteRun,run=runs.find(r=>r.run_id===id);
 if(!run)return;
 if(button.dataset.deleteRun){askDeleteRun(button.closest('.run-card'),run,()=>forgetRun(id),renderHistory);return;}
 button.disabled=true;
 try{await api('PATCH','/api/runs/'+id+'/visibility',{hidden:true});forgetRun(id);toast('Run hidden. Restore or delete it from Hidden runs.');}
 catch(error){button.disabled=false;toast(error.message);}
};
// Both maps share one centre and resolution (metres per pixel), so they pan and zoom together.
const cmp={cx:0,cy:0,res:0,key:null,timer:null};
let savedRunsRequest=0,savedRunsTimer=null,hiddenRuns=[];
async function browseSavedRuns(){
 const request=++savedRunsRequest,q=$('savedRunsQuery').value.trim();
 if(!hiddenRuns.length)$('savedRunsStatus').textContent='Loading…';
 try{
  const response=await api('GET','/api/runs?hidden=true&q='+encodeURIComponent(q));
  if(request!==savedRunsRequest)return;
  hiddenRuns=response.items;
  $('savedRunsStatus').textContent=hiddenRuns.length?'Most recent first; showing up to 200.':q?'No hidden runs match this filter.':'No hidden runs.';
  $('savedRunsResults').innerHTML=hiddenRuns.map(r=>{const c=r.summary.cells;return `<div class="list-item" data-id="${esc(r.run_id)}"><div class="list-main"><strong>${esc(runLabel(r))}</strong><span>${esc(new Date(r.created_at).toLocaleString())} · version ${r.scenario_version} · ${r.inputs.length} input${r.inputs.length===1?'':'s'} · ${pct(c.eligible,c.in_scope)} eligible</span></div><button type="button" data-restore="${esc(r.run_id)}">Restore</button><button type="button" class="icon list-delete" data-delete-run="${esc(r.run_id)}" title="Delete run permanently" aria-label="Delete ${esc(runLabel(r))}">${uiIcon('trash-2')}</button></div>`;}).join('');
 }catch(error){if(request===savedRunsRequest)$('savedRunsStatus').textContent=error.message;}
}
$('browseSavedRuns').onclick=()=>{hiddenRuns=[];$('savedRunsQuery').value='';$('savedRunsResults').replaceChildren();$('savedRunsDialog').showModal();browseSavedRuns();};
$('closeSavedRuns').onclick=()=>$('savedRunsDialog').close();
$('savedRunsQuery').oninput=()=>{clearTimeout(savedRunsTimer);savedRunsTimer=setTimeout(browseSavedRuns,250);};
$('savedRunsResults').onclick=async e=>{
 const del=e.target.closest('[data-delete-run]');
 if(del){const run=hiddenRuns.find(r=>r.run_id===del.dataset.deleteRun);if(run)askDeleteRun(del.closest('.list-item'),run,browseSavedRuns);return;}
 const button=e.target.closest('[data-restore]');if(!button)return;button.disabled=true;
 try{await api('PATCH','/api/runs/'+button.dataset.restore+'/visibility',{hidden:false});await loadRuns();await browseSavedRuns();toast('Run restored to Run history.');}
 catch(error){button.disabled=false;$('savedRunsStatus').textContent=error.message;}
};
const comparePair=()=>selectedRuns.map(id=>runs.find(r=>r.run_id===id)).filter(Boolean);
function fitCompare(){
 const pair=comparePair(),pane=$('compareA').parentElement,W=pane.clientWidth,H=pane.clientHeight;if(!W||!H)return false;
 const wi=BoundaryMap.data?BoundaryMap.wisconsinBounds():[-10390000,5210000,-9630000,5960000];
 const boxes=pair.map(r=>r.summary.scope?.bounds_3857||wi);
 const [x0,y0,x1,y1]=[Math.min(...boxes.map(b=>b[0])),Math.min(...boxes.map(b=>b[1])),Math.max(...boxes.map(b=>b[2])),Math.max(...boxes.map(b=>b[3]))];
 cmp.cx=(x0+x1)/2;cmp.cy=(y0+y1)/2;cmp.res=Math.max((x1-x0)/W,(y1-y0)/H)*1.08;return true;
}
function transformCompare(){
 for(const img of [$('compareA'),$('compareB')]){
  const v=img.dataset.view&&JSON.parse(img.dataset.view),pane=img.parentElement,W=pane.clientWidth,H=pane.clientHeight;
  if(!v){img.style.transform='';continue;}
  const s=v.res/cmp.res,tx=W/2+(v.cx-cmp.cx)/cmp.res-s*v.W/2,ty=H/2+(cmp.cy-v.cy)/cmp.res-s*v.H/2;
  img.style.width=v.W+'px';img.style.height=v.H+'px';img.style.transform=`translate(${tx}px,${ty}px) scale(${s})`;
 }
}
function loadCompare(){
 const pair=comparePair();if(pair.length!==2||!cmp.res)return;
 pair.forEach((run,i)=>{
  // The difference view is one map (B compared with A) in the A pane.
  if(i&&compareMode==='difference')return;
  const img=$(i?'compareB':'compareA'),pane=img.parentElement,W=pane.clientWidth,H=pane.clientHeight;if(!W||!H)return;
  const view={cx:cmp.cx,cy:cmp.cy,res:cmp.res,W,H},bbox=[cmp.cx-W/2*cmp.res,cmp.cy-H/2*cmp.res,cmp.cx+W/2*cmp.res,cmp.cy+H/2*cmp.res].map(v=>v.toFixed(1)).join(',');
  const scale=Math.min(1,2048/Math.max(W,H)),size=`bbox=${bbox}&width=${Math.round(W*scale)}&height=${Math.round(H*scale)}&outline=true`;
  const src=compareMode==='difference'?`/api/comparisons/render.png?${Differences.query(pair)}&${size}`:`/api/runs/${run.run_id}/render.png?${size}`;
  if(img.dataset.want===src)return;img.dataset.want=src;
  // Swap after loading, so the old image keeps following the view until the new one is ready.
  const next=new Image();next.onload=()=>{if(img.dataset.want!==src)return;img.src=src;img.dataset.view=JSON.stringify(view);transformCompare();};next.src=src;
 });
}
function scheduleCompare(){$('comparePopup').hidden=true;transformCompare();clearTimeout(cmp.timer);cmp.timer=setTimeout(loadCompare,200);}
// Ray casting against GeoJSON rings (even-odd), used to name the county under a click.
function inPolygon(lon,lat,geometry){
 let inside=false;
 for(const polygon of geometry.type==='Polygon'?[geometry.coordinates]:geometry.coordinates)for(const ring of polygon)
  for(let i=0,j=ring.length-1;i<ring.length;j=i++){const [xi,yi]=ring[i],[xj,yj]=ring[j];if((yi>lat)!==(yj>lat)&&lon<(xj-xi)*(lat-yi)/(yj-yi)+xi)inside=!inside;}
 return inside;
}
// Single click on either compare map: both runs' verdicts and every input's points in that cell.
let compareClickRequest=0;
async function compareClick(clientX,clientY){
 const canvas=$('compareCanvas'),panes=[...canvas.querySelectorAll('.compare-image')];
 const pane=panes.find(p=>{const r=p.getBoundingClientRect();return clientX>=r.left&&clientX<=r.right&&clientY>=r.top&&clientY<=r.bottom;})||panes[0];
 const r=pane.getBoundingClientRect(),x=cmp.cx+(clientX-r.left-r.width/2)*cmp.res,y=cmp.cy-(clientY-r.top-r.height/2)*cmp.res;
 const lon=x/6378137*180/Math.PI,lat=(2*Math.atan(Math.exp(y/6378137))-Math.PI/2)*180/Math.PI;
 const pair=comparePair(),request=++compareClickRequest;
 try{
  const cells=await Promise.all(pair.map(run=>api('GET',`/api/runs/${run.run_id}/cell?lon=${lon}&lat=${lat}`)));
  if(request!==compareClickRequest)return;
  if(cells.every(c=>!c.cell)){$('comparePopup').hidden=true;return;}
  // One row per input, matched across runs by dataset and mode.
  const rows=new Map();
  cells.forEach((cell,side)=>cell.layers.forEach(l=>{const key=l.layer_id+'|'+l.mode,row=rows.get(key)||{name:l.name,mode:l.mode,points:['—','—']};row.points[side]=MapView.inputPoints(l);rows.set(key,row);}));
  const county=BoundaryMap.data?.features.find(f=>f.properties.kind==='county'&&inPolygon(lon,lat,f.geometry));
  const [a,b]=pair.map(runName);
  $('comparePopupTitle').textContent=county?`${county.properties.name} County`:'Grid cell';
  $('comparePopupKind').textContent=`100 m cell · ${lat.toFixed(4)}, ${lon.toFixed(4)}`;
  $('comparePopupBody').innerHTML=`<p class="cell-status">A · ${a}: ${MapView.verdictText(cells[0])}<br>B · ${b}: ${MapView.verdictText(cells[1])}${(c=>c?`<br><strong>${esc(c.label)}</strong>`:'')(Differences.cellClass(cells[0],cells[1]))}</p><table><thead><tr><th>Input</th><th>A points</th><th>B points</th></tr></thead><tbody>${[...rows.values()].map(row=>`<tr><td>${esc(row.name)} <span class="muted">(${row.mode==='add'?'Add':'Exclude'})</span></td><td>${esc(row.points[0])}</td><td>${esc(row.points[1])}</td></tr>`).join('')}</tbody></table>${MapView.externalLinks(lat,lon)}`;
  const popup=$('comparePopup'),box=canvas.getBoundingClientRect();popup.hidden=false;
  popup.style.left=Math.max(8,Math.min(box.width-popup.offsetWidth-50,clientX-box.left+12))+'px';
  popup.style.top=Math.max(8,Math.min(box.height-popup.offsetHeight-8,clientY-box.top+12))+'px';
 }catch(error){toast(error.message);}
}
function zoomCompare(factor,pane,clientX,clientY){
 const r=pane.getBoundingClientRect(),px=(clientX??r.left+r.width/2)-r.left-r.width/2,py=(clientY??r.top+r.height/2)-r.top-r.height/2;
 const wx=cmp.cx+px*cmp.res,wy=cmp.cy-py*cmp.res,res=Math.max(8,Math.min(6000,cmp.res*factor));
 cmp.cx=wx-px*res;cmp.cy=wy+py*res;cmp.res=res;scheduleCompare();
}
(()=>{
 const canvas=$('compareCanvas');let drag=null;
 // Press and move more than a few pixels to pan; press and release in place to inspect the cell.
 canvas.addEventListener('pointerdown',e=>{if(e.button!==0||e.target.closest('.compare-controls,#swipeLine,#comparePopup'))return;drag={id:e.pointerId,x:e.clientX,y:e.clientY,cx:cmp.cx,cy:cmp.cy,moved:false};canvas.setPointerCapture(e.pointerId);});
 canvas.addEventListener('pointermove',e=>{
  if(!drag||e.pointerId!==drag.id)return;
  if(!drag.moved){if(Math.abs(e.clientX-drag.x)+Math.abs(e.clientY-drag.y)<=4)return;drag.moved=true;canvas.classList.add('panning');}
  cmp.cx=drag.cx-(e.clientX-drag.x)*cmp.res;cmp.cy=drag.cy+(e.clientY-drag.y)*cmp.res;scheduleCompare();
 });
 canvas.addEventListener('pointerup',e=>{if(!drag||e.pointerId!==drag.id)return;const click=!drag.moved;drag=null;canvas.classList.remove('panning');if(click)compareClick(e.clientX,e.clientY);});
 for(const type of ['pointercancel','lostpointercapture'])canvas.addEventListener(type,e=>{if(drag&&e.pointerId===drag.id){drag=null;canvas.classList.remove('panning');}});
 $('closeComparePopup').onclick=()=>$('comparePopup').hidden=true;
 canvas.addEventListener('wheel',e=>{e.preventDefault();zoomCompare(e.deltaY>0?1.2:1/1.2,e.target.closest('.compare-image')||$('compareA').parentElement,e.clientX,e.clientY);},{passive:false});
 $('compareZoomIn').onclick=()=>zoomCompare(1/1.5,$('compareA').parentElement);
 $('compareZoomOut').onclick=()=>zoomCompare(1.5,$('compareA').parentElement);
 $('compareFit').onclick=()=>{if(fitCompare())scheduleCompare();};
 // The swipe divider is dragged by its handle; the range input keeps keyboard access.
 const handle=$('swipeLine').querySelector('span');
 handle.addEventListener('pointerdown',e=>{e.stopPropagation();handle.setPointerCapture(e.pointerId);handle.onpointermove=m=>{const r=canvas.getBoundingClientRect(),v=Math.max(0,Math.min(100,(m.clientX-r.left)/r.width*100));$('swipeRange').value=v;canvas.style.setProperty('--swipe',v+'%');};});
 handle.addEventListener('pointerup',()=>{handle.onpointermove=null;});
 new ResizeObserver(()=>{if(cmp.res&&!$('comparison').hidden)scheduleCompare();}).observe(canvas);
})();
function renderComparison(){
 const pair=comparePair(),ready=pair.length===2;PrintControls.update();
 $('compareEmpty').hidden=ready;$('comparison').hidden=!ready;
 $('sideMode').disabled=!ready;$('swipeMode').disabled=!ready;
 $('exportComparison').disabled=!ready;$('diffMode').disabled=!ready;
 if(!ready){diffKey=null;Differences.clear();return;}
 pair.forEach((run,i)=>{const side=i?'B':'A';$('label'+side).textContent=side+' · '+runLabel(run);});
 $('compareCanvas').classList.toggle('swipe',compareMode==='swipe');$('compareCanvas').classList.toggle('difference',compareMode==='difference');
 // A swap makes a different comparison (B minus A), so the order is part of the key.
 const pairKey=pair.map(r=>r.run_id).join();if(pairKey!==diffKey){diffKey=pairKey;Differences.load(pair);}
 legend();
 const key=pair.map(r=>r.run_id).sort().join()+compareMode;
 requestAnimationFrame(()=>{if(key!==cmp.key&&fitCompare())cmp.key=key;for(const img of [$('compareA'),$('compareB')])img.dataset.want='';loadCompare();transformCompare();});
 $('swipeRange').hidden=$('swipeLine').hidden=compareMode!=='swipe';
 $('sideMode').classList.toggle('primary',compareMode==='side');$('swipeMode').classList.toggle('primary',compareMode==='swipe');
 $('diffMode').classList.toggle('primary',compareMode==='difference');
 for(const [id,mode] of [['sideMode','side'],['swipeMode','swipe'],['diffMode','difference']])$(id).setAttribute('aria-pressed',String(compareMode===mode));
 $('settingsComparison').innerHTML=pair.map(r=>`<div><h3>${esc(runLabel(r))}</h3><p>${esc(Scope.label(r.spec.scope))} · EPSG:3071 · 100 m · ${esc(r.algorithm_version)}</p>${r.inputs.map(l=>{const lineage=catalog.get(l.layer_id)?.lineage||[];return `<div class="setting-layer"><strong>${esc(l.name)}</strong><p>${esc(l.mode==='add'?'Add · weight '+l.weight:'Exclude')} · Invert ${l.invert?'on':'off'}</p><p>${lineage.map(p=>esc(p.label)).join(' → ')||'Imported mask'}</p></div>`;}).join('')}</div>`).join('');
}
$('sideMode').onclick=()=>{compareMode='side';renderComparison();};$('swipeMode').onclick=()=>{compareMode='swipe';renderComparison();};
$('diffMode').onclick=()=>{compareMode='difference';renderComparison();};
// The difference legend lists each class with its area, from the comparison of this pair.
function legend(){
 const box=$('diffLegend'),data=Differences.data,on=compareMode==='difference'&&comparePair().length===2;box.hidden=!on;
 if(!on)return;if(!data){box.innerHTML='<p class="hint">Comparing…</p>';return;}
 const counts=data.statistics.classes;
 box.innerHTML='<strong>B compared with A</strong>'+data.classes.filter(c=>counts[c.key]).map(c=>`<span><i style="background:${c.color}"></i>${esc(c.label)} <small>${(counts[c.key]*CELL_MI2).toLocaleString('en-US',{maximumFractionDigits:0})} mi²</small></span>`).join('');
}
// Both maps to a Web Mercator box, as Fit does for the analysis area.
function focus([x0,y0,x1,y1]){
 const pane=$('compareA').parentElement,W=pane.clientWidth,H=pane.clientHeight;if(!W||!H)return;
 cmp.cx=(x0+x1)/2;cmp.cy=(y0+y1)/2;cmp.res=Math.max(8,Math.max((x1-x0)/W,(y1-y0)/H)*1.15);scheduleCompare();
}
function setMode(mode){compareMode=mode;renderComparison();}
// Select two runs by ID in this order (A, B), as ticking them in the list does.
function select(ids){selectedRuns=ids.filter(id=>runs.some(r=>r.run_id===id)).slice(0,2);renderHistory();return selectedRuns.length===ids.length;}
$('swapRuns').onclick=()=>{selectedRuns.reverse();renderComparison();};
$('swipeRange').oninput=e=>$('compareCanvas').style.setProperty('--swipe',e.target.value+'%');
// A deleted scenario's runs leave this page's lists.
function forgetScenario(id){runs=runs.filter(r=>r.scenario_id!==id);selectedRuns=selectedRuns.filter(r=>runs.some(x=>x.run_id===r));renderHistory();}
return {load:loadRuns,render:renderHistory,openView,placeChat,comparePair,forgetScenario,legend,focus,setMode,select,get mode(){return compareMode;},get runs(){return runs;},get view(){return cmp;}};
})();
