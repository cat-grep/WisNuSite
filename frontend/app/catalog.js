// Catalog: imported datasets and prepared layers, adding and deleting them.
const CatalogDialog=(()=>{
async function loadCatalog(){for(const layer of (await api('GET','/api/catalog')).items)catalog.set(layer.layer_id,layer);}
// The catalog has two sources: imported datasets, and layers prepared from them with the tools.
let catalogTab='dataset';
const derivedFrom=id=>{const out=[];for(const x of catalog.values())if(x.source_layer_id===id)out.push(x,...derivedFrom(x.layer_id));return out;};
function renderCatalog(){
 const q=$('catalogSearch').value.toLowerCase(),prepared=catalogTab==='derived';
 const items=[...catalog.values()].filter(x=>x.kind===catalogTab&&(x.name+' '+(x.publisher||'')).toLowerCase().includes(q));
 if(prepared)items.sort((a,b)=>b.created_at.localeCompare(a.created_at));
 document.querySelectorAll('[data-catalog-tab]').forEach(b=>{const on=b.dataset.catalogTab===catalogTab;b.classList.toggle('primary',on);b.setAttribute('aria-pressed',String(on));});
 $('preparedCount').textContent=`(${[...catalog.values()].filter(x=>x.kind==='derived').length})`;
 $('catalogNote').textContent=prepared?'Made with Threshold, Buffer, Rasterize or Polygon to point. Deleting one also deletes layers made from it.':'Imported datasets in PostGIS. New layers are added as reference only.';
 const meta=x=>prepared?(x.lineage||[]).map(op=>op.label).join(' → '):[x.has_vector?x.geometry_type+' features':null,x.has_raster?{mask:'0/1 mask',presence:'presence raster',values:'value raster'}[x.raster_semantics]:null,x.publisher].filter(Boolean).join(' · ');
 $('catalogList').innerHTML=items.map(x=>`<div class="catalog-item" data-layer="${esc(x.layer_id)}"><div><strong>${esc(x.name)}</strong><small>${esc(meta(x))}</small></div><span class="catalog-actions"><button data-key="${esc(x.layer_id)}">${state.layers.some(l=>l.layerId===x.layer_id)?uiIcon('plus')+' Add again':uiIcon('plus')+' Add'}</button>${prepared?`<button type="button" class="icon list-delete" data-delete-layer="${esc(x.layer_id)}" title="Delete prepared layer" aria-label="Delete ${esc(x.name)}">${uiIcon('trash-2')}</button>`:''}</span></div>`).join('')||`<p>${prepared&&!q?'No prepared layers yet. Use the layer menu tools to make one.':'No matching layers.'}</p>`;
}
// Permanent: the layer, every layer made from it, and their tables. The server refuses while runs or saved scenarios use them.
function askDeleteLayer(id){
 const layer=catalog.get(id),row=$('catalogList').querySelector(`[data-layer="${CSS.escape(id)}"]`);if(!layer||!row)return;
 const children=derivedFrom(id),ids=[id,...children.map(x=>x.layer_id)],inWorkspace=state.layers.some(l=>ids.includes(l.layerId));
 confirmInPlace(row,`<strong>Delete “${esc(layer.name)}” permanently?</strong> ${children.length?`Also deletes ${children.length} layer${children.length===1?'':'s'} made from it: ${children.map(x=>esc(x.name)).join(', ')}. `:''}${inWorkspace?'It is removed from this workspace. ':''}This cannot be undone.`,async()=>{
  try{
   const {deleted}=await api('DELETE',`/api/catalog/${encodeURIComponent(id)}`);
   deleted.forEach(x=>catalog.delete(x));
   if(state.layers.some(l=>deleted.includes(l.layerId)))mutate(()=>state.layers=state.layers.filter(l=>!deleted.includes(l.layerId)));
   renderCatalog();toast(`Deleted ${deleted.length} prepared layer${deleted.length===1?'':'s'}.`);return true;
  }catch(error){toast(error.message,8000);renderCatalog();return true;}
 },renderCatalog);
}
function openCatalog(tab='dataset'){catalogTab=tab;$('catalogSearch').value='';renderCatalog();if(!$('catalog').open)$('catalog').showModal();}
document.querySelectorAll('[data-catalog-tab]').forEach(b=>b.onclick=()=>{catalogTab=b.dataset.catalogTab;renderCatalog();});
$('addLayer').onclick=()=>openCatalog();$('closeCatalog').onclick=()=>$('catalog').close();$('catalogSearch').oninput=renderCatalog;
$('catalogList').onclick=e=>{const del=e.target.closest('[data-delete-layer]');if(del){askDeleteLayer(del.dataset.deleteLayer);return;}const b=e.target.closest('[data-key]');if(!b)return;const layer=catalog.get(b.dataset.key);mutate(()=>state.layers.unshift(instance(layer)));renderCatalog();toast(`${layer.name} added as a reference layer.`);};
$('upload').onclick=()=>toast('Uploading files is not available yet. Datasets are imported with the batch importer.');
return {load:loadCatalog,derivedFrom,open:openCatalog,askDeleteLayer};
})();
