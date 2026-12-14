// Map: drawn layers and result, cell popups, side panels and place search.
const MapView=(()=>{
// Layer images are cached by URL for a day: raise this when the server draws symbols differently.
const SYMBOL_VERSION=3;
function renderMapLayers(){
 const items=state.layers.filter(l=>l.visible&&catalog.has(l.layerId)).reverse().map(l=>({key:[l.id,l.color,l.opacity,l.pointSize,l.lineWidth].join('|'),
  src:(bbox,w,h)=>`/api/catalog/${encodeURIComponent(l.layerId)}/render.png?bbox=${bbox}&width=${w}&height=${h}&color=${encodeURIComponent(l.color)}&opacity=${l.opacity}&size=${l.pointSize??6}&line=${l.lineWidth??1}&v=${SYMBOL_VERSION}`}));
 if(result&&resultVisible)items[resultOnTop?'push':'unshift']({key:'run-'+result.run.run_id,src:(bbox,w,h)=>`/api/runs/${result.run.run_id}/render.png?bbox=${bbox}&width=${w}&height=${h}`});
 BoundaryMap.setOverlays(items);
 renderLegend();
}
function renderLegend(){
 const legend=$('resultLegend');legend.hidden=!result;if(!result)return;$('resultVisible').checked=resultVisible;
 const s=result.run.summary,top=s.max_possible;
 const order=$('resultOrder'),label=resultOnTop?'Result drawn above the layers; click to draw it below them':'Result drawn below the layers; click to draw it above them';
 order.innerHTML=uiIcon(resultOnTop?'bring-to-front':'send-to-back');order.title=label;order.setAttribute('aria-label',label);order.setAttribute('aria-pressed',String(!resultOnTop));
 legend.querySelector('.legend-title').textContent=`Run ${String(result.run.run_number).padStart(2,'0')}${result.stale?' · outdated':''}`;
 legend.querySelector('.legend-scale').innerHTML=s.scored?`<span>0</span><i class="ramp"></i><span>${top}</span>`:'<i class="swatch-eligible"></i><span>Eligible</span>';
}
$('hideResult').title='Remove result from map';$('hideResult').setAttribute('aria-label','Remove result from map');
$('hideResult').onclick=()=>{result=null;render();};
$('resultOrder').onclick=()=>{resultOnTop=!resultOnTop;try{localStorage.setItem('wisnusite.resultOrder',resultOnTop?'top':'bottom');}catch{}renderMapLayers();};
$('resultVisible').onchange=e=>{resultVisible=e.target.checked;renderMapLayers();};
$('resultState').onclick=()=>{if(runJob){Activity.show();return;}if(result){resultVisible=true;renderMapLayers();}};

// Map clicks: which layers the clicked 100 m cell contains, plus the run's verdict when a result is shown --------
const CELL_STATE={present:'Yes',absent:'No',nodata:'No data'};
const formatNumber=v=>Math.abs(v)>=100?Math.round(v).toLocaleString('en-US'):Number(v.toPrecision(3)).toString();
// A run input's points in a cell: a number for Add, "Excluded"/"Not excluded" for Exclude.
const inputPoints=input=>!input?'—':input.contribution==null?'No data':String(input.contribution);
const verdictText=cell=>({eligible:`score ${cell.score}`,excluded:'excluded',no_data:'insufficient data',outside:'outside its analysis area'})[cell.status];
// Plain links (no API key); coordinates go to Google only when the user opens one.
function externalLinks(lat,lon){
 const at=`${lat.toFixed(6)},${lon.toFixed(6)}`,open='target="_blank" rel="noopener noreferrer"';
 return `<p class="popup-links"><a ${open} href="https://www.google.com/maps/@?api=1&amp;map_action=pano&amp;viewpoint=${at}">Street View</a><a ${open} href="https://earth.google.com/web/@${at},300a,2000d,35y,0h,45t,0r">Google Earth</a></p>`;
}
let clickRequest=0;
window.addEventListener('mapclick',async({detail:{lon,lat,event,feature}})=>{
 const p=feature?.properties,place=!p?null:p.kind==='county'?`${p.name} County`:p.kind==='municipality'?`${p.name} (${p.type}), ${p.county} County`:p.name;
 const request=++clickRequest,layers=state.layers.filter(l=>catalog.has(l.layerId)),ids=[...new Set(layers.map(l=>l.layerId))];
 try{
  const [cell,run]=await Promise.all([api('GET',`/api/cell?lon=${lon}&lat=${lat}&layers=${encodeURIComponent(ids.join(','))}`),
   result&&resultVisible?api('GET',`/api/runs/${result.run.run_id}/cell?lon=${lon}&lat=${lat}`):null]);
  if(request!==clickRequest)return;
  if(!cell.cell){$('mapPopup').hidden=true;return;}
  const contents=new Map(cell.layers.map(c=>[c.layer_id,c])),inputs=new Map((run?.layers||[]).map(l=>[l.id,l]));
  const describe=c=>!c?'—':c.state==='value'?`${formatNumber(c.value)}${c.unit?' '+esc(c.unit):''}`:CELL_STATE[c.state];
  const rows=layers.map(l=>{const c=contents.get(l.layerId),input=inputs.get(l.id);return `<tr class="${c?.state==='present'?'in-cell':''}${l.visible?'':' hidden-layer'}"><td>${esc(l.name)}</td><td>${describe(c)}</td>${run?`<td>${input?esc(inputPoints(input)):''}</td>`:''}</tr>`;});
  // Run inputs removed from the workspace since the run still explain its score.
  for(const input of inputs.values())if(!layers.some(l=>l.id===input.id))rows.push(`<tr><td>${esc(input.name)} <span class="muted">(run only)</span></td><td>${input.binary==null?'No data':input.binary===1?'Yes':'No'}</td><td>${esc(inputPoints(input))}</td></tr>`);
  const label=result?runName(result.run):'';
  const verdict=!run?'':`<p class="cell-status">${label}: ${verdictText(run)}</p>`;
  const body=document.createElement('div');
  body.innerHTML=`${verdict}${rows.length?`<table><thead><tr><th>Layer</th><th>In this cell</th>${run?`<th>${label} points</th>`:''}</tr></thead><tbody>${rows.join('')}</tbody></table>`:'<p class="hint">No layers in the workspace.</p>'}${externalLinks(lat,lon)}`;
  BoundaryMap.popup(`100 m cell · ${cell.cell.lat.toFixed(4)}, ${cell.cell.lon.toFixed(4)}`,place||'Grid cell',body,event);
 }catch(error){toast(error.message);}
});
$('zoomIn').onclick=()=>BoundaryMap.zoom(.8);$('zoomOut').onclick=()=>BoundaryMap.zoom(1.25);$('resetMap').onclick=()=>BoundaryMap.reset();$('closePopup').onclick=()=>$('mapPopup').hidden=true;
function panel(side,hide){const narrow=innerWidth<=(side==='left'?600:850);if(narrow){$('workspace').classList.toggle(side==='left'?'mobile-left':'mobile-chat',!hide);return;}$(side==='left'?'left':'chat').hidden=hide;if(side!=='left')RunHistory.placeChat();$(side==='left'?'leftSplit':'rightSplit').hidden=hide;document.documentElement.style.setProperty(side==='left'?'--left':'--right',hide?'0px':side==='left'?'260px':'290px');$(side==='left'?'openLeft':'openChat').hidden=!hide;}
$('collapseLeft').onclick=()=>panel('left',true);$('openLeft').onclick=()=>panel('left',false);$('collapseChat').onclick=()=>panel('right',true);$('openChat').onclick=()=>panel('right',false);
[['leftSplit','--left',1],['rightSplit','--right',-1]].forEach(([id,key,direction])=>{const el=$(id);el.onpointerdown=e=>{el.setPointerCapture(e.pointerId);const start=e.clientX,width=parseFloat(getComputedStyle(document.documentElement).getPropertyValue(key));el.onpointermove=event=>document.documentElement.style.setProperty(key,Math.min(460,Math.max(240,width+(event.clientX-start)*direction))+'px');el.onpointerup=()=>{el.onpointermove=null;};};el.onkeydown=e=>{if(['ArrowLeft','ArrowRight'].includes(e.key)){e.preventDefault();const width=parseFloat(getComputedStyle(document.documentElement).getPropertyValue(key));document.documentElement.style.setProperty(key,Math.min(460,Math.max(240,width+(e.key==='ArrowRight'?10:-10)*direction))+'px');}};});
let searchMatches=[],searchGeneration=0;
$('searchMap').innerHTML=uiIcon('search');
$('searchMap').onclick=()=>{$('searchDialog').showModal();$('searchQuery').focus();};
$('closeSearch').onclick=()=>$('searchDialog').close();
$('searchDialog').addEventListener('close',()=>{searchGeneration++;$('searchSubmit').disabled=false;});
$('searchForm').onsubmit=async e=>{
 e.preventDefault();const q=$('searchQuery').value.trim();if(q.length<3)return;
 const generation=++searchGeneration;$('searchSubmit').disabled=true;$('searchStatus').textContent='Searching…';$('searchResults').replaceChildren();
 try{
  const response=await api('GET','/api/search?q='+encodeURIComponent(q));if(generation!==searchGeneration)return;
  searchMatches=response.items;$('searchStatus').textContent=searchMatches.length?'Choose a location to zoom to.':'No Wisconsin matches. Try a full address or a nearby town.';
  $('searchResults').innerHTML=searchMatches.map((r,i)=>`<button type="button" data-match="${i}">${esc(r.label)}</button>`).join('');
 }catch(error){if(generation===searchGeneration)$('searchStatus').textContent=error.message;}
 finally{if(generation===searchGeneration)$('searchSubmit').disabled=false;}
};
$('searchResults').onclick=e=>{const button=e.target.closest('[data-match]');if(!button)return;const match=searchMatches[Number(button.dataset.match)];$('searchDialog').close();BoundaryMap.locate(match.lon,match.lat,match.label);};
return {renderLayers:renderMapLayers,externalLinks,inputPoints,verdictText};
})();
