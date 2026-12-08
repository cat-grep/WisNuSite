// Printing: the header button prints whatever page is open, the map or the two compared runs.
const PrintControls=(()=>{
MapPrint.bind();
$('printMap').innerHTML=uiIcon('printer');
const comparing=()=>!$('comparePage').hidden;
function updatePrintButton(){
 const blocked=comparing()&&RunHistory.comparePair().length!==2;
 $('printMap').disabled=blocked;$('printMap').title=blocked?'Select two runs to print a comparison':comparing()?'Print comparison (Ctrl+P)':'Print map (Ctrl+P)';
}
function openPrint(){
 if(comparing()){
  const pair=RunHistory.comparePair();if(pair.length!==2){toast('Select two runs to print a comparison.');return;}
  const pane=$('compareA').parentElement,wi=BoundaryMap.data?BoundaryMap.wisconsinBounds():[-10390000,5210000,-9630000,5960000];
  const boxes=pair.map(r=>r.summary.scope?.bounds_3857||wi);
  MapPrint.open({mode:'compare',name:`Comparison: ${runLabel(pair[0])} vs ${runLabel(pair[1])}`,runs:structuredClone(pair),runLabel,scopeLabel:Scope.label,
   query:Differences.query(pair),counties:BoundaryMap.data.features.filter(f=>f.properties.kind==='county'),
   lineage:id=>(catalog.get(id)?.lineage||[]).map(p=>p.label).join(' → '),
   view:{cx:RunHistory.view.cx,cy:RunHistory.view.cy,res:RunHistory.view.res,W:pane.clientWidth,H:pane.clientHeight},
   areaBounds:[Math.min(...boxes.map(b=>b[0])),Math.min(...boxes.map(b=>b[1])),Math.max(...boxes.map(b=>b[2])),Math.max(...boxes.map(b=>b[3]))]});
  return;
 }
 const features=Scope.features(state.scope),wisconsin=BoundaryMap.data?.features.find(f=>f.properties.kind==='state'&&f.properties.statefp==='55');
 MapPrint.open({mode:'map',
  name:state.name,scope:Scope.label(state.scope),runScope:result?Scope.label(result.run.spec.scope):null,runLabel,
  areaBounds:features.length?Scope.geoBounds(features):wisconsin?Scope.geoBounds([wisconsin]):null,
  layers:state.layers.filter(l=>l.visible&&catalog.has(l.layerId)).map(l=>({name:l.name,color:l.color,opacity:l.opacity,mode:l.mode,weight:l.weight,invert:l.invert,
   publisher:info(l).publisher,geometry:effectiveGeometry(info(l)),pointSize:l.pointSize,lineWidth:l.lineWidth})),
  run:result&&resultVisible?structuredClone(result.run):null,
  stale:!!(result&&analysisKey(result.run.spec)!==analysisKey(spec())),
  imagery:$('showImagery').checked,searchMarker:!!document.getElementById('searchMarker'),
  references:[['showStates','States'],['showCounties','Wisconsin counties'],['showMunicipalities','Cities, towns & villages']].filter(([id])=>$(id).checked).map(([,label])=>label)
 });
}
$('printMap').onclick=openPrint;
// Ctrl/Cmd+P opens the formatted print preview instead of printing the application screen.
document.addEventListener('keydown',e=>{if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='p'&&!e.altKey){e.preventDefault();if(!$('printDialog').open&&!$('printMap').disabled)openPrint();}});
return {update:updatePrintButton,open:openPrint};
})();
