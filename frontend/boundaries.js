/* Real reference geometry from PostGIS. This renderer does not fabricate analysis layers. */
const BoundaryMap = (() => {
 let collection=null,project=null,unproject=null,toMercator=null,extent=null,current=null,start=null,labelItems=[],relabelTimer=null;
 let wiBox=null,municipal=null,municipalLoading=null,dragged=false,frame=0;
 let overlays=[],overlayTimer=null,metersPerPixel=null,imageryTimer=null;
 const ns='http://www.w3.org/2000/svg',EARTH_RADIUS=6371008.8,WEB_MERCATOR_RADIUS=6378137,MAX_IMAGE=2048;
const METERS_PER_MILE=1609.344;
 const MAX_IMAGERY_ZOOM=16,MAX_VIEW_WIDTH=1600;
 // At maximum zoom, one z16 tile pixel occupies one CSS pixel. SVG uses
 // preserveAspectRatio="xMidYMid meet", so the limiting screen axis matters.
 function minimumViewWidth(){
  const rect=el('mapSvg').getBoundingClientRect(),ratio=current[3]/current[2];
  const pixels=Math.min(rect.width,rect.height/ratio);
  return pixels>0?Math.min(MAX_VIEW_WIDTH,pixels*2*Math.PI*project.scale/(256*2**MAX_IMAGERY_ZOOM)):current[2];
 }
 const LABEL={country:{px:13,fill:'#7e7c8a',weight:600},state:{px:12,fill:'#605d74',weight:600},county:{px:10,fill:'#6f6d7f',weight:400},municipality:{px:10,fill:'#5d5b6b',weight:400}};
 const el=id=>document.getElementById(id);
 const point=([lon,lat])=>[lon*Math.PI/180,-Math.log(Math.tan(Math.PI/4+lat*Math.PI/360))];
 const polygons=g=>g.type==='Polygon'?[g.coordinates]:g.coordinates;
 function coordinates(g){return polygons(g).flat(2);}
 function path(g){return polygons(g).map(p=>p.map(r=>r.map((xy,i)=>{const [x,y]=project(xy);return (i?'L':'M')+x.toFixed(3)+' '+y.toFixed(3);}).join('')+'Z').join('')).join('');}
 const measure=document.createElement('canvas').getContext('2d');
 function textWidth(text,style){measure.font=`${style.weight} ${style.px}px Inter,"Segoe UI",sans-serif`;return measure.measureText(text).width;}

 // Label anchors are computed on the drawn (simplified, projected) geometry so they always fall inside it.
 function ringArea(ring){let s=0;for(let i=0,j=ring.length-1;i<ring.length;j=i++)s+=(ring[j][0]-ring[i][0])*(ring[j][1]+ring[i][1]);return s/2;}
 function signedDistance(x,y,rings){
  let inside=false,min=Infinity;
  for(const ring of rings)for(let i=0,j=ring.length-1;i<ring.length;j=i++){
   const [ax,ay]=ring[i],[bx,by]=ring[j];
   if((ay>y)!==(by>y)&&x<(bx-ax)*(y-ay)/(by-ay)+ax)inside=!inside;
   const dx=bx-ax,dy=by-ay,t=dx||dy?Math.max(0,Math.min(1,((x-ax)*dx+(y-ay)*dy)/(dx*dx+dy*dy))):0;
   min=Math.min(min,(ax+t*dx-x)**2+(ay+t*dy-y)**2);
  }
  return (inside?1:-1)*Math.sqrt(min);
 }
 // Pole of inaccessibility (Mapbox polylabel): the interior point farthest from any edge.
 function polylabel(rings){
  const xs=rings[0].map(p=>p[0]),ys=rings[0].map(p=>p[1]);
  const minX=Math.min(...xs),minY=Math.min(...ys),w=Math.max(...xs)-minX,h=Math.max(...ys)-minY,size=Math.min(w,h);
  if(!size)return {x:minX,y:minY,r:0};
  const precision=Math.max(.5,size/60);
  const cell=(x,y,half)=>{const d=signedDistance(x,y,rings);return {x,y,half,d,max:d+half*Math.SQRT2};};
  const queue=[];
  for(let x=minX;x<minX+w;x+=size)for(let y=minY;y<minY+h;y+=size)queue.push(cell(x+size/2,y+size/2,size/2));
  let best=cell(minX+w/2,minY+h/2,0);
  while(queue.length){
   let top=0;for(let i=1;i<queue.length;i++)if(queue[i].max>queue[top].max)top=i;
   const c=queue[top];queue[top]=queue[queue.length-1];queue.pop();
   if(c.d>best.d)best=c;
   if(c.max-best.d<=precision)continue;
   const q=c.half/2;queue.push(cell(c.x-q,c.y-q,q),cell(c.x+q,c.y-q,q),cell(c.x-q,c.y+q,q),cell(c.x+q,c.y+q,q));
  }
  return {x:best.x,y:best.y,r:Math.max(0,best.d)};
 }
 // Horizontal room at the anchor: the interior span of the scanline through it.
 function horizontalSpan(x,y,rings){
  const hits=[];
  for(const ring of rings)for(let i=0,j=ring.length-1;i<ring.length;j=i++){const [ax,ay]=ring[i],[bx,by]=ring[j];if((ay>y)!==(by>y))hits.push((bx-ax)*(y-ay)/(by-ay)+ax);}
  hits.sort((a,b)=>a-b);
  for(let i=0;i+1<hits.length;i+=2)if(hits[i]<=x&&x<=hits[i+1])return [hits[i],hits[i+1]];
  return [x,x];
 }
 function anchorIn(rings){
  const pole=polylabel(rings),[left,right]=horizontalSpan(pole.x,pole.y,rings);
  return {x:(left+right)/2,y:pole.y,r:pole.r,half:(right-left)/2};
 }
 const largest=parts=>parts.reduce((a,b)=>Math.abs(ringArea(b[0]))>Math.abs(ringArea(a[0]))?b:a);
 // Sutherland–Hodgman clip of a ring to the visible rectangle.
 function clipRing(ring,box){
  const edges=[[p=>p[0]>=box.x0,(a,b)=>[box.x0,a[1]+(b[1]-a[1])*(box.x0-a[0])/(b[0]-a[0])]],[p=>p[0]<=box.x1,(a,b)=>[box.x1,a[1]+(b[1]-a[1])*(box.x1-a[0])/(b[0]-a[0])]],
   [p=>p[1]>=box.y0,(a,b)=>[a[0]+(b[0]-a[0])*(box.y0-a[1])/(b[1]-a[1]),box.y0]],[p=>p[1]<=box.y1,(a,b)=>[a[0]+(b[0]-a[0])*(box.y1-a[1])/(b[1]-a[1]),box.y1]]];
  let out=ring;
  for(const [inside,cross] of edges){
   const input=out;out=[];
   for(let i=0;i<input.length;i++){const a=input[i],b=input[(i+1)%input.length];if(inside(b)){if(!inside(a))out.push(cross(a,b));out.push(b);}else if(inside(a))out.push(cross(a,b));}
   if(!out.length)break;
  }
  return out;
 }
 // A polygon only partly on screen is labelled inside its visible part, never pushed off its shape.
 function visibleAnchor(item,box){
  let best=null,bestArea=0;
  for(const part of item.parts){const outer=clipRing(part[0],box),area=outer.length>2?Math.abs(ringArea(outer)):0;if(area>bestArea){bestArea=area;best=[outer,...part.slice(1).map(r=>clipRing(r,box)).filter(r=>r.length>2)];}}
  return best?anchorIn(best):null;
 }

 function visibleBox(){
  const svg=el('mapSvg'),matrix=svg.getScreenCTM(),rect=svg.getBoundingClientRect();
  if(!matrix||!rect.width)return null;
  const inverse=matrix.inverse(),a=new DOMPoint(rect.left,rect.top).matrixTransform(inverse),b=new DOMPoint(rect.right,rect.bottom).matrixTransform(inverse);
  return {x0:a.x,y0:a.y,x1:b.x,y1:b.y,k:matrix.a};
 }
 // Keep labels clear of the map edges and the scale bar.
 const inset=box=>({x0:box.x0+10/box.k,x1:box.x1-50/box.k,y0:box.y0+8/box.k,y1:box.y1-30/box.k,k:box.k});
 function onScreen(a,item,box){return a&&a.x-item.width/2/box.k>=box.x0&&a.x+item.width/2/box.k<=box.x1&&a.y-item.px/2/box.k>=box.y0&&a.y+item.px/2/box.k<=box.y1;}
 function fits(a,item,box){return a&&item.width/2<=a.half*box.k*.9&&item.px*.8<=a.r*box.k;}
 function updateLabels(box){
  const hideWisconsin=el('showCounties').checked,area=inset(box);
  for(const item of labelItems){
   const a=item.current,show=onScreen(a,item,area)&&fits(a,item,box)&&!(item.focus&&hideWisconsin);
   item.label.style.display=show?'':'none';
   if(show){item.label.setAttribute('x',a.x);item.label.setAttribute('y',a.y);item.label.setAttribute('font-size',item.px/box.k);item.label.setAttribute('stroke-width',3/box.k);}
  }
 }
 function relabel(){
  const box=visibleBox();if(!box)return;const area=inset(box);
  for(const item of labelItems){
   if(item.label.parentNode.style.display==='none')continue;
   const [x0,y0,x1,y1]=item.bbox;
   if(onScreen(item.anchor,item,area))item.current=item.anchor;
   else if(x1>area.x0&&x0<area.x1&&y1>area.y0&&y0<area.y1)item.current=visibleAnchor(item,area);
   else item.current=null;
  }
  updateLabels(box);
 }
 function updateScale(box){
  const lat=unproject((box.y0+box.y1)/2),metersPerPx=EARTH_RADIUS*Math.cos(lat)/box.k/project.scale;metersPerPixel=metersPerPx;
  const target=metersPerPx*90/METERS_PER_MILE,magnitude=10**Math.floor(Math.log10(target)),nice=[5,2,1].map(n=>n*magnitude).find(n=>n<=target);
  el('scaleBar').querySelector('span').style.width=(nice*METERS_PER_MILE/metersPerPx).toFixed(1)+'px';
  el('scaleBar').querySelector('em').textContent=nice+(nice===1?' mile':' miles');
 }
 function view(){
  const minimum=minimumViewWidth();
  if(current[2]<minimum){
   const factor=minimum/current[2],height=current[3]*factor;
   current=[current[0]+(current[2]-minimum)/2,current[1]+(current[3]-height)/2,minimum,height];
  }
  const w=current[2],h=current[3],clamp=(v,lo,hi)=>Math.max(lo,Math.min(hi,v));
  // The view centre may go anywhere over Wisconsin (plus a margin when zoomed out), never off into the void.
  current[0]=clamp(current[0]+w/2,wiBox[0]-w*.2,wiBox[2]+w*.2)-w/2;
  current[1]=clamp(current[1]+h/2,wiBox[1]-h*.2,wiBox[3]+h*.2)-h/2;
  el('mapSvg').setAttribute('viewBox',current.join(' '));
  el('zoomOut').disabled=w>=MAX_VIEW_WIDTH;el('zoomIn').disabled=w<=minimum*(1+1e-9);
  const box=visibleBox();if(box){updateLabels(box);updateScale(box);}
  if(el('searchMarker')&&box)el('searchMarker').setAttribute('r',7/box.k);
  clearTimeout(relabelTimer);relabelTimer=setTimeout(relabel,120);
  clearTimeout(overlayTimer);overlayTimer=setTimeout(refreshOverlays,250);
  clearTimeout(imageryTimer);imageryTimer=setTimeout(refreshImagery,180);
 }
 // USGS public imagery tiles share the map's Web Mercator projection.
 // Only visible tiles are requested; imagery is display-only, never an overlay input.
 function refreshImagery(){
  const group=el('imageryTiles'),box=visibleBox();if(!group||!box)return;
  const enabled=el('showImagery').checked;
  el('mapSvg').classList.toggle('with-imagery',enabled);
  el('imageryCredit').hidden=!enabled;
  if(!enabled){group.replaceChildren();el('imageryStatus').hidden=true;return;}
  const half=Math.PI*WEB_MERCATOR_RADIUS,unit=project.scale/WEB_MERCATOR_RADIUS;
  const z=Math.max(0,Math.min(MAX_IMAGERY_ZOOM,Math.round(Math.log2(2*half*unit*box.k/256))));
  const count=2**z,span=2*half/count;
  const [west,north]=toMercator(box.x0,box.y0),[east,south]=toMercator(box.x1,box.y1);
  const index=v=>Math.max(0,Math.min(count-1,Math.floor(v/span)));
  const keep=new Set();
  for(let y=index(half-north);y<=index(half-south);y++)for(let x=index(west+half);x<=index(east+half);x++){
   const key=`${z}/${y}/${x}`;keep.add(key);
   if([...group.children].some(n=>n.dataset.key===key))continue;
   const tile=document.createElementNS(ns,'image');tile.dataset.key=key;
   tile.setAttribute('x',box.x0+(-half+x*span-west)*unit);
   tile.setAttribute('y',box.y0+(north-(half-y*span))*unit);
   tile.setAttribute('width',span*unit);tile.setAttribute('height',span*unit);
   tile.setAttribute('preserveAspectRatio','none');
   tile.onload=()=>{tile.dataset.loaded='true';updateImageryStatus();};
   tile.onerror=()=>{tile.dataset.failed='true';tile.style.visibility='hidden';updateImageryStatus();};
   tile.setAttribute('href',`https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer/tile/${key}`);
   group.append(tile);
  }
  for(const tile of [...group.children])if(!keep.has(tile.dataset.key))tile.remove();
  updateImageryStatus();
 }
 function updateImageryStatus(){
  const status=el('imageryStatus'),tiles=[...el('imageryTiles').children];
  const failed=tiles.some(t=>t.dataset.failed),pending=tiles.some(t=>!t.dataset.loaded&&!t.dataset.failed);
  status.hidden=!el('showImagery').checked||(!failed&&!pending);
  status.textContent=failed?'Some imagery is unavailable. Toggle off and on to retry.':'Loading imagery…';
 }
 // Data layers are server-rendered EPSG:3857 images; Mercator maps linearly onto this SVG.
 function setOverlays(items){overlays=items;refreshOverlays();}
 function refreshOverlays(){
  const group=el('dataLayers'),box=visibleBox();if(!group||!box)return;
  const [minX,maxY]=toMercator(box.x0,box.y0),[maxX,minY]=toMercator(box.x1,box.y1);
  let width=(box.x1-box.x0)*box.k,height=(box.y1-box.y0)*box.k;const shrink=Math.min(1,MAX_IMAGE/Math.max(width,height));
  width=Math.max(1,Math.round(width*shrink));height=Math.max(1,Math.round(height*shrink));
  const bbox=[minX,minY,maxX,maxY].map(v=>v.toFixed(1)).join(','),keep=new Set(overlays.map(o=>o.key));
  for(const image of [...group.children])if(!keep.has(image.dataset.key))image.remove();
  for(const item of overlays){
   const src=item.src(bbox,width,height),current=[...group.children].filter(i=>i.dataset.key===item.key);
   if(current.some(i=>i.getAttribute('href')===src)){current.forEach(i=>group.append(i));continue;}
   const image=document.createElementNS(ns,'image');image.dataset.key=item.key;image.setAttribute('preserveAspectRatio','none');
   image.setAttribute('x',box.x0);image.setAttribute('y',box.y0);image.setAttribute('width',box.x1-box.x0);image.setAttribute('height',box.y1-box.y0);
   // Swap only after the new image loads so panning never flashes an empty map.
   image.addEventListener('load',()=>{current.forEach(i=>i.remove());},{once:true});
   image.addEventListener('error',()=>{image.remove();item.onError?.();},{once:true});
   image.setAttribute('href',src);group.append(image);
  }
 }
 function reset(){if(extent){current=[...extent];el('mapPopup').hidden=true;view();}}
 function zoom(factor,at){
  if(!current)return;const [x,y,w,h]=current,next=Math.max(minimumViewWidth(),Math.min(MAX_VIEW_WIDTH,w*factor)),f=next/w;
  const cx=at?at.x:x+w/2,cy=at?at.y:y+h/2;
  current=[cx-(cx-x)*f,cy-(cy-y)*f,next,h*f];el('mapPopup').hidden=true;view();
 }
 // Fit a WGS84 [west, south, east, north] box, within the zoom limits.
 function zoomTo([west,south,east,north]){
  if(!current)return;const [x0,y0]=project([west,north]),[x1,y1]=project([east,south]),ratio=extent[3]/extent[2];
  const width=Math.max(minimumViewWidth(),Math.min(MAX_VIEW_WIDTH,Math.max((x1-x0)*1.2,(y1-y0)*1.2/ratio))),height=width*ratio;
  current=[(x0+x1)/2-width/2,(y0+y1)/2-height/2,width,height];el('mapPopup').hidden=true;view();
 }
 // Dashed outline of the analysis area; statewide needs none (Wisconsin is already outlined).
 function setScope(features){
  let group=el('scopeOutline');if(!group)return;group.replaceChildren();
  if(!features?.length)return;
  const outline=document.createElementNS(ns,'path');outline.setAttribute('d',features.map(f=>path(f.geometry)).join(''));
  outline.setAttribute('fill','none');outline.setAttribute('stroke','#b8642a');outline.setAttribute('stroke-width','2.4');outline.setAttribute('stroke-dasharray','7 4');outline.setAttribute('vector-effect','non-scaling-stroke');
  group.append(outline);
 }
 function locate(lon,lat,label){
  zoomTo([lon-.004,lat-.003,lon+.004,lat+.003]);
  el('searchMarker')?.remove();
  const marker=document.createElementNS(ns,'circle'),[x,y]=project([lon,lat]);
  marker.id='searchMarker';marker.setAttribute('cx',x);marker.setAttribute('cy',y);
  marker.setAttribute('r',7/el('mapSvg').getScreenCTM().a);marker.setAttribute('fill','#b64e30');
  marker.setAttribute('stroke','white');marker.setAttribute('stroke-width','2');marker.setAttribute('vector-effect','non-scaling-stroke');
  marker.setAttribute('pointer-events','none');
  const title=document.createElementNS(ns,'title');title.textContent=label;marker.append(title);el('mapSvg').append(marker);
 }
 function labelFor(kind,feature,labels){
  const p=feature.properties,style=LABEL[kind],parts=polygons(feature.geometry).map(poly=>poly.map(r=>r.map(project))),anchor=anchorIn(largest(parts)),label=document.createElementNS(ns,'text');
  const all=parts.flat(2),bx=all.map(q=>q[0]),by=all.map(q=>q[1]);
  labelItems.push({label,parts,anchor,current:anchor,focus:kind==='state'&&p.statefp==='55',px:style.px,width:textWidth(p.name,style),bbox:[Math.min(...bx),Math.min(...by),Math.max(...bx),Math.max(...by)]});
  label.setAttribute('class','boundary-label');label.setAttribute('x',anchor.x);label.setAttribute('y',anchor.y);
  label.setAttribute('text-anchor','middle');label.setAttribute('dominant-baseline','central');
  label.setAttribute('fill',style.fill);label.setAttribute('font-weight',style.weight);label.textContent=p.name;labels.append(label);
 }
 // Cities, towns and villages load on first use (about 2 MB).
 function loadMunicipalities(){
  if(municipal)return Promise.resolve(municipal);
  municipalLoading??=fetch('/api/boundaries/municipalities').then(r=>{if(!r.ok)throw new Error('Municipal boundaries unavailable');return r.json();}).then(data=>{municipal=data;if(collection)drawMunicipalities();return data;}).finally(()=>{municipalLoading=null;});
  return municipalLoading;
 }
 function drawMunicipalities(){
  if(el('municipalBoundaries'))return;
  const group=document.createElementNS(ns,'g'),labels=document.createElementNS(ns,'g'),hover=el('hoverOutline');
  group.id='municipalBoundaries';labels.id='municipalLabels';labels.setAttribute('pointer-events','none');
  const type={city:'City',town:'Town',village:'Village'};
  for(const feature of municipal.features){
   const p=feature.properties,shape=document.createElementNS(ns,'path');
   shape.setAttribute('d',path(feature.geometry));shape.setAttribute('fill','transparent');shape.setAttribute('stroke','#918fa0');shape.setAttribute('stroke-width','.5');shape.setAttribute('vector-effect','non-scaling-stroke');
   shape.dataset.geoid=p.geoid;shape.dataset.kind='municipality';shape.feature=feature;
   const title=document.createElementNS(ns,'title');title.textContent=`${p.name} (${type[p.type].toLowerCase()}), ${p.county} County`;shape.append(title);
   shape.addEventListener('pointerenter',()=>{hover.setAttribute('d',shape.getAttribute('d'));});
   shape.addEventListener('pointerleave',()=>{hover.removeAttribute('d');});
   group.append(shape);labelFor('municipality',feature,labels);
  }
  el('dataLayers').after(group);el('countyLabels').after(labels);
  el('showMunicipalities').dispatchEvent(new Event('change'));
 }
 function definitionList(rows){
  const list=document.createElement('dl');
  for(const [term,value] of rows){const dt=document.createElement('dt'),dd=document.createElement('dd');dt.textContent=term;dd.textContent=value??'—';list.append(dt,dd);}
  return list;
 }
 function inspect(feature,event){
  const p=feature.properties;
  popup({county:'Wisconsin county',state:'State',country:'Country'}[p.kind],p.name,
   p.kind==='country'?[['ISO code',p.geoid]]:[['GEOID',p.geoid],['State FIPS',p.statefp]],event);
 }
 // Popup near the click; body is either [term, value] rows or a DOM node.
 function popup(kind,title,body,event){
  const popup=el('mapPopup');
  el('popupKind').textContent=kind;el('boundaryName').textContent=title;
  el('cellDetails').replaceChildren(Array.isArray(body)?definitionList(body):body);
  popup.hidden=false;
  const map=el('map').getBoundingClientRect(),left=event.clientX-map.left+12,top=event.clientY-map.top+12;
  popup.style.left=Math.max(8,Math.min(map.width-popup.offsetWidth-50,left))+'px';
  popup.style.top=Math.max(8,Math.min(map.height-popup.offsetHeight-8,top))+'px';
 }
 function draw(){
  const svg=el('mapSvg');svg.replaceChildren();
  const imagery=document.createElementNS(ns,'g');imagery.id='imageryTiles';imagery.setAttribute('pointer-events','none');svg.append(imagery);
  const hover=document.createElementNS(ns,'path');hover.id='hoverOutline';hover.setAttribute('fill','none');hover.setAttribute('stroke','#2b2b2b');hover.setAttribute('stroke-width','2.2');hover.setAttribute('vector-effect','non-scaling-stroke');hover.setAttribute('pointer-events','none');
  const labelGroups={};labelItems=[];
  // Countries are fixed context beneath the reference layers.
  for(const kind of ['country','state','county']){
   const group=document.createElementNS(ns,'g');group.id=kind+'Boundaries';
   const labels=document.createElementNS(ns,'g');labels.id=kind+'Labels';labels.setAttribute('pointer-events','none');labelGroups[kind]=labels;
   collection.features.filter(f=>f.properties.kind===kind).forEach(feature=>{
    const p=feature.properties,focus=kind==='state'&&p.statefp==='55';
    const shape=document.createElementNS(ns,'path');shape.setAttribute('d',path(feature.geometry));
    shape.setAttribute('fill-rule','evenodd');shape.setAttribute('vector-effect','non-scaling-stroke');
    shape.setAttribute('fill',kind==='country'?'#eceee9':kind==='county'||focus?'#f7f9f2':'#e4e8e2');
    shape.setAttribute('stroke',kind==='country'?'#c6c5cd':kind==='county'?'#a19fb3':focus?'#534f75':'#b4b3bf');shape.setAttribute('stroke-width',kind==='county'?'.7':focus?'1.8':'1');
    shape.dataset.geoid=p.geoid;shape.dataset.kind=kind;
    const title=document.createElementNS(ns,'title');title.textContent=p.name;shape.append(title);
    shape.addEventListener('pointerenter',()=>{hover.setAttribute('d',shape.getAttribute('d'));});
    shape.addEventListener('pointerleave',()=>{hover.removeAttribute('d');});
    shape.feature=feature;group.append(shape);labelFor(kind,feature,labels);
   });svg.append(group);
  }
  const data=document.createElementNS(ns,'g');data.id='dataLayers';data.setAttribute('pointer-events','none');svg.append(data);
  // Wisconsin's outline above the counties keeps the study area readable.
  const outline=document.createElementNS(ns,'g');outline.id='focusOutline';outline.setAttribute('pointer-events','none');
  const wi=collection.features.find(f=>f.properties.kind==='state'&&f.properties.statefp==='55'),edge=document.createElementNS(ns,'path');
  edge.setAttribute('d',path(wi.geometry));edge.setAttribute('fill','none');edge.setAttribute('stroke','#534f75');edge.setAttribute('stroke-width','1.8');edge.setAttribute('vector-effect','non-scaling-stroke');outline.append(edge);
  const scope=document.createElementNS(ns,'g');scope.id='scopeOutline';scope.setAttribute('pointer-events','none');
  svg.append(outline,scope,hover,labelGroups.country,labelGroups.state,labelGroups.county);
  const sync=()=>{
   const states=el('showStates').checked,counties=el('showCounties').checked,towns=el('showMunicipalities').checked;
   el('stateBoundaries').style.display=el('stateLabels').style.display=states?'':'none';
   el('countyBoundaries').style.display=counties?'':'none';
   // Town names replace county names while cities, towns and villages are shown.
   el('countyLabels').style.display=counties&&!towns?'':'none';
   el('focusOutline').style.display=states||counties?'':'none';
   if(towns&&!municipal)loadMunicipalities().catch(()=>{el('showMunicipalities').checked=false;});
   for(const id of ['municipalBoundaries','municipalLabels'])if(el(id))el(id).style.display=towns?'':'none';
   view();relabel();
  };
  el('showStates').onchange=el('showCounties').onchange=el('showMunicipalities').onchange=sync;sync();
  el('showImagery').onchange=refreshImagery;
  if(municipal)drawMunicipalities();
 }
 async function load(){
  el('boundaryStatus').textContent='Loading boundaries…';el('mapStatusText').textContent='Loading boundaries…';el('mapStatus').hidden=false;el('retryBoundaries').hidden=true;
  try{
   const response=await fetch('/api/boundaries');if(!response.ok)throw new Error('Boundary service unavailable');
   const data=await response.json();const wi=data.features.find(f=>f.properties.kind==='state'&&f.properties.statefp==='55');
   if(!wi?.geometry||!data.features.some(f=>f.properties.kind==='county'))throw new Error('Boundaries are incomplete');
   const pts=coordinates(wi.geometry).map(point),xs=pts.map(p=>p[0]),ys=pts.map(p=>p[1]);
   const minX=Math.min(...xs),minY=Math.min(...ys),width=Math.max(...xs)-minX,height=Math.max(...ys)-minY;
   const scale=Math.min(610/width,620/height),dx=(800-width*scale)/2,dy=(760-height*scale)/2;
   wiBox=[dx,dy,dx+width*scale,dy+height*scale];
   project=xy=>{const [x,y]=point(xy);return [(x-minX)*scale+dx,(y-minY)*scale+dy];};project.scale=scale;
   unproject=y=>2*Math.atan(Math.exp(-((y-dy)/scale+minY)))-Math.PI/2;
   toMercator=(x,y)=>[((x-dx)/scale+minX)*WEB_MERCATOR_RADIUS,-((y-dy)/scale+minY)*WEB_MERCATOR_RADIUS];
   collection=data;extent=[0,0,800,760];current=[...extent];draw();
   el('boundaryStatus').textContent='PostGIS · State & county boundaries';el('mapStatus').hidden=true;
   el('mapInfo').innerHTML=uiIcon('info');el('mapInfo').title='Map information';
   window.dispatchEvent(new Event('boundariesloaded'));
  }catch(error){
   const message='Boundaries unavailable. Start the API and import boundary data.';
   el('boundaryStatus').textContent=el('mapStatusText').textContent=message;el('retryBoundaries').hidden=false;
   el('mapInfo').textContent='!';el('mapInfo').title='Boundary data unavailable';
  }
 }
 function bind(){
  const svg=el('mapSvg'),toSvg=event=>new DOMPoint(event.clientX,event.clientY).matrixTransform(svg.getScreenCTM().inverse());
  svg.addEventListener('pointerdown',event=>{
   if(!current||event.button!==0)return;dragged=false;
   start={id:event.pointerId,x:event.clientX,y:event.clientY,view:[...current],k:svg.getScreenCTM().a,moved:false};
  });
  svg.addEventListener('pointermove',event=>{
   if(!start||event.pointerId!==start.id)return;
   const dx=event.clientX-start.x,dy=event.clientY-start.y;
   if(!start.moved){if(Math.abs(dx)+Math.abs(dy)<=3)return;start.moved=true;svg.setPointerCapture(event.pointerId);svg.classList.add('panning');el('mapPopup').hidden=true;}
   current=[start.view[0]-dx/start.k,start.view[1]-dy/start.k,start.view[2],start.view[3]];
   if(!frame)frame=requestAnimationFrame(()=>{frame=0;view();});
  });
  const end=event=>{
   if(!start||event.pointerId!==start.id)return;dragged=start.moved;start=null;svg.classList.remove('panning');
   if(svg.hasPointerCapture(event.pointerId))svg.releasePointerCapture(event.pointerId);
  };
  for(const type of ['pointerup','pointercancel','lostpointercapture'])svg.addEventListener(type,end);
  // One click event for the app: location, the boundary under the cursor, and the DOM event.
  svg.addEventListener('click',event=>{
   if(!current||dragged){dragged=false;return;}const p=toSvg(event),[x,y]=toMercator(p.x,p.y);
   const lon=x/WEB_MERCATOR_RADIUS*180/Math.PI,lat=unproject(p.y)*180/Math.PI;
   window.dispatchEvent(new CustomEvent('mapclick',{detail:{lon,lat,event,feature:event.target.closest?.('path[data-kind]')?.feature||null}}));
  });
  svg.addEventListener('wheel',event=>{event.preventDefault();if(current)zoom(event.deltaY>0?1.1:.9,toSvg(event));},{passive:false});
  el('retryBoundaries').onclick=load;
  new ResizeObserver(()=>{if(current)view();}).observe(svg);
 }
 function mercatorBounds(feature){
  const pts=coordinates(feature.geometry).map(([lon,lat])=>[lon*Math.PI/180*WEB_MERCATOR_RADIUS,Math.log(Math.tan(Math.PI/4+lat*Math.PI/360))*WEB_MERCATOR_RADIUS]);
  return [Math.min(...pts.map(p=>p[0])),Math.min(...pts.map(p=>p[1])),Math.max(...pts.map(p=>p[0])),Math.max(...pts.map(p=>p[1]))];
 }
 // Print extent: the current view, or a WGS84 area, grown (never cropped) to the paper map
 // frame's aspect ratio. The live view briefly shows that extent so labels and imagery
 // tiles exist for all of it, then is restored.
 function printSnapshot({ratio,area,base}={}){
  if(!collection)throw new Error('Wait for reference boundaries to load before printing.');
  const visible=visibleBox();if(!visible||!visible.k)throw new Error('The map is not visible.');
  // `base` is the view frozen when printing started, so later map moves do not leak in.
  let target=base?{...base}:visible;
  if(area){const [x0,y0]=project([area[0],area[3]]),[x1,y1]=project([area[2],area[1]]),pad=.04*Math.max(x1-x0,y1-y0);target={x0:x0-pad,y0:y0-pad,x1:x1+pad,y1:y1+pad};}
  if(ratio){
   let w=target.x1-target.x0,h=target.y1-target.y0;const cx=(target.x0+target.x1)/2,cy=(target.y0+target.y1)/2;
   if(w/h<ratio)w=h*ratio;else h=w/ratio;
   target={x0:cx-w/2,y0:cy-h/2,x1:cx+w/2,y1:cy+h/2};
  }
  const svg=el('mapSvg'),moved=['x0','y0','x1','y1'].some(k=>target[k]!==visible[k]);
  if(moved)svg.setAttribute('viewBox',[target.x0,target.y0,target.x1-target.x0,target.y1-target.y0].join(' '));
  try{return freeze(target);}
  finally{if(moved){view();relabel();refreshImagery();}}
 }
 function freeze(target){
  // Finish debounced labels/tiles before freezing the view.
  relabel();refreshImagery();
  const box={...target,k:visibleBox().k};
  const svg=el('mapSvg'),copy=svg.cloneNode(true),originals=[svg,...svg.querySelectorAll('*')],copies=[copy,...copy.querySelectorAll('*')];
  // Resolve CSS now: the print document has no application stylesheet.
  const properties=['display','visibility','fill','fill-opacity','stroke','stroke-opacity','stroke-width','stroke-dasharray','stroke-linecap','stroke-linejoin','paint-order','opacity','font-size','font-family','font-weight','text-anchor','dominant-baseline'];
  originals.forEach((node,i)=>{const style=getComputedStyle(node);for(const prop of properties)copies[i].style.setProperty(prop,style.getPropertyValue(prop));});
  // Freeze alternate reference styling for explicit imagery omission as well.
  const plainStyles=[];
  if(svg.classList.contains('with-imagery')){
   svg.classList.remove('with-imagery');
   originals.forEach((node,i)=>{const style=getComputedStyle(node);plainStyles.push([i,style.fill,style.stroke]);});
   svg.classList.add('with-imagery');
  }
  plainStyles.forEach(([i,fill,stroke])=>{copies[i].setAttribute('data-plain-fill',fill);copies[i].setAttribute('data-plain-stroke',stroke);});
  copy.removeAttribute('id');copy.style.width='100%';copy.style.height='100%';copy.style.background='#d6e4e8';
  copy.setAttribute('viewBox',[box.x0,box.y0,box.x1-box.x0,box.y1-box.y0].join(' '));
  copy.setAttribute('xmlns',ns);copy.querySelector('#hoverOutline')?.remove();
  copy.querySelector('#dataLayers').replaceChildren();
  copy.querySelectorAll('title').forEach(n=>n.remove());
  const [minX,maxY]=toMercator(box.x0,box.y0),[maxX,minY]=toMercator(box.x1,box.y1);
  const bbox=[minX,minY,maxX,maxY].map(v=>v.toFixed(1)).join(',');
  // Freeze URLs now; no closures over mutable workspace state enter the preview.
  const sources=overlays.map(item=>item.src(bbox,1,1));
  return {svg:copy,box,bbox,sources,ratio:(box.x1-box.x0)/(box.y1-box.y0),
   groundWidth:(maxX-minX)*Math.cos(unproject((box.y0+box.y1)/2)),imagery:el('showImagery').checked};
 }
 return {load,bind,zoom,zoomTo,reset,locate,setOverlays,setScope,popup,inspect,printSnapshot,loadMunicipalities,get municipalities(){return municipal;},
  printView:()=>{const box=visibleBox();return box&&{x0:box.x0,y0:box.y0,x1:box.x1,y1:box.y1};},
  get data(){return collection;},get metersPerPixel(){return metersPerPixel;},
  wisconsinBounds:()=>mercatorBounds(collection.features.find(f=>f.properties.kind==='state'&&f.properties.statefp==='55'))};
})();
