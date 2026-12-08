// Differences between the two compared runs: findings, statistics, settings, why, and results by area.
// Every number comes from /api/comparisons (backend/app/comparison.py), as in the report and the assistant.
const Differences=(()=>{
const cache=new Map();let data=null,key=null,kind='county',sort={key:'change_mi2',up:true},request=0;
const mi2=v=>v==null?'—':areaText(Number(v));
const cellsMi2=n=>mi2(n*CELL_MI2);
const signed=v=>v==null?'—':(v>0?'+':v<0?'−':'±')+mi2(Math.abs(v));
const query=pair=>`a=${encodeURIComponent(pair[0].run_id)}&b=${encodeURIComponent(pair[1].run_id)}`;
const WHY={added:'added in B',removed:'not in B',unchanged:'in both'},CHANGES={mode:'mode changed',weight:'weight changed',invert:'inverted',data:'newer data'};
const why=x=>WHY[x.status]||x.changes.map(c=>CHANGES[c]).join(', ');
async function comparison(pair){const k=query(pair);if(!cache.has(k))cache.set(k,api('GET','/api/comparisons?'+k).catch(e=>{cache.delete(k);throw e;}));return cache.get(k);}
async function areas(pair,kind){const k=query(pair)+'&kind='+kind;if(!cache.has(k))cache.set(k,api('GET','/api/comparisons/areas?'+k).catch(e=>{cache.delete(k);throw e;}));return cache.get(k);}

async function load(pair){
 const mine=++request,k=query(pair);key=k;
 $('differences').hidden=false;
 if(!cache.has(k))$('differences').innerHTML='<p class="hint">Comparing the two runs cell by cell… (the first comparison of a pair reads every input and can take a few seconds)</p>';
 try{const found=await comparison(pair);if(mine!==request)return;data=found;render(pair);RunHistory.legend();}
 catch(error){if(mine===request)$('differences').innerHTML=`<p class="hint">${esc(error.message)}</p>`;}
}
function clear(){request++;data=null;key=null;$('differences').hidden=true;$('differences').replaceChildren();}
const table=(head,rows)=>`<table class="diff-table"><thead><tr>${head.map(h=>`<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table>`;
function render(pair){
 const s=data.statistics,run=data.statistics.runs,n=s.shared_cells,share=c=>n?` <small>${(100*c/n).toFixed(1)}%</small>`:'';
 const stats=table(['','A','B','Change'],[['Eligible','eligible'],['Excluded','excluded'],['No data','no_data']].map(([label,k])=>
   `<tr><td>${label}</td><td>${cellsMi2(run.a[k])} mi²${share(run.a[k])}</td><td>${cellsMi2(run.b[k])} mi²${share(run.b[k])}</td><td>${signed(s.change[k]*CELL_MI2)} mi²</td></tr>`)
  .concat(run.a.scored||run.b.scored?[`<tr><td>Mean score</td><td>${run.a.mean_score??'—'} <small>of ${run.a.max_possible}</small></td><td>${run.b.mean_score??'—'} <small>of ${run.b.max_possible}</small></td><td><small>${s.score_basis==='score'?'same scale':'different scales'}</small></td></tr>`]:[]));
 const inputs=data.settings.inputs.filter(x=>x.status!=='unchanged'),same=data.settings.inputs.length-inputs.length;
 const settings=(inputs.length?table(['Input','A','B','Change'],inputs.map(x=>`<tr class="changed"><td>${esc(x.name)}</td><td>${esc(x.a?.text||'—')}</td><td>${esc(x.b?.text||'—')}</td><td>${esc(why(x))}</td></tr>`)):'<p class="hint">The inputs are the same.</p>')
  +`<p class="hint">${same} input${same===1?'':'s'} unchanged${data.settings.scope.same?'':' · <strong>the analysis areas differ</strong>; only cells inside both are compared'}${data.settings.algorithm.same?'':' · the overlay versions differ'}.</p>`;
 const at=data.attribution,items=(list,label)=>list.length?table([label,'mi²','In B'],list.slice(0,6).map(x=>`<tr><td>${esc(x.name)}</td><td>${mi2(x.mi2)}</td><td>${esc(why(x))}</td></tr>`)):'';
 const scoreRows=at.score_change.by_input.slice(0,6).map(x=>`<tr><td>${esc(x.name)}</td><td>${x.mean_per_cell>0?'+':''}${x.mean_per_cell}</td><td>${esc(why(x))}</td></tr>`);
 const whyHtml=`${at.newly_excluded.cells?`<h4>Newly excluded · ${cellsMi2(at.newly_excluded.cells)} mi²</h4><p class="hint">Exclude layers of B covering these cells (a cell can be covered by several).</p>${items(at.newly_excluded.by_input,'Exclude layer')}`:''}
  ${at.newly_eligible.cells?`<h4>Newly eligible · ${cellsMi2(at.newly_eligible.cells)} mi²</h4><p class="hint">Exclude layers of A that covered these cells${at.newly_eligible.from_no_data?`; ${cellsMi2(at.newly_eligible.from_no_data)} mi² lacked data in A`:''}.</p>${items(at.newly_eligible.by_input,'Exclude layer in A')}`:''}
  ${scoreRows.length?`<h4>Score change where both are eligible · ${cellsMi2(at.score_change.cells)} mi²</h4><p class="hint">Each Add layer's part of the mean change per cell${s.score_basis==='share'?', as a share of each run\'s highest possible score':''}; the parts add up to the whole change.</p>${table(['Add layer','Per cell','In B'],scoreRows)}`:''}`;
 $('differences').innerHTML=`<section class="diff-findings"><h3>What changed from A to B</h3><ul>${data.findings.map(f=>`<li>${esc(f)}</li>`).join('')}</ul></section>
  <div class="diff-grid"><section><h3>Compared area · ${mi2(s.shared_mi2)} mi²</h3>${stats}</section><section><h3>Settings that differ</h3>${settings}</section></div>
  <details class="diff-why" open><summary>Why the results differ</summary>${whyHtml||'<p class="hint">No cell changed class.</p>'}</details>
  <section class="diff-areas"><div class="diff-areas-head"><h3>By area</h3><div class="mode-switch"><button type="button" data-kind="county" class="${kind==='county'?'primary':''}">County</button><button type="button" data-kind="municipality" class="${kind==='municipality'?'primary':''}">Municipality</button></div></div><div id="diffAreas"><p class="hint">Counting cells by ${kind}…</p></div></section>`;
 renderAreas(pair);
}
const COLUMNS=[['name','Name'],['county','County'],['eligible_a_mi2','Eligible A mi²'],['eligible_b_mi2','Eligible B mi²'],['change_mi2','Change mi²'],
 ['change_points','Change pts'],['newly_eligible_mi2','Newly eligible mi²'],['newly_excluded_mi2','Newly excluded mi²']];
async function renderAreas(pair){
 const mine=request,k=key;let found;
 try{found=await areas(pair,kind);}catch(error){if(mine===request)$('diffAreas').innerHTML=`<p class="hint">${esc(error.message)}</p>`;return;}
 if(mine!==request||k!==key||!$('diffAreas'))return;
 const columns=COLUMNS.filter(([c])=>c!=='county'||kind==='municipality');
 const rows=[...found.rows].sort((a,b)=>{const x=a[sort.key],y=b[sort.key],d=x==null?1:y==null?-1:typeof x==='string'?x.localeCompare(y):x-y;return sort.up?d:-d;});
 const cell=(r,c)=>{const v=r[c];return v==null?'—':c==='change_mi2'?signed(v):c==='change_points'?(v>0?'+':'')+v:typeof v==='number'?mi2(v):esc(v);};
 $('diffAreas').innerHTML=`<div class="diff-areas-scroll"><table class="area-table"><thead><tr>${columns.map(([c,label])=>`<th><button type="button" data-sort="${c}">${label}${sort.key===c?(sort.up?' ▲':' ▼'):''}</button></th>`).join('')}</tr></thead>
  <tbody>${rows.map(r=>`<tr${r.geoid?` data-geoid="${esc(r.geoid)}" title="Zoom both maps to ${esc(r.name)}"`:''}>${columns.map(([c])=>`<td>${cell(r,c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>
  <p class="hint">${found.rows.length.toLocaleString('en-US')} ${kind==='county'?'counties':'municipalities'} · change ${signed(found.totals.change_mi2)} mi² in total · cells count where their 100 m center lies · click a row to zoom.</p>`;
}
$('differences').addEventListener('click',async e=>{
 const pair=RunHistory.comparePair();if(pair.length!==2)return;
 const k=e.target.closest('[data-kind]')?.dataset.kind;if(k&&k!==kind){kind=k;render(pair);return;}
 const head=e.target.closest('[data-sort]');if(head){sort={key:head.dataset.sort,up:sort.key===head.dataset.sort?!sort.up:head.dataset.sort==='name'};renderAreas(pair);return;}
 const row=e.target.closest('tr[data-geoid]');if(row)zoomTo(kind,row.dataset.geoid);
});
// Both compare maps move to an area: its WGS84 bounds in Web Mercator, as the map tab's zoom does.
async function zoomTo(areaKind,geoid){
 if(areaKind==='municipality'&&!BoundaryMap.municipalities)await BoundaryMap.loadMunicipalities();
 const features=Scope.features({kind:areaKind,ids:[geoid]});if(!features.length)return false;
 const [w,s,e,n]=Scope.geoBounds(features),R=6378137,x=lon=>lon*Math.PI/180*R,y=lat=>Math.log(Math.tan(Math.PI/4+lat*Math.PI/360))*R;
 RunHistory.focus([x(w),y(s),x(e),y(n)]);return true;
}

// Downloads: the report (print preview) and the data behind it.
const FILES=[['summary.csv','','Comparison summary (CSV)','table-2'],['areas.csv','&kind=county','Differences by county (CSV)','table-2'],
 ['areas.csv','&kind=municipality','Differences by municipality (CSV)','table-2'],['difference.tif','','Difference raster (GeoTIFF)','download']];
function openMenu(button){
 const pair=RunHistory.comparePair(),menu=$('compareExportMenu');if(pair.length!==2)return;
 const q=query(pair);
 menu.innerHTML=`<button type="button" role="menuitem" data-report>${uiIcon('printer')}Comparison report (print / PDF)</button><hr>`
  +FILES.map(([file,extra,label,icon])=>`<a role="menuitem" href="/api/comparisons/${file}?${q}${extra}" download>${uiIcon(icon)}${label}</a>`).join('')
  +'<small class="menu-note">A is the baseline, B the alternative; changes are B minus A. GeoTIFF classes: 1 newly eligible, 2 newly excluded, 3 higher, 4 lower, 5 same score, 6 excluded in both, 7 no data, 8 only in A, 9 only in B.</small>';
 menu.hidden=false;
 const r=button.getBoundingClientRect();menu.style.left=Math.max(8,Math.min(innerWidth-menu.offsetWidth-8,r.right-menu.offsetWidth))+'px';menu.style.top=Math.max(8,Math.min(innerHeight-menu.offsetHeight-8,r.bottom+4))+'px';
 menu.querySelector('button,a').focus();
}
$('exportComparison').innerHTML=uiIcon('download')+'<span>Export</span>';
$('exportComparison').onclick=e=>{e.stopPropagation();const menu=$('compareExportMenu');if(!menu.hidden){menu.hidden=true;return;}openMenu(e.currentTarget);};
$('compareExportMenu').addEventListener('click',e=>{const report=e.target.closest('[data-report]');$('compareExportMenu').hidden=true;if(report)PrintControls.open();});
document.addEventListener('click',e=>{if(!e.target.closest('#compareExportMenu,#exportComparison'))$('compareExportMenu').hidden=true;});
document.addEventListener('keydown',e=>{if(e.key==='Escape')$('compareExportMenu').hidden=true;});

// The class of one cell from the two runs' verdicts, by the comparison's own rule (comparison.classify).
function cellClass(a,b){
 if(!data)return null;
 const label=key=>data.classes.find(c=>c.key===key);
 const inA=a.status!=='outside',inB=b.status!=='outside';
 if(!inA&&!inB)return null;if(!inB)return label('only_a');if(!inA)return label('only_b');
 if(b.status==='eligible'&&a.status!=='eligible')return label('newly_eligible');
 if(a.status==='eligible'&&b.status==='excluded')return label('newly_excluded');
 if(a.status==='excluded'&&b.status==='excluded')return label('excluded_both');
 if(a.status==='eligible'&&b.status==='eligible'){
  const r=data.statistics.runs,share=data.statistics.score_basis==='share',d=share?b.score/(r.b.max_possible||1)-a.score/(r.a.max_possible||1):b.score-a.score;
  return label(d>1e-6?'higher':d<-1e-6?'lower':'same');
 }
 return label('no_data');
}
return {load,clear,zoomTo,cellClass,comparison,areas,query,get data(){return data;}};
})();
