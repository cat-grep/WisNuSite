// Run outputs: downloads of a stored run (result GeoTIFF, summary, results by area) and the results-by-area
// table in the bottom drawer. Everything comes from the stored run, so it matches what the run showed.
const RunExport=(()=>{
const FILES=[['export.tif','Result raster (GeoTIFF)','download'],['summary.csv','Summary (CSV)','table-2'],
 ['areas.csv?kind=county','By county (CSV)','table-2'],['areas.csv?kind=municipality','By municipality (CSV)','table-2']];
const KINDS={county:'county',municipality:'municipality'};
let menuRun=null;
const menu=()=>$('exportMenu');
function open(button,run){
 menuRun=run;
 menu().innerHTML=FILES.map(([file,label,icon])=>`<a role="menuitem" href="/api/runs/${encodeURIComponent(run.run_id)}/${file}" download>${uiIcon(icon)}${label}</a>`).join('')
  +`<hr><button type="button" role="menuitem" data-area="county">${uiIcon('table-2')}Show results by county</button><button type="button" role="menuitem" data-area="municipality">${uiIcon('table-2')}Show results by municipality</button>`
  +'<small class="menu-note">GeoTIFF codes: score ≥ 0, −1 excluded, −2 no data; outside the area is NoData.</small>';
 menu().hidden=false;
 const r=button.getBoundingClientRect(),m=menu();
 m.style.left=Math.max(8,Math.min(innerWidth-m.offsetWidth-8,r.right-m.offsetWidth))+'px';m.style.top=Math.max(8,Math.min(innerHeight-m.offsetHeight-8,r.bottom+4))+'px';
 m.querySelector('a').focus();
}
function close(){menu().hidden=true;}
menu().addEventListener('click',e=>{
 const area=e.target.closest('[data-area]')?.dataset.area;close();
 // The table describes the run on the map, so a run from history is shown first.
 if(area&&menuRun){if(result?.run.run_id!==menuRun.run_id){result={run:menuRun};resultVisible=true;}RunHistory.openView(false);render();AttributeTable.open('run:'+area);}
});
document.addEventListener('click',e=>{if(!e.target.closest('#exportMenu,[data-export],#exportResult'))close();});
document.addEventListener('keydown',e=>{if(e.key==='Escape')close();});
$('exportResult').innerHTML=uiIcon('download');
$('exportResult').onclick=e=>{e.stopPropagation();if(!menu().hidden){close();return;}if(result)open(e.currentTarget,result.run);};

// Results by area ----------------------------------------------------------------------------------
const cache=new Map();let sort={key:'name',up:true},request=0;
const mi2=n=>areaText(n*CELL_MI2);
const COLUMNS=[['name','Name'],['county','County'],['area','Area mi²',r=>r.cells],['eligible','Eligible mi²',r=>r.eligible],['eligible_percent','Eligible %'],
 ['excluded','Excluded mi²',r=>r.excluded],['no_data','No data mi²',r=>r.no_data],['mean_score','Mean score'],['max_score','Max score']];
// Entries for the drawer's layer list while a run is shown.
function entries(){return result?Object.keys(KINDS).map(kind=>({id:'run:'+kind,name:`${runName(result.run)} · by ${kind}`})):[];}
async function table(kind,hint,body){
 const run=result.run,key=run.run_id+':'+kind,mine=++request;
 if(!cache.has(key)){hint.textContent='Counting cells by '+kind+'…';try{cache.set(key,await api('GET',`/api/runs/${encodeURIComponent(run.run_id)}/areas?kind=${kind}`));}
  catch(error){if(mine===request){hint.textContent='';body.innerHTML=`<p class="hint">${esc(error.message)}</p>`;}return;}}
 if(mine!==request)return;
 const data=cache.get(key),columns=COLUMNS.filter(([k])=>(k!=='county'||kind==='municipality')&&(data.scored||!['mean_score','max_score'].includes(k)));
 const value=(r,[k,,get])=>get?get(r):r[k];
 const rows=[...data.rows].sort((a,b)=>{const c=columns.find(x=>x[0]===sort.key)||columns[0],x=value(a,c),y=value(b,c);
  const d=x==null?1:y==null?-1:typeof x==='string'?x.localeCompare(y):x-y;return sort.up?d:-d;});
 hint.innerHTML=`${data.rows.length.toLocaleString('en-US')} ${kind==='county'?'counties':'municipalities'} · totals equal ${esc(runName(run))} (${mi2(data.totals.cells)} mi²) · <a href="/api/runs/${encodeURIComponent(run.run_id)}/areas.csv?kind=${kind}" download>Download CSV</a>`;
 const cell=(r,c)=>{const v=value(r,c);return v==null?'—':['area','eligible','excluded','no_data'].includes(c[0])?mi2(v):typeof v==='number'?v.toLocaleString('en-US'):esc(v);};
 body.innerHTML=`<table class="area-table"><thead><tr>${columns.map(([k,label])=>`<th><button type="button" data-sort="${k}" aria-sort="${sort.key===k?(sort.up?'ascending':'descending'):'none'}">${label}${sort.key===k?(sort.up?' ▲':' ▼'):''}</button></th>`).join('')}</tr></thead>`
  +`<tbody>${rows.map(r=>`<tr${r.geoid?` data-geoid="${esc(r.geoid)}" title="Zoom to ${esc(r.name)}"`:''}>${columns.map(c=>`<td>${cell(r,c)}</td>`).join('')}</tr>`).join('')}</tbody></table>`
  +'<p class="hint">Cells count where their 100 m center lies; excluded and no-data cells are not scores of 0. Click a row to zoom to it.</p>';
 body.dataset.kind=kind;
}
$('tableBody').addEventListener('click',async e=>{
 const head=e.target.closest('[data-sort]');
 if(head){sort={key:head.dataset.sort,up:sort.key===head.dataset.sort?!sort.up:true};AttributeTable.render();return;}
 const row=e.target.closest('tr[data-geoid]'),kind=$('tableBody').dataset.kind;if(!row||!KINDS[kind])return;
 if(kind==='municipality'&&!BoundaryMap.municipalities)await BoundaryMap.loadMunicipalities();
 const features=Scope.features({kind,ids:[row.dataset.geoid]});if(features.length)BoundaryMap.zoomTo(Scope.geoBounds(features));
});
return {open,entries,table};
})();
