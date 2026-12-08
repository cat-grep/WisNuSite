// Scenarios: draft, save, open, copy, delete, undo/redo and settings files.
const Scenarios=(()=>{
function renderToolbar(){
 $('scenarioName').value=state.name;$('undo').disabled=!past.length;$('redo').disabled=!future.length;
 $('save').innerHTML=uiIcon('save')+'<span>Save'+(dirty()?' •':'')+'</span>';$('save').title=isDraft()?'Not saved yet: Save stores this scenario':'Save a new version';
}
// A draft (no ID yet) lives only in this page; it is stored on its first Save or Run overlay,
// so opening the app or starting a scenario does not leave unused records behind.
const isDraft=()=>!scenario?.id;
function rememberScenario(id){try{id?localStorage.setItem(SCENARIO_KEY,id):localStorage.removeItem(SCENARIO_KEY);}catch{}}
function adopt(stored){
 scenario={id:stored.scenario_id,version:stored.version};state=fromSpec(stored.name,stored.spec);
 savedJson=JSON.stringify({name:state.name,spec:spec()});past=[];future=[];
 rememberScenario(stored.scenario_id);
}
function startDraft(name,layers){
 scenario={id:null,version:0};state={name,scope:STATEWIDE,layers};
 savedJson=JSON.stringify({name:state.name,spec:spec()});past=[];future=[];
}
// The starter layers a new scenario opens with, when they exist in this catalog.
function defaultLayers(){
 const byName=new Map([...catalog.values()].map(l=>[l.name,l])),layers=[];
 for(const [name,mode] of DEFAULT_LAYERS){const layer=byName.get(name);if(layer)layers.push({...instance(layer,mode),color:layerColor(layer,layers.length)});}
 return layers;
}
async function loadScenario(){
 let stored=null,id=null;
 try{id=localStorage.getItem(SCENARIO_KEY);}catch{}
 // This browser reopens its own scenario; a new browser starts from an unsaved default draft.
 if(id)stored=await api('GET',`/api/scenarios/${id}`).catch(()=>null);
 if(stored)adopt(stored);else{rememberScenario(null);startDraft(state.name,defaultLayers());}
}
async function save(){
 const body={base_version:scenario.version,name:state.name,spec:spec()};
 try{
  const stored=isDraft()?await api('POST','/api/scenarios',{name:body.name,spec:body.spec}):await api('PUT',`/api/scenarios/${scenario.id}`,body);
  scenario={id:stored.scenario_id,version:stored.version};rememberScenario(stored.scenario_id);
  savedJson=JSON.stringify({name:body.name,spec:body.spec});render();return true;
 }
 catch(error){
  if(error.status===409){if(confirm('This scenario was changed elsewhere since you opened it. Load the latest version? Your unsaved changes will be discarded.')){adopt(await api('GET',`/api/scenarios/${scenario.id}`));render();}}
  else toast(error.message);
  return false;
 }
}
$('save').onclick=async()=>{if(!dirty()&&!isDraft()){toast(`Saved · version ${scenario.version}`);return;}if(await save())toast(`Saved as version ${scenario.version}.`);};
$('scenarioName').onchange=e=>{const name=e.target.value.trim()||'Untitled scenario';mutate(()=>state.name=name);};
$('undo').onclick=()=>{if(!past.length||held())return;future.push(JSON.stringify(state));state=JSON.parse(past.pop());render();};
$('redo').onclick=()=>{if(!future.length||held())return;past.push(JSON.stringify(state));state=JSON.parse(future.pop());render();};
$('export').onclick=()=>{const blob=new Blob([JSON.stringify({scenario_id:scenario?.id,saved_version:scenario?.version,unsaved_changes:dirty(),name:state.name,spec:spec()},null,2)],{type:'application/json'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='wisnusite-scenario.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);};
// Import accepts an exported file (or a bare spec); layers missing from this catalog are skipped.
$('import').onclick=()=>$('importFile').click();
$('importFile').onchange=async e=>{
 const file=e.target.files[0];e.target.value='';if(!file)return;
 try{
  const data=JSON.parse(await file.text()),imported=data.spec||data;
  if(!Array.isArray(imported.layers))throw new Error('The file has no layer list.');
  const known=imported.layers.filter(l=>catalog.has(l.layer_id)),skipped=imported.layers.length-known.length;
  const next=fromSpec(typeof data.name==='string'&&data.name.trim()?data.name.trim():state.name,{scope:imported.scope,layers:known});
  next.layers.forEach(l=>l.id=crypto.randomUUID());
  mutate(()=>state=next);
  toast(`Imported ${known.length} layer${known.length===1?'':'s'} from ${file.name}${skipped?`; skipped ${skipped} not in this catalog`:''}. Save to keep them.`,7000);
 }catch(error){toast('Could not import settings: '+error.message,7000);}
};
window.addEventListener('beforeunload',e=>{if(scenario&&dirty())e.preventDefault();});
// Scenarios: new, open, save as copy ----------------------------------------------------
// Switching scenarios mid-run would attach the run to the wrong workspace.
function busy(){
 if(Activity.active){Activity.show();toast('Wait for the task to finish, or cancel it, before switching scenarios.');return true;}
 if(assistantUI?.busy){toast('Wait for the assistant to finish, or cancel its request, before switching scenarios.');return true;}
 return false;
}
// Leaving the current scenario with unsaved edits asks: save, discard, or stay.
let leaveResolve=null;
function confirmLeave(action){
 if(busy())return Promise.resolve(false);
 if(!scenario||!dirty())return Promise.resolve(true);
 $('unsavedText').textContent=isDraft()?`“${state.name}” has not been saved yet. Save it before you ${action}?`:`“${state.name}” has unsaved changes. Save them as version ${scenario.version+1} before you ${action}?`;
 $('unsavedDialog').showModal();
 return new Promise(resolve=>leaveResolve=resolve);
}
function settleLeave(value){const resolve=leaveResolve;leaveResolve=null;$('unsavedDialog').close();resolve?.(value);}
$('unsavedSave').onclick=async()=>{$('unsavedSave').disabled=true;const saved=await save();$('unsavedSave').disabled=false;settleLeave(saved);};
$('unsavedDiscard').onclick=()=>settleLeave(true);
$('unsavedCancel').onclick=$('closeUnsaved').onclick=()=>settleLeave(false);
$('unsavedDialog').addEventListener('close',()=>{if(leaveResolve)settleLeave(false);});
// Runs stay with the scenario that produced them; the new workspace starts without a shown result.
function switchTo(stored){adopt(stored);resetWorkspace();}
function resetWorkspace(){result=null;resultVisible=true;LayerList.closeSettings();$('mapPopup').hidden=true;render();}
let scenarioDialogMode='new';
function openScenarioDialog(mode){
 scenarioDialogMode=mode;const copy=mode==='copy';
 $('scenarioDialogTitle').textContent=copy?'Save as copy':'New scenario';
 $('scenarioDialogHint').textContent=copy
  ?(isDraft()?'Saves these layers, settings and analysis area under a new name.':(dirty()?`The copy includes your unsaved edits; “${state.name}” stays at its last saved version (${scenario.version}).`:'The copy starts with the same layers, settings and analysis area.')+' Earlier runs stay with the original.')
  :'Starts statewide. It is stored when you first Save or Run overlay.';
 $('scenarioDialogName').value=copy?`${state.name} (copy)`.slice(0,200):'Untitled scenario';
 $('scenarioDefaultsLabel').hidden=copy;$('scenarioDefaults').checked=true;
 $('scenarioDialogSubmit').textContent=copy?'Save copy':'Create';
 $('scenarioDialog').showModal();$('scenarioDialogName').select();
}
$('newScenario').onclick=async()=>{if(await confirmLeave('start a new scenario'))openScenarioDialog('new');};
$('saveCopy').onclick=()=>{if(scenario&&!busy())openScenarioDialog('copy');};
$('closeScenarioDialog').onclick=$('cancelScenarioDialog').onclick=()=>$('scenarioDialog').close();
$('scenarioForm').onsubmit=async e=>{
 e.preventDefault();const name=$('scenarioDialogName').value.trim(),copy=scenarioDialogMode==='copy';
 if(!name){$('scenarioDialogName').focus();return;}
 const button=$('scenarioDialogSubmit');button.disabled=true;
 try{
  if(!copy){
   $('scenarioDialog').close();startDraft(name,$('scenarioDefaults').checked?defaultLayers():[]);resetWorkspace();
   toast(`Started “${name}”. Save or Run overlay to keep it.`);return;
  }
  const stored=await api('POST','/api/scenarios',{name,spec:spec()});
  $('scenarioDialog').close();switchTo(stored);
  toast(`Saved a copy as “${stored.name}”. You are now editing the copy.`);
 }catch(error){toast(error.message,7000);}
 finally{button.disabled=false;}
};
let scenarioItems=[];
async function openScenarioList(){
 $('scenarioFilter').value='';$('scenarioList').replaceChildren();$('scenarioListStatus').textContent='Loading…';
 $('openScenarioDialog').showModal();
 try{scenarioItems=(await api('GET','/api/scenarios')).items;renderScenarioList();}
 catch(error){$('scenarioListStatus').textContent=error.message;}
}
function renderScenarioList(){
 const q=$('scenarioFilter').value.trim().toLowerCase(),items=scenarioItems.filter(s=>s.name.toLowerCase().includes(q));
 const counts=new Map();RunHistory.runs.forEach(r=>counts.set(r.scenario_id,(counts.get(r.scenario_id)||0)+1));
 $('scenarioListStatus').textContent=items.length?'Most recently saved first.':scenarioItems.length?'No scenarios match this filter.':'No saved scenarios yet.';
 $('scenarioList').innerHTML=items.map(s=>{
  const current=s.scenario_id===scenario?.id,n=counts.get(s.scenario_id)||0;
  return `<div class="list-item ${current?'current':''}" data-id="${esc(s.scenario_id)}"><button type="button" class="list-main" data-scenario="${esc(s.scenario_id)}">${current?'<span class="badge">Open now</span>':''}<strong>${esc(s.name)}</strong><span>Version ${s.version} · saved ${esc(new Date(s.updated_at).toLocaleString())} · ${n} run${n===1?'':'s'}</span></button><button type="button" class="icon list-delete" data-delete="${esc(s.scenario_id)}" title="Delete scenario" aria-label="Delete ${esc(s.name)}">${uiIcon('trash-2')}</button></div>`;
 }).join('');
}
// A scenario without runs is removed; one with runs is retired and its runs become hidden runs.
function askDelete(id){
 const item=scenarioItems.find(s=>s.scenario_id===id),row=$('scenarioList').querySelector(`[data-id="${CSS.escape(id)}"]`);if(!item||!row)return;
 const n=RunHistory.runs.filter(r=>r.scenario_id===id).length,current=id===scenario?.id;
 confirmInPlace(row,`<strong>Delete “${esc(item.name)}”?</strong> ${n?`Its ${n} run${n===1?'':'s'} move${n===1?'s':''} to Hidden runs, where ${n===1?'it':'they'} can be restored or deleted.`:'This cannot be undone.'}${current?' You are editing it; unsaved changes are discarded and a new draft opens.':''}`,
  ()=>deleteScenario(id),renderScenarioList);
}
async function deleteScenario(id){
 if(id===scenario?.id&&busy())return false;
 try{
  const out=await api('DELETE',`/api/scenarios/${id}`),name=scenarioItems.find(s=>s.scenario_id===id)?.name||'Scenario';
  scenarioItems=scenarioItems.filter(s=>s.scenario_id!==id);
  RunHistory.forgetScenario(id);
  if(result?.run.scenario_id===id)result=null;
  if(id===scenario?.id){rememberScenario(null);startDraft('Untitled scenario',defaultLayers());resetWorkspace();}
  render();renderScenarioList();
  toast(`Deleted “${name}”.${out.runs_archived?` ${out.runs_archived} run${out.runs_archived===1?'':'s'} moved to Hidden runs.`:''}`);
  return true;
 }catch(error){$('scenarioListStatus').textContent=error.message;return false;}
}
$('openScenario').onclick=()=>{if(!busy())openScenarioList();};
$('closeOpenScenario').onclick=()=>$('openScenarioDialog').close();
$('scenarioFilter').oninput=renderScenarioList;
$('scenarioList').onclick=async e=>{
 const del=e.target.closest('[data-delete]');if(del){askDelete(del.dataset.delete);return;}
 const button=e.target.closest('[data-scenario]');if(!button)return;
 const id=button.dataset.scenario;
 if(id===scenario?.id){$('openScenarioDialog').close();return;}
 if(!await confirmLeave('open another scenario'))return;
 try{const stored=await api('GET',`/api/scenarios/${id}`);$('openScenarioDialog').close();switchTo(stored);toast(`Opened “${stored.name}” · version ${stored.version}.`);}
 catch(error){$('scenarioListStatus').textContent=error.message;}
};
// Less frequent file actions live in one menu beside Save and Print.
$('moreActions').innerHTML=uiIcon('ellipsis');
$('export').innerHTML=uiIcon('download')+'<span>Export settings (JSON)</span>';$('import').innerHTML=uiIcon('upload')+'<span>Import settings (JSON)</span>';
function closeFileMenu(){$('fileMenu').hidden=true;$('moreActions').setAttribute('aria-expanded','false');}
$('moreActions').onclick=e=>{
 e.stopPropagation();if(!$('fileMenu').hidden){closeFileMenu();return;}
 const menu=$('fileMenu'),r=$('moreActions').getBoundingClientRect();menu.hidden=false;$('moreActions').setAttribute('aria-expanded','true');
 menu.style.left=Math.max(8,Math.min(innerWidth-menu.offsetWidth-8,r.right-menu.offsetWidth))+'px';menu.style.top=r.bottom+4+'px';menu.querySelector('button').focus();
};
$('fileMenu').addEventListener('click',closeFileMenu);
document.addEventListener('click',e=>{if(!e.target.closest('#fileMenu,#moreActions'))closeFileMenu();});
document.addEventListener('keydown',e=>{if(e.key==='Escape')closeFileMenu();});
return {isDraft,startDraft,load:loadScenario,save,busy,renderToolbar};
})();
