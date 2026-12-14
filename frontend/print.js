/* Frozen print documents for the map and for a two-run comparison.
   No screenshot of controls, chat or the live workspace. */
const MapPrint=(()=>{
 const el=id=>document.getElementById(id),ns='http://www.w3.org/2000/svg',R=6378137,MILE=1609.344,DPI=150;
 const escape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const PAPER={A4:[210,297],Letter:[215.9,279.4]},MARGIN=12;
 let details=null,generation=0,controller=null,inputTimer=null;
 const cache=new Map();
 const dataURL=blob=>new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=reject;reader.readAsDataURL(blob);});
 async function imageData(url,signal){
  if(cache.has(url))return cache.get(url);
  const response=await fetch(url,{signal});if(!response.ok)throw new Error('Image request failed');
  const blob=await response.blob();if(!blob.type.startsWith('image/'))throw new Error('Invalid image response');
  const data=await dataURL(blob);
  await new Promise((resolve,reject)=>{const img=new Image();img.onload=resolve;img.onerror=reject;img.src=data;});
  if(!signal.aborted)cache.set(url,data);return data;
 }

 // Page and map-frame geometry in millimetres. Landscape maps take the page width with a
 // side column; portrait maps sit on top. Comparisons place A and B side by side
 // (landscape) or stacked (portrait) at the same extent and scale.
 function layout(){
  const [w,h]=PAPER[el('printPaper').value],landscape=el('printOrientation').value==='landscape';
  const [width,height]=landscape?[h,w]:[w,h],contentWidth=width-2*MARGIN,contentHeight=height-2*MARGIN;
  let frame;
  // A comparison report shows A, B and their difference: three across (landscape) or two per row (portrait).
  if(details.mode==='compare'){const w=landscape?(contentWidth-6)/3:(contentWidth-3)/2;frame={w,h:Math.min(landscape?contentHeight-122:(contentHeight-130)/2,w*1.1)};}
  else frame=landscape?{w:contentWidth*.7-4,h:contentHeight-34,side:contentWidth*.3}:{w:contentWidth,h:Math.min(contentWidth,contentHeight-100)};
  const px=Math.max(1,Math.min(2048,Math.round(frame.w/25.4*DPI))),py=Math.max(1,Math.min(2048,Math.round(frame.h/25.4*DPI)));
  return {width,height,landscape,contentWidth,frame,px,py,
   title:el('printTitle').value.trim()||details.name,notes:el('printNotes').value.trim(),north:el('printNorth').checked,
   area:el('printExtent').value==='area',summary:el('printSummary').checked&&!el('printSummary').disabled,
   imagery:details.mode==='map'&&details.imagery&&el('printImagery').checked};
 }
 const latitude=y=>2*Math.atan(Math.exp(y/R))-Math.PI/2;
 // A Web Mercator box grown (never cropped) to the frame's aspect ratio.
 function fitBox([x0,y0,x1,y1],ratio,pad=0){
  let w=(x1-x0)*(1+2*pad),h=(y1-y0)*(1+2*pad);const cx=(x0+x1)/2,cy=(y0+y1)/2;
  if(w/h<ratio)w=h*ratio;else h=w/ratio;
  return [cx-w/2,cy-h/2,cx+w/2,cy+h/2];
 }
 function scaleBar(groundWidth,mapWidth){
  const target=groundWidth*.2/MILE,magnitude=10**Math.floor(Math.log10(target)),miles=[5,2,1].map(v=>v*magnitude).find(v=>v<=target)||magnitude;
  return `<div class="scale"><i style="width:${(miles*MILE/groundWidth*mapWidth).toFixed(2)}mm"></i>${Number(miles.toPrecision(3))} ${miles===1?'mile':'miles'} (at map center)</div>`;
 }

 // Legend symbols follow the map: dots for points, strokes for lines, boxes for areas.
 function symbol(l){
  const style=`background:${escape(l.color)};opacity:${(l.opacity??100)/100}`;
  if(l.geometry==='point'){const d=Math.max(1.4,Math.min(4.5,(l.pointSize||6)*.25));return `<i class="sym" style="${style};width:${d}mm;height:${d}mm;border-radius:50%;box-sizing:border-box;border:.15mm solid #595959"></i>`;}
  if(l.geometry==='line')return `<i class="sym line" style="border-top:${Math.max(.35,(l.lineWidth||1)*.26)}mm solid ${escape(l.color)};opacity:${(l.opacity??100)/100}"></i>`;
  return `<i class="sym box" style="${style}"></i>`;
 }
 const modeText=l=>l.mode==='exclude'?'Exclude':l.mode==='add'?`Add, weight ${l.weight}`:'Reference only';
 function resultRows(run,label=''){
  const s=run.summary;
  return `<li>${s.scored?'<i class="sym ramp"></i>':'<i class="sym box" style="background:#4292c6"></i>'}<span>${label}${s.scored?`Score 0–${escape(s.max_possible)} (eligible)`:'Eligible'}</span></li>`;
 }
 function mapLegend(s){
  const groups=[];
  if(details.run)groups.push(`<h3>Result</h3><ul>${resultRows(details.run)}<li><i class="sym box" style="background:#525252"></i><span>Excluded</span></li><li><i class="sym box" style="background:repeating-linear-gradient(135deg,#737373 0 1.5px,#e1e1e1 1.5px 5px)"></i><span>Insufficient data</span></li></ul>`);
  const analysis=details.layers.filter(l=>l.mode!=='reference'),reference=details.layers.filter(l=>l.mode==='reference');
  if(analysis.length)groups.push(`<h3>Analysis layers</h3><ul>${analysis.map(l=>`<li>${symbol(l)}<span>${escape(l.name)} <small>${escape(modeText(l))}${l.invert?', inverted':''}</small></span></li>`).join('')}</ul>`);
  const refs=reference.map(l=>`<li>${symbol(l)}<span>${escape(l.name)}</span></li>`).concat(details.references.map(r=>`<li><i class="sym line" style="border-top:.35mm solid #534f75"></i><span>${escape(r)}</span></li>`));
  if(s.imagery)refs.push('<li><i class="sym box" style="background:#8a9a7b"></i><span>Imagery — USDA / USGS The National Map (dates vary)</span></li>');
  if(refs.length)groups.push(`<h3>Reference</h3><ul>${refs.join('')}</ul>`);
  return `<section class="legend"><h2>Legend</h2>${groups.join('')}</section>`;
 }
 const percent=(n,d)=>d?(100*n/d).toFixed(1)+'%':'0%';
 // Areas in square miles, as on screen: one 100 m cell is 0.003861 mi².
 const CELL=100*100/2589988.110336,mi2=n=>(n*CELL).toLocaleString('en-US',{maximumFractionDigits:0})+' mi²';
 function summaryTable(runs,labels){
  const rows=[['Eligible','eligible'],['Excluded','excluded'],['Insufficient data','no_data']];
  const head=labels?`<tr><th></th>${labels.map(l=>`<th>${escape(l)}</th>`).join('')}</tr>`:'';
  const body=rows.map(([name,key])=>`<tr><td>${name}</td>${runs.map(r=>{const c=r.summary.cells;return `<td>${percent(c[key],c.in_scope)} · ${mi2(c[key])}</td>`;}).join('')}</tr>`).join('')
   +`<tr><td>Highest score</td>${runs.map(r=>`<td>${r.summary.scored?`${escape(r.summary.max_score??'—')} of ${escape(r.summary.max_possible)}`:'Not scored (Exclude only)'}</td>`).join('')}</tr>`
   +`<tr><td>Cells in analysis area</td>${runs.map(r=>`<td>${r.summary.cells.in_scope.toLocaleString('en-US')} (100 m)</td>`).join('')}</tr>`;
  return `<table class="summary">${head}${body}</table>`;
 }
 function runMeta(run,scope){return `${escape(details.runLabel(run))} · Scenario version ${run.scenario_version} · Completed ${escape(new Date(run.created_at).toLocaleString('en-US'))} · ${escape(scope)}`;}
 function footer(s,extra=''){
  const sources=[...new Set((details.layers||[]).map(l=>l.publisher).filter(Boolean))];
  return `<footer><p>Reference boundaries: US Census states (2025), Wisconsin counties (2023), Wisconsin municipalities (2025) where visible; Natural Earth countries.</p>${sources.length?`<p>Layer sources: ${escape(sources.join('; '))}</p>`:''}${extra}
   ${s.imagery?'<p>Imagery: USDA, USGS The National Map — Orthoimagery. https://basemap.nationalmap.gov/</p>':details.imagery&&details.mode==='map'?'<p>Imagery intentionally omitted from this print.</p>':''}
   ${details.searchMarker?'<p>Location search: Powered by Geoapify · © OpenStreetMap contributors.</p>':''}
   <p>Display: Web Mercator (EPSG:3857). Analysis: EPSG:3071, 100 m grid. Map images at about ${DPI} dpi; printing does not increase analysis resolution.</p>
   <p>Preliminary screening under stated assumptions; not a licensing or engineering determination.</p></footer>`;
 }
 const STYLE=s=>`@page{size:${s.width}mm ${s.height}mm;margin:${MARGIN}mm}
  *{box-sizing:border-box}body{margin:0;background:white;color:#23203c;font:9.5pt "Segoe UI",Arial,sans-serif;print-color-adjust:exact;-webkit-print-color-adjust:exact}
  main{width:${s.contentWidth}mm;margin:0 auto}h1{font-size:17pt;line-height:1.2;margin:0 0 1.5mm;overflow-wrap:anywhere}h2{font-size:10.5pt;margin:3mm 0 1.5mm;break-after:avoid}h3{font-size:8.5pt;margin:2.5mm 0 1mm;text-transform:uppercase;letter-spacing:.06em;color:#545266;break-after:avoid}
  p{margin:1.2mm 0;line-height:1.35;overflow-wrap:anywhere}.meta,small,footer{font-size:7.5pt;color:#545266}.warning{font-weight:600;color:#97451f}
  .map{position:relative;width:${s.frame.w}mm;height:${s.frame.h}mm;overflow:hidden;border:.2mm solid #c0becb;background:#d6e4e8;break-inside:avoid}
  .map>svg,.map>img{display:block;width:100%;height:100%}.north{position:absolute;top:3mm;right:3mm;background:#fff;padding:1mm 2mm;font-size:9pt;text-align:center;line-height:1.1}
  .scale{margin:1.5mm 0;font-size:7.5pt}.map .scale{position:absolute;left:2.5mm;bottom:2.5mm;margin:0;background:#ffffffd9;padding:.8mm 1.5mm;border-radius:.8mm}.scale i{display:inline-block;height:2mm;border:solid #23203c;border-width:0 .3mm .5mm;margin-right:2mm;vertical-align:middle}
  ul{list-style:none;padding:0;margin:0}li{break-inside:avoid;display:flex;gap:2mm;align-items:center;margin:0 0 1.4mm;overflow-wrap:anywhere}li span{min-width:0}
  .sym{display:inline-block;flex:none;width:4mm;height:3mm}.sym.box{border:.2mm solid #9f9eaa}.sym.line{height:0;width:5mm}.sym.ramp{width:16mm;border:.2mm solid #9e9cab;background:linear-gradient(90deg,#ffffff,#deebf7,#c6dbef,#9ecae1,#6baed6,#4292c6,#2171b5,#08519c,#08306b)}
  table{width:100%;border-collapse:collapse;font-size:7.5pt;margin:1mm 0 2mm}td,th{text-align:left;padding:1mm 1.5mm;border-bottom:.2mm solid #d9d8e1;vertical-align:top}th{color:#545266;font-weight:600}
  .notes{white-space:pre-wrap}footer{border-top:.2mm solid #d9d8e1;margin-top:3mm;padding-top:1.5mm}
  .sheet{display:grid;grid-template-columns:${s.frame.w}mm 1fr;gap:4mm;align-items:start}.side{min-width:0}
  .pair{display:grid;grid-template-columns:${s.landscape?'1fr 1fr':'1fr'};gap:4mm}.pair figure{margin:0}.pair figcaption{font-weight:600;font-size:8.5pt;margin:0 0 1mm;overflow-wrap:anywhere}
  .params td:first-child{width:38%}.lineage{display:block;color:#7c7a8b;font-size:6.8pt}.next-page{break-before:page}`;

 function mapDocument(svg,s,groundWidth){
  // The scale bar sits inside the frame so it can never be separated from the map by a page break.
  const run=details.run,map=`<div class="map">${svg}${s.north?'<div class="north">▲<br>N</div>':''}${scaleBar(groundWidth,s.frame.w)}</div>`;
  const head=`<h1>${escape(s.title)}</h1><p class="meta">WisNuSite · Prepared ${escape(details.created)} · Analysis area: ${escape(details.scope)}</p>
   ${run?`<p class="meta">${runMeta(run,details.runScope)} · Run ID ${escape(run.run_id)} · ${escape(run.algorithm_version)}</p>`:'<p class="meta">Current workspace map · No analysis result displayed</p>'}
   ${details.stale&&run?'<p class="warning">OUTDATED RESULT — current analysis settings differ from this saved run.</p>':''}`;
  const extras=`${s.summary&&run?`<h2>Result summary</h2>${summaryTable([run])}`:''}${s.notes?`<h2>Notes</h2><p class="notes">${escape(s.notes)}</p>`:''}`;
  const body=s.landscape
   ?`${head}<div class="sheet"><div>${map}</div><div class="side">${mapLegend(s)}${extras}${footer(s)}</div></div>`
   :`${head}${map}<div>${mapLegend(s)}${extras}</div>${footer(s)}`;
  return `<!doctype html><html lang="en"><head><meta charset="UTF-8"><title>${escape(s.title)}</title><style>${STYLE(s)}</style></head><body><main>${body}</main></body></html>`;
 }
 // The comparison report: A, B and their difference at one extent and scale, then the settings and
 // statistics, the change by county and municipality, and why the results differ. Every number
 // comes from /api/comparisons, the same as the Compare page and the assistant.
 // The same rounding as the server's findings: a single cell (0.004 mi²) still shows.
 const KM=v=>{if(v==null)return '—';const a=Math.abs(v),d=a<1?3:a<10?2:0;return a===0?'0':(v<0?'−':'')+a.toLocaleString('en-US',{minimumFractionDigits:d,maximumFractionDigits:d});};
 const CKM=n=>KM(n*CELL);
 const SIGNED=v=>v==null?'—':(v>0?'+':v<0?'−':'±')+KM(Math.abs(v));
 const WHY={added:'added in B',removed:'not in B',unchanged:'in both'},CHANGED={mode:'mode changed',weight:'weight changed',invert:'inverted',data:'newer data'};
 const why=x=>WHY[x.status]||x.changes.map(c=>CHANGED[c]).join(', ');
 // Change in eligible area, percentage points of an area's compared cells; orange losses, purple gains (PuOr, color-blind safe).
 const BINS=[[-Infinity,-20,'#b35806','−20 or less'],[-20,-5,'#f1a340','−20 to −5'],[-5,-1,'#fee0b6','−5 to −1'],[-1,1,'#f7f7f7','−1 to +1'],
  [1,5,'#d8daeb','+1 to +5'],[5,20,'#998ec3','+5 to +20'],[20,Infinity,'#542788','+20 or more']];
 const binColor=v=>v==null?'#e6e6e6':BINS.find(([lo,hi])=>v>=lo&&v<hi)?.[2]||BINS.at(-1)[2];
 function choropleth(rows,features,w,h){
  const byId=new Map(rows.map(r=>[r.geoid,r])),rings=f=>(f.geometry.type==='Polygon'?[f.geometry.coordinates]:f.geometry.coordinates).flat();
  const pts=features.flatMap(f=>rings(f).flat()),x0=Math.min(...pts.map(p=>p[0])),x1=Math.max(...pts.map(p=>p[0])),y0=Math.min(...pts.map(p=>p[1])),y1=Math.max(...pts.map(p=>p[1]));
  const k=Math.cos((y0+y1)/2*Math.PI/180),scale=Math.min(w/((x1-x0)*k),h/(y1-y0)),ox=(w-(x1-x0)*k*scale)/2;
  const path=f=>rings(f).map(r=>'M'+r.map(([x,y])=>`${(ox+(x-x0)*k*scale).toFixed(2)},${((y1-y)*scale).toFixed(2)}`).join('L')+'Z').join('');
  return `<svg viewBox="0 0 ${w} ${h}" width="${w}mm" height="${h}mm">${features.map(f=>{const r=byId.get(f.properties.geoid);
   return `<path d="${path(f)}" fill="${binColor(r?.change_points)}" stroke="#534f75" stroke-width=".15"><title>${escape(r?r.name:f.properties.name)}</title></path>`;}).join('')}</svg>`;
 }
 function compareDocument(images,s,groundWidth){
  const [a,b]=details.runs,c=details.comparison,st=c.statistics,at=c.attribution,labels=['A','B'];
  const figures=[...details.runs.map((run,i)=>[`${labels[i]} · ${details.runLabel(run)}`,images[i]]),['Difference · B compared with A',images[2]]]
   .map(([caption,src])=>`<figure><figcaption>${escape(caption)}</figcaption><div class="map"><img src="${src}" alt="">${s.north?'<div class="north">▲<br>N</div>':''}${scaleBar(groundWidth,s.frame.w)}</div></figure>`).join('');
  const sameMax=a.summary.max_possible===b.summary.max_possible;
  const resultLegend=`<ul>${resultRows(a,'A: ')}${sameMax?'':resultRows(b,'B: ')}<li><i class="sym box" style="background:#525252"></i><span>Excluded</span></li><li><i class="sym box" style="background:repeating-linear-gradient(135deg,#737373 0 1.5px,#e1e1e1 1.5px 5px)"></i><span>Insufficient data</span></li></ul>`;
  const diffLegend=`<ul class="classes">${c.classes.filter(x=>st.classes[x.key]).map(x=>`<li><i class="sym box" style="background:${x.color}"></i><span>${escape(x.label)} <small>${CKM(st.classes[x.key])} mi²</small></span></li>`).join('')}</ul>`;
  const page1=`<h1>${escape(s.title)}</h1><p class="meta">WisNuSite · Prepared ${escape(details.created)} · Comparison of two stored runs at the same extent and scale</p>
   <p class="meta">A (baseline): ${runMeta(a,details.scopeLabel(a.spec.scope))}<br>B (alternative): ${runMeta(b,details.scopeLabel(b.spec.scope))}</p>
   <h2>Key findings</h2><ul class="findings">${c.findings.map(f=>`<li>${escape(f)}</li>`).join('')}</ul>
   <div class="trio">${figures}</div>
   <div class="legends"><section><h3>Results A and B</h3>${resultLegend}</section><section><h3>Difference</h3>${diffLegend}</section></div>
   ${sameMax?'':'<p class="meta">Result colors are scaled to each run’s highest possible score; scores are compared as a share of it.</p>'}`;
  const inputs=c.settings.inputs.map(x=>`<tr${x.status==='unchanged'?'':' class="changed"'}><td>${escape(x.name)}${details.lineage(x.layer_id)?`<span class="lineage">${escape(details.lineage(x.layer_id))}</span>`:''}</td><td>${escape(x.a?.text||'—')}</td><td>${escape(x.b?.text||'—')}</td><td>${escape(why(x))}</td></tr>`).join('');
  const n=st.shared_cells,p=v=>n?` <small>${(100*v/n).toFixed(1)}%</small>`:'';
  const stats=[['Eligible','eligible'],['Excluded','excluded'],['Insufficient data','no_data']].map(([label,k])=>`<tr><td>${label}</td><td>${CKM(st.runs.a[k])} mi²${p(st.runs.a[k])}</td><td>${CKM(st.runs.b[k])} mi²${p(st.runs.b[k])}</td><td>${SIGNED(st.change[k]*CELL)} mi²</td></tr>`).join('')
   +`<tr><td>Mean score (eligible cells)</td><td>${st.runs.a.mean_score??'—'} of ${st.runs.a.max_possible}</td><td>${st.runs.b.mean_score??'—'} of ${st.runs.b.max_possible}</td><td>${st.score_basis==='score'?'same scale':'compared as shares'}</td></tr>`;
  const S=['eligible','excluded','no_data'],SL={eligible:'Eligible',excluded:'Excluded',no_data:'Insufficient data'};
  const transitions=`<table class="matrix"><tr><th>A ↓ · B →</th>${S.map(t=>`<th>${SL[t]}</th>`).join('')}</tr>${S.map(f=>`<tr><th>${SL[f]}</th>${S.map(t=>`<td>${CKM(st.transitions[`${f}_to_${t}`])}</td>`).join('')}</tr>`).join('')}</table>`;
  const dist=run=>`<table><tr><th>Score</th><th>mi²</th></tr>${(run.summary.distribution||[]).map(d=>`<tr><td>${'score' in d?d.score:`${d.from}–${d.to}`}</td><td>${CKM(d.cells)}</td></tr>`).join('')}</table>`;
  const page2=`<div class="next-page"><h2>Settings</h2><p class="meta">Analysis area A: ${escape(details.scopeLabel(a.spec.scope))} · B: ${escape(details.scopeLabel(b.spec.scope))}${c.settings.scope.same?'':' — the areas differ; only cells inside both are compared'} · Overlay ${escape(a.algorithm_version)}${c.settings.algorithm.same?'':' / '+escape(b.algorithm_version)}</p>
   <table class="params"><tr><th>Input</th><th>A</th><th>B</th><th>Change</th></tr>${inputs}</table>
   <div class="cols"><section><h2>Summary statistics · compared area ${KM(st.shared_mi2)} mi²</h2><table class="summary"><tr><th></th><th>A</th><th>B</th><th>Change</th></tr>${stats}</table>
   <h3>Cells moving between states (mi²)</h3>${transitions}</section>
   <section><h2>Score distribution (whole analysis area of each run)</h2><div class="pairs"><div><h3>A</h3>${dist(a)}</div><div><h3>B</h3>${dist(b)}</div></div></section></div></div>`;
  const counties=details.areas.county.rows.filter(r=>r.geoid),half=Math.ceil(counties.length/2),cols=[counties.slice(0,half),counties.slice(half)];
  const areaTable=rows=>`<table class="areas"><tr><th>County</th><th>Eligible A</th><th>Eligible B</th><th>Change mi²</th><th>pts</th></tr>${rows.map(r=>`<tr><td>${escape(r.name.replace(/ County$/,''))}</td><td>${KM(r.eligible_a_mi2)}</td><td>${KM(r.eligible_b_mi2)}</td><td>${SIGNED(r.change_mi2)}</td><td>${r.change_points>0?'+':''}${r.change_points}</td></tr>`).join('')}</table>`;
  const munis=details.areas.municipality.rows.filter(r=>r.geoid),losses=munis.filter(r=>r.change_mi2<0).slice(0,20),gains=munis.filter(r=>r.change_mi2>0).sort((x,y)=>y.change_mi2-x.change_mi2).slice(0,20);
  const muniTable=rows=>rows.length?`<table class="areas"><tr><th>Municipality</th><th>County</th><th>Change mi²</th><th>pts</th></tr>${rows.map(r=>`<tr><td>${escape(r.name)}</td><td>${escape(r.county||'')}</td><td>${SIGNED(r.change_mi2)}</td><td>${r.change_points>0?'+':''}${r.change_points}</td></tr>`).join('')}</table>`:'<p class="meta">None.</p>';
  const mapW=s.landscape?78:Math.min(110,s.contentWidth),mapH=mapW*1.05;
  const page3=`<div class="next-page"><h2>Change in eligible area by county</h2><p class="meta">Change in mi² and in percentage points of each county's compared area, sorted from the largest loss. All ${details.areas.municipality.rows.length.toLocaleString('en-US')} municipalities are in the CSV download.</p>
   <div class="county-sheet"><div><div class="choropleth">${choropleth(counties,details.counties,mapW,mapH)}</div><ul class="bins">${BINS.map(([,,color,label])=>`<li><i class="sym box" style="background:${color}"></i><span>${label} pts</span></li>`).join('')}</ul></div>${cols.map(areaTable).join('')}</div>
</div><div class="next-page"><p class="meta">The 20 municipalities with the largest loss and the 20 with the largest gain of eligible area.</p>
   <div class="cols"><section><h2>Municipalities: largest losses</h2>${muniTable(losses)}</section><section><h2>Municipalities: largest gains</h2>${muniTable(gains)}</section></div></div>`;
  const byInput=(list,head)=>list.length?`<table><tr><th>${head}</th><th>mi²</th><th>Relative to A</th></tr>${list.map(x=>`<tr><td>${escape(x.name)}</td><td>${KM(x.mi2)}</td><td>${escape(why(x))}</td></tr>`).join('')}</table>`:'<p class="meta">None.</p>';
  const scores=at.score_change.by_input;
  const page4=`<div class="next-page"><h2>Why the results differ</h2>
   <div class="cols"><section><h3>Newly excluded · ${CKM(at.newly_excluded.cells)} mi²</h3><p class="meta">Exclude layers of B covering these cells; a cell can be covered by several.</p>${byInput(at.newly_excluded.by_input,'Exclude layer in B')}
   <h3>Newly eligible · ${CKM(at.newly_eligible.cells)} mi²</h3><p class="meta">Exclude layers of A that covered these cells${at.newly_eligible.from_no_data?`; ${CKM(at.newly_eligible.from_no_data)} mi² lacked data in A`:''}.</p>${byInput(at.newly_eligible.by_input,'Exclude layer in A')}</section>
   <section><h3>Score change where both runs are eligible · ${CKM(at.score_change.cells)} mi²</h3><p class="meta">A score is the sum of weight × input, so each Add layer's part of the change is exact and the parts add up to the whole${st.score_basis==='share'?'; shown as a share of each run’s highest possible score':''}.</p>
   ${scores.length?`<table><tr><th>Add layer</th><th>Mean per cell</th><th>Relative to A</th></tr>${scores.map(x=>`<tr><td>${escape(x.name)}</td><td>${x.mean_per_cell>0?'+':''}${x.mean_per_cell}</td><td>${escape(why(x))}</td></tr>`).join('')}</table>`:'<p class="meta">No score changed.</p>'}</section></div>
   <h2>Method</h2><p>Both runs use one EPSG:3071 grid of 100 m cells, so each cell is compared with the same cell in the other run; nothing is resampled. Only cells inside both analysis areas are compared${st.classes.only_a+st.classes.only_b?` (${CKM(st.classes.only_a+st.classes.only_b)} mi² lie in only one)`:''}. A cell counts where its center lies. Excluded cells and cells with insufficient data are never scores of 0. ${st.score_basis==='score'?'Both runs have the same highest possible score, so scores are compared directly.':`The highest possible scores differ (${st.runs.a.max_possible} in A, ${st.runs.b.max_possible} in B), so a score is compared as a share of its run's highest possible score.`} Changes are B minus A.</p>
   <p class="meta">Run IDs: A ${escape(a.run_id)} · B ${escape(b.run_id)} · scenario versions ${a.scenario_version} and ${b.scenario_version}.</p>${s.notes?`<h2>Notes</h2><p class="notes">${escape(s.notes)}</p>`:''}</div>`;
  const extra=`.trio{display:grid;grid-template-columns:${s.landscape?'1fr 1fr 1fr':'1fr 1fr'};gap:3mm}.trio figure{margin:0}.trio figcaption{font-weight:600;font-size:8pt;margin:0 0 1mm;overflow-wrap:anywhere}
   .findings{list-style:disc;padding-left:4.5mm;margin:0 0 2.5mm}.findings li{display:list-item;margin:0 0 .8mm;line-height:1.35}
   .legends{display:grid;grid-template-columns:1fr 2fr;gap:6mm;margin-top:2mm}.legends .classes{columns:2}.cols{display:grid;grid-template-columns:1fr 1fr;gap:6mm}.pairs{display:grid;grid-template-columns:1fr 1fr;gap:4mm}
   tr.changed td{background:#f5f3fc}.matrix th,.matrix td{text-align:right}.matrix th:first-child{text-align:left}
   .county-sheet{display:grid;grid-template-columns:${s.landscape?`${mapW}mm 1fr 1fr`:'1fr 1fr'};gap:4mm;align-items:start}${s.landscape?'':'.county-sheet>div:first-child{grid-column:1/-1}'}
   .areas td:not(:first-child),.areas th:not(:first-child){text-align:right}.areas{font-size:6.8pt}.areas td,.areas th{padding:.5mm 1mm}.bins{columns:2;margin-top:1.5mm}`;
  return `<!doctype html><html lang="en"><head><meta charset="UTF-8"><title>${escape(s.title)}</title><style>${STYLE(s)}${extra}</style></head><body><main>${page1}${page2}${page3}${page4}${footer(s,'<p>Result images include county outlines. County boundaries: Wisconsin counties (2023); municipalities (2025).</p>')}</main></body></html>`;
 }

 async function embed(nodes,signal){
  // Limit concurrent requests. Embedded data URLs make the final print independent of
  // network timing and avoid canvas/CORS tainting. No arbitrary proxy is used.
  let next=0;const failures=[];
  await Promise.all(Array.from({length:Math.min(6,nodes.length)},async()=>{
   while(next<nodes.length){const {node,attribute,kind}=nodes[next++];try{node.setAttribute(attribute,await imageData(node.getAttribute(attribute),signal));node.style.visibility='visible';}catch{failures.push(kind);}}
  }));
  if(failures.length)throw new Error(failures.includes('analysis')?'A data/result image failed to load. Retry before printing.':'Imagery could not be loaded. Retry, or uncheck Include imagery to print without it.');
 }
 async function buildMap(s,signal){
  const ratio=s.frame.w/s.frame.h,snapshot=BoundaryMap.printSnapshot({ratio,base:details.view,area:s.area?details.areaBounds:null});
  const svg=snapshot.svg;
  if(!s.imagery){
   svg.querySelector('#imageryTiles')?.remove();
   svg.querySelectorAll('[data-plain-fill]').forEach(n=>{n.style.fill=n.getAttribute('data-plain-fill');n.style.stroke=n.getAttribute('data-plain-stroke');});
  }
  const group=svg.querySelector('#dataLayers'),box=snapshot.box;
  for(const source of snapshot.sources){
   const url=new URL(source,location.href);url.searchParams.set('width',s.px);url.searchParams.set('height',s.py);
   const image=document.createElementNS(ns,'image');image.setAttribute('href',url.href);image.setAttribute('preserveAspectRatio','none');
   for(const [k,v]of Object.entries({x:box.x0,y:box.y0,width:box.x1-box.x0,height:box.y1-box.y0}))image.setAttribute(k,v);group.append(image);
  }
  await embed([...svg.querySelectorAll('image')].map(node=>({node,attribute:'href',kind:node.closest('#imageryTiles')?'imagery':'analysis'})),signal);
  return mapDocument(new XMLSerializer().serializeToString(svg),s,snapshot.groundWidth);
 }
 async function buildCompare(s,signal){
  const v=details.view,base=s.area?details.areaBounds:[v.cx-v.W/2*v.res,v.cy-v.H/2*v.res,v.cx+v.W/2*v.res,v.cy+v.H/2*v.res];
  const [x0,y0,x1,y1]=fitBox(base,s.frame.w/s.frame.h,s.area?.04:0),size=`bbox=${[x0,y0,x1,y1].map(n=>n.toFixed(1)).join(',')}&width=${s.px}&height=${s.py}&outline=true`;
  // The comparison and its area tables are read once per dialog; they never change for a pair of runs.
  if(!details.comparison){
   el('printStatus').textContent='Comparing the runs…';
   const get=path=>fetch(path,{signal}).then(r=>{if(!r.ok)throw new Error('The comparison could not be loaded. Retry before printing.');return r.json();});
   const [comparison,county,municipality]=await Promise.all([get('/api/comparisons?'+details.query),get(`/api/comparisons/areas?${details.query}&kind=county`),get(`/api/comparisons/areas?${details.query}&kind=municipality`)]);
   Object.assign(details,{comparison,areas:{county,municipality}});
   el('printStatus').textContent='Preparing map images…';
  }
  const sources=[...details.runs.map(run=>`/api/runs/${run.run_id}/render.png?${size}`),`/api/comparisons/render.png?${details.query}&${size}`];
  const images=sources.map(src=>{const img=document.createElement('img');img.setAttribute('src',new URL(src,location.href).href);return img;});
  await embed(images.map(node=>({node,attribute:'src',kind:'analysis'})),signal);
  return compareDocument(images.map(i=>i.getAttribute('src')),s,(x1-x0)*Math.cos(latitude((y0+y1)/2)));
 }
 async function render(){
  if(!details)return;const seq=++generation;controller?.abort();controller=new AbortController();const signal=controller.signal;
  const timeout=setTimeout(()=>controller?.signal===signal&&controller.abort(),30000);
  el('printSubmit').disabled=true;el('printStatus').textContent='Preparing map images…';el('printRetry').hidden=true;
  try{
   const s=layout(),html=details.mode==='compare'?await buildCompare(s,signal):await buildMap(s,signal);
   if(seq!==generation)return;
   const frame=el('printFrame');frame.style.width=`${s.contentWidth*96/25.4+28}px`;
   await new Promise((resolve,reject)=>{
    frame.onload=async()=>{try{await frame.contentDocument.fonts.ready;const nodes=[...frame.contentDocument.querySelectorAll('.map image,.map img')];await Promise.all(nodes.map(n=>new Promise((ok,no)=>{const image=new Image();image.onload=ok;image.onerror=no;image.src=n.getAttribute('href')||n.getAttribute('src');})));resolve();}catch{reject(new Error('Print preview images could not be decoded.'));}};
    frame.srcdoc=html;
   });
   if(seq!==generation)return;
   frame.style.height=Math.max(450,frame.contentDocument.documentElement.scrollHeight+20)+'px';
   el('printStatus').textContent='Ready. In the print dialog choose the same paper and orientation, 100% scale, and turn off browser headers and footers.';
   el('printSubmit').disabled=false;
  }catch(error){if(seq===generation){el('printStatus').textContent=error.message;el('printRetry').hidden=false;}}
  finally{clearTimeout(timeout);}
 }
 // details.mode is 'map' (current workspace) or 'compare' (two runs). Everything the
 // document needs is copied now, so edits behind the dialog cannot change the print.
 function open(d){
  if(d.mode==='map'){const view=BoundaryMap.printView();if(!view||!BoundaryMap.data){toast('Wait for the map to load before printing.');return;}d={...d,view};}
  details={...d,created:new Date().toLocaleString('en-US')};cache.clear();
  el('printDialogTitle').textContent=d.mode==='compare'?'Print comparison':'Print map';
  el('printTitle').value=d.name;el('printNotes').value='';el('printExtent').value='view';
  el('printImagery').checked=!!d.imagery;el('printImagery').disabled=d.mode!=='map'||!d.imagery;
  el('printSummary').disabled=d.mode!=='map'||!d.run;el('printSummary').checked=d.mode==='map'&&!!d.run;
  el('printSummaryLabel').hidden=d.mode!=='map';el('printImageryLabel').hidden=d.mode!=='map';
  el('printDialog').showModal();render();
 }
 function bind(){
  el('closePrint').onclick=()=>el('printDialog').close();el('printRetry').onclick=render;
  for(const id of ['printPaper','printOrientation','printExtent','printNorth','printImagery','printSummary'])el(id).addEventListener('change',render);
  // Typing updates the preview after a short pause; no need to leave the field.
  for(const id of ['printTitle','printNotes'])el(id).addEventListener('input',()=>{clearTimeout(inputTimer);el('printSubmit').disabled=true;el('printStatus').textContent='Updating preview…';inputTimer=setTimeout(render,500);});
  el('printDialog').addEventListener('close',()=>{clearTimeout(inputTimer);generation++;controller?.abort();cache.clear();details=null;el('printFrame').srcdoc='';});
  el('printSubmit').onclick=()=>{if(el('printSubmit').disabled)return;el('printFrame').contentWindow.focus();el('printFrame').contentWindow.print();};
 }
 return {open,bind};
})();
