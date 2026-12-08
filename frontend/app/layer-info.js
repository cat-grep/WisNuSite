// Layer information: where the data came from and each preparation step with its parameters,
// so a criterion can be checked or redone later. Everything shown is recorded by the system.
const LayerInfo=(()=>{
const RESAMPLING={near:'nearest neighbour',bilinear:'bilinear',cubic:'cubic',average:'average',mode:'majority'};
function stepDetail(s){
 const p=s.params||{},t=s.stats||{},parts=[];
 if(s.tool==='threshold'&&p.input)parts.push('Applied to '+(p.input==='raster'?'raster cell values':'features'));
 if(s.tool==='buffer'&&p.unit!=='m'&&t.distance_m)parts.push(`= ${count(Math.round(t.distance_m*10)/10)} m`);
 if(t.matched!=null)parts.push(`${count(t.matched)} of ${count(t.total)} features matched`+(t.missing_values?`; ${count(t.missing_values)} with a missing value never match`:''));
 else if(t.ones!=null)parts.push(`${count(t.ones)} cells = 1 of ${count(t.valid)}`+(t.nodata?` · ${count(t.nodata)} NoData`:''));
 else if(t.features!=null)parts.push(`${count(t.features)} ${s.tool==='point'?'points':'features'}`);
 return parts.join(' · ');
}
function sourceLink(source){
 if(!source)return '<span class="muted">Not recorded</span>';
 if(!source.url)return esc(source.text);
 const name=source.text.replace(source.url,'').replace(/[\s\-–—:]+$/,'').trim();
 let host=source.url;try{host=new URL(source.url).host;}catch{}
 return (name?esc(name)+'<br>':'')+`<a href="${esc(source.url)}" target="_blank" rel="noopener noreferrer" title="${esc(source.url)}">${esc(host)}${uiIcon('external-link')}</a>`;
}
function importFile(f){
 const parts=[`<b>${esc(f.file)}</b>`,f.crs?esc(f.crs):null];
 if(f.kind==='vector')parts.push(`${count(f.features)} features`+(f.invalid?`, ${count(f.invalid)} invalid geometries repaired on import`:'')+(f.empty?`, ${count(f.empty)} empty`:''));
 else parts.push([f.cell_size?`${count(Math.round(f.cell_size*100)/100)} m cells`:null,f.pixel_type].filter(Boolean).join(', '));
 return parts.filter(Boolean).join('<br>');
}
function layerInfoHtml(l,data){
 const {layer,steps,origin}=data,imported=origin.import,row=(term,value)=>value?`<dt>${term}</dt><dd>${value}</dd>`:'';
 const summary=`<dl class="info-list">${row('Type',esc(LayerList.layerKind(l).label))}${l.name!==layer.name?row('Catalog name',esc(layer.name)):''}${layer.feature_count!=null?row('Features',count(layer.feature_count)):''}${row('Overlay',LayerList.readiness(l))}${layer.kind==='derived'?row('Prepared',when(layer.created_at)):''}</dl>`;
 // Prepare again repeats a step (and the steps after it) on the same input; a deleted input cannot be.
 const again=(i,label)=>`<button type="button" class="info-redo" data-redo="${i}">${uiIcon('refresh-cw')}${label}</button>`;
 const prepared=steps.length?`<h3>Preparation steps</h3><ol class="info-steps">${steps.map((s,i)=>`<li><b>${esc(s.label)}</b> <span class="muted">on ${esc(s.source_name)}</span><div class="hint">${[stepDetail(s),when(s.created_at)].filter(Boolean).join(' · ')}</div>${!s.source_available?`<p class="info-warn">${uiIcon('triangle-alert')}This input layer has since been deleted.</p>`:s.source_changed?`<p class="info-warn">${uiIcon('triangle-alert')}${esc(s.source_name)} was imported again after this step. This layer still uses the earlier data; prepare it again to use the new version.</p>${again(i,'Prepare again with the new data…')}`:again(i,'Prepare again…')}</li>`).join('')}</ol>${steps.length>1?'<p class="hint">Preparing a step again also repeats the steps after it with their recorded settings.</p>':''}`:'';
 const grid=imported?.grid,raster=imported?.rasterization;
 const doc=origin.documentation||{},text=value=>value?esc(value):'';
 const source=`<h3>Source data</h3><dl class="info-list">${row('Dataset',esc(origin.name||origin.layer_id)+(origin.available?'':' <span class="muted">(no longer in the catalog)</span>'))}${row('Publisher',esc(origin.publisher||'')||'<span class="muted">Not recorded</span>')}${row('Product',text(doc.source_product))}${row('Source',sourceLink(origin.source))}${row('Data year',text(doc.data_year))}${row('Description',text(doc.description))}${row('Before import',text(doc.preprocessing))}${row('Limitations',text(doc.limitations))}</dl>${doc.reference?`<p class="hint">Documented in ${esc(doc.reference)}</p>`:''}`;
 const importedHtml=imported?`<h3>Import into this system</h3><dl class="info-list">${row('Imported',when(imported.imported_at))}${imported.files.length?row(imported.files.length>1?'Files':'File',imported.files.map(importFile).join('<hr>')):''}${grid?.srid?row('Analysis grid',`EPSG:${grid.srid} · ${grid.cell_size_m} m cells`+(grid.resampling?` · ${esc(RESAMPLING[grid.resampling]||grid.resampling)} resampling`:'')):''}${raster?row('Grid conversion',(raster.all_touched?'All touched cells':'Cell center')+(raster.meaning?' · '+esc(raster.meaning):'')):''}${origin.version_id?row('Version',`<code>${esc(String(origin.version_id).slice(0,12))}</code>`):''}</dl>${imported.notes.length?`<details class="info-notes"><summary class="hint">Import notes</summary><ul>${imported.notes.map(n=>`<li>${esc(n)}</li>`).join('')}</ul></details>`:''}`:'';
 const note=`<h3>Notes</h3><textarea id="layerNote" maxlength="4000" rows="3" placeholder="Why this layer or its parameters were chosen, what to check next…" aria-describedby="layerNoteStatus">${esc(layer.note?.text||'')}</textarea><div class="note-actions"><small id="layerNoteStatus" aria-live="polite">${noteStatus(layer.note)}</small><button type="button" id="saveLayerNote" class="primary" disabled>Save note</button></div>`;
 return summary+prepared+source+importedHtml+note+`<p class="hint">Layer ID <code>${esc(layer.layer_id)}</code></p>`;
}
// One note per catalog layer, shared by every scenario that uses it. Closing with an unsaved edit saves it.
const noteStatus=note=>note?`Saved ${when(note.updated_at)} · shared by every scenario that uses this layer`:'Shared by every scenario that uses this layer';
let noteLayer=null,savedNote='';
const noteChanged=()=>!!noteLayer&&!!$('layerNote')&&$('layerNote').value.trim()!==savedNote;
async function saveLayerNote(){
 if(!noteChanged())return true;
 const layerId=noteLayer,text=$('layerNote').value;$('saveLayerNote').disabled=true;$('layerNoteStatus').textContent='Saving…';
 try{
  const out=await api('PUT',`/api/catalog/${encodeURIComponent(layerId)}/note`,{note:text});
  if(noteLayer===layerId){savedNote=out.note?.text||'';$('layerNoteStatus').textContent=noteStatus(out.note);}
  return true;
 }catch(error){
  if(noteLayer===layerId){$('layerNoteStatus').textContent='Not saved: '+error.message;$('saveLayerNote').disabled=false;}
  return false;
 }
}
$('layerInfoBody').addEventListener('input',e=>{if(e.target.id==='layerNote')$('saveLayerNote').disabled=!noteChanged();});
$('layerInfoBody').addEventListener('click',async e=>{
 if(e.target.closest('#saveLayerNote'))saveLayerNote();
 const redo=e.target.closest('[data-redo]');
 if(redo&&infoInstance&&await closeLayerInfo())Rebuild.start(infoInstance,Number(redo.dataset.redo));
});
$('layerInfoBody').addEventListener('keydown',e=>{if(e.target.id==='layerNote'&&e.key==='Enter'&&(e.ctrlKey||e.metaKey)){e.preventDefault();saveLayerNote();}});
// Resolves false when an unsaved note could not be saved and the card stays open.
async function closeLayerInfo(){
 if(noteChanged()&&!await saveLayerNote()){toast('The note could not be saved. Copy it before closing, or try again.');return false;}
 noteLayer=null;$('layerInfoDialog').close();return true;
}
let infoGeneration=0,infoInstance=null;
async function openLayerInfo(id){
 const l=state.layers.find(x=>x.id===id);if(!l)return;
 const generation=++infoGeneration;noteLayer=null;infoInstance=id;
 $('layerInfoTitle').textContent=l.name;$('layerInfoBody').innerHTML='<p>Loading…</p>';$('layerInfoDialog').showModal();
 try{
  const data=await api('GET',`/api/catalog/${encodeURIComponent(l.layerId)}/info`);
  if(generation!==infoGeneration)return;
  noteLayer=l.layerId;savedNote=data.layer.note?.text||'';$('layerInfoBody').innerHTML=layerInfoHtml(l,data);
 }catch(error){if(generation===infoGeneration)$('layerInfoBody').innerHTML=`<p>Could not load layer information: ${esc(error.message)}</p>`;}
}
$('closeLayerInfo').onclick=closeLayerInfo;
$('layerInfoDialog').addEventListener('cancel',e=>{e.preventDefault();closeLayerInfo();});
return {open:openLayerInfo};
})();
