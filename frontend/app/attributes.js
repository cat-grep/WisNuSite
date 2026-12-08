// Attribute table in the bottom drawer.
const AttributeTable=(()=>{
// Also lists the shown run's results by county and municipality (RunExport).
let tableOpen=false,tableRequest=0;
async function renderAttributes(){
 const want=$('tableLayer').dataset.want||$('tableLayer').value;delete $('tableLayer').dataset.want;
 const vectors=state.layers.filter(isVector).map(l=>({id:l.id,name:l.name,layerId:l.layerId}));
 if(BoundaryMap.data)vectors.unshift({id:'admin:state',name:'State boundaries'},{id:'admin:county',name:'Wisconsin counties'});
 vectors.unshift(...RunExport.entries());  // the shown run, by county and by municipality
 $('tableLayer').innerHTML=vectors.map(l=>`<option value="${esc(l.id)}">${esc(l.name)}</option>`).join('');
 if(vectors.some(l=>l.id===want))$('tableLayer').value=want;
 $('attributes').hidden=!tableOpen;$('toggleTable').setAttribute('aria-expanded',String(tableOpen));
 if(!tableOpen)return;
 const layer=vectors.find(l=>l.id===$('tableLayer').value),hint=document.querySelector('.attribute-head .hint');
 if(!layer){$('tableBody').innerHTML='<p class="hint">Add a vector layer to view its attributes. Raster layers do not have feature tables.</p>';return;}
 delete $('tableBody').dataset.kind;
 if(layer.id.startsWith('run:')){await RunExport.table(layer.id.slice(4),hint,$('tableBody'));return;}
 if(layer.id.startsWith('admin:')){const kind=layer.id.split(':')[1],features=BoundaryMap.data.features.filter(f=>f.properties.kind===kind);hint.textContent=`${features.length} records`;$('tableBody').innerHTML='<table><thead><tr><th>GEOID</th><th>Name</th><th>State FIPS</th></tr></thead><tbody>'+features.map(f=>'<tr><td>'+esc(f.properties.geoid)+'</td><td>'+esc(f.properties.name)+'</td><td>'+esc(f.properties.statefp)+'</td></tr>').join('')+'</tbody></table>';return;}
 const request=++tableRequest;hint.textContent='Loading…';
 try{
  const page=await api('GET',`/api/catalog/${layer.layerId}/features?limit=200`);if(request!==tableRequest)return;
  hint.textContent=`${page.rows.length} of ${Number(page.total).toLocaleString('en-US')} records`;
  $('tableBody').innerHTML=`<table><thead><tr>${page.columns.map(c=>`<th>${esc(c)}</th>`).join('')}</tr></thead><tbody>${page.rows.map(r=>'<tr>'+r.map(v=>`<td>${esc(v??'')}</td>`).join('')+'</tr>').join('')}</tbody></table>`;
 }catch(error){if(request===tableRequest){hint.textContent='';$('tableBody').innerHTML=`<p class="hint">${esc(error.message)}</p>`;}}
}
$('toggleTable').onclick=()=>{tableOpen=!tableOpen;renderAttributes();};$('closeTable').onclick=()=>{tableOpen=false;renderAttributes();};
$('tableLayer').onchange=renderAttributes;
function open(id){tableOpen=true;$('tableLayer').dataset.want=id;renderAttributes();}
return {render:renderAttributes,open};
})();
