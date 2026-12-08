// Analysis area: statewide, counties or municipalities, its outline and its dialog.
const Scope=(()=>{
const TYPE_NAMES={city:'city',town:'town',village:'village'};
function scopeFeatures(scope){
 if(scope.kind==='county')return (BoundaryMap.data?.features||[]).filter(f=>f.properties.kind==='county'&&scope.ids.includes(f.properties.geoid));
 if(scope.kind==='municipality')return (BoundaryMap.municipalities?.features||[]).filter(f=>scope.ids.includes(f.properties.geoid));
 return [];
}
function scopeLabel(scope){
 scope=normalizeScope(scope);if(scope.kind==='state')return 'Wisconsin statewide';
 const features=scopeFeatures(scope),noun=scope.kind==='county'?'counties':'municipalities';
 if(features.length!==scope.ids.length||scope.ids.length>2)return `${scope.ids.length} ${scope.ids.length===1?(scope.kind==='county'?'county':'municipality'):noun}`;
 return features.map(f=>scope.kind==='county'?`${f.properties.name} County`:`${f.properties.name} (${TYPE_NAMES[f.properties.type]})`).join(', ');
}
let scopeOutlineKey=null;
function renderScopeOutline(){
 const key=JSON.stringify(state.scope)+!!BoundaryMap.data+!!BoundaryMap.municipalities;if(key===scopeOutlineKey)return;
 if(state.scope.kind==='municipality'&&!BoundaryMap.municipalities){BoundaryMap.loadMunicipalities().then(render).catch(()=>{});return;}
 scopeOutlineKey=key;BoundaryMap.setScope(scopeFeatures(state.scope));
}
function geoBounds(features){
 const pts=features.flatMap(f=>(f.geometry.type==='Polygon'?[f.geometry.coordinates]:f.geometry.coordinates).flat(2));
 return [Math.min(...pts.map(p=>p[0])),Math.min(...pts.map(p=>p[1])),Math.max(...pts.map(p=>p[0])),Math.max(...pts.map(p=>p[1]))];
}
let scopeDraft=null;
async function scopeOptions(kind){
 if(kind==='county')return BoundaryMap.data.features.filter(f=>f.properties.kind==='county').map(f=>({id:f.properties.geoid,label:`${f.properties.name} County`})).sort((a,b)=>a.label.localeCompare(b.label));
 const data=await BoundaryMap.loadMunicipalities();
 return data.features.map(f=>({id:f.properties.geoid,label:`${f.properties.name} (${TYPE_NAMES[f.properties.type]}) · ${f.properties.county} County`}));
}
async function renderScopeDialog(){
 const kind=scopeDraft.kind;
 document.querySelectorAll('[data-scope-kind]').forEach(b=>{b.classList.toggle('primary',b.dataset.scopeKind===kind);b.setAttribute('aria-pressed',String(b.dataset.scopeKind===kind));});
 $('scopeHint').textContent=kind==='state'?'Every 100 m cell whose center falls inside Wisconsin.':'Cells whose centers fall inside any selected area. Select one or more.';
 $('scopeSearch').hidden=$('scopeList').hidden=kind==='state';
 if(kind!=='state'){
  if(!scopeDraft.options){$('scopeList').innerHTML='<p class="hint">Loading…</p>';scopeDraft.options=await scopeOptions(kind);if(scopeDraft.kind!==kind)return;}
  const q=$('scopeSearch').value.trim().toLowerCase(),shown=scopeDraft.options.filter(o=>!q||o.label.toLowerCase().includes(q)).slice(0,400);
  $('scopeList').innerHTML=shown.map(o=>`<label class="scope-option"><input type="checkbox" data-scope-id="${esc(o.id)}" ${scopeDraft.ids.has(o.id)?'checked':''}>${esc(o.label)}</label>`).join('')||'<p class="hint">No matches.</p>';
 }
 $('scopeCount').textContent=kind==='state'?'':`${scopeDraft.ids.size} selected`;
 $('applyScope').disabled=kind!=='state'&&!scopeDraft.ids.size;
}
$('scopeButton').onclick=()=>{const scope=normalizeScope(state.scope);scopeDraft={kind:scope.kind,ids:new Set(scope.kind==='state'?[]:scope.ids)};$('scopeSearch').value='';$('scopeDialog').showModal();renderScopeDialog();};
$('closeScope').onclick=()=>$('scopeDialog').close();
document.querySelectorAll('[data-scope-kind]').forEach(b=>b.onclick=()=>{if(scopeDraft.kind===b.dataset.scopeKind)return;scopeDraft={kind:b.dataset.scopeKind,ids:new Set()};$('scopeSearch').value='';renderScopeDialog();});
$('scopeSearch').oninput=renderScopeDialog;
$('scopeList').onchange=e=>{const id=e.target.dataset.scopeId;if(!id)return;e.target.checked?scopeDraft.ids.add(id):scopeDraft.ids.delete(id);$('scopeCount').textContent=`${scopeDraft.ids.size} selected`;$('applyScope').disabled=!scopeDraft.ids.size;};
$('applyScope').onclick=()=>{
 const scope=scopeDraft.kind==='state'?STATEWIDE:{kind:scopeDraft.kind,ids:[...scopeDraft.ids].sort()};
 $('scopeDialog').close();mutate(()=>state.scope=scope);
 const features=scopeFeatures(scope);if(features.length)BoundaryMap.zoomTo(geoBounds(features));else if(scope.kind==='state')BoundaryMap.reset();
};
function renderButton(){$('scopeButton').innerHTML=uiIcon('map-pin')+'<span>'+esc(scopeLabel(state.scope))+'</span>'+uiIcon('chevron-down');renderScopeOutline();}
return {label:scopeLabel,features:scopeFeatures,geoBounds,renderButton};
})();
