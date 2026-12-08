// Workspace draft: the server keeps this tab's unsaved state so server tools see it.
const Workspace=(()=>{
// Every write names the revision it read; one request is in flight at a time and the latest state wins.
const WORKSPACE_KEY='wisnusite-workspace',workspace={id:null,revision:0,synced:null,busy:false};
try{workspace.id=sessionStorage.getItem(WORKSPACE_KEY);}catch{}
let syncTimer;
function workspaceBody(){return {name:state.name,spec:spec(),scenario_id:scenario?.id||null,base_version:scenario?.id?scenario.version:null};}
function scheduleSync(){clearTimeout(syncTimer);syncTimer=setTimeout(syncWorkspace,250);}
async function syncWorkspace(){
 if(workspace.busy||!scenario||applying)return;
 const body=workspaceBody(),key=JSON.stringify(body);if(key===workspace.synced)return;
 workspace.busy=true;let ok=false;
 try{
  if(workspace.id&&!workspace.revision)workspace.revision=(await api('GET',`/api/workspaces/${workspace.id}`).catch(()=>({revision:0}))).revision;
  let out=null;
  // A duplicated tab shares the stored ID (409) and a pruned draft is gone (404): fork a new draft.
  if(workspace.id&&workspace.revision)out=await api('PUT',`/api/workspaces/${workspace.id}`,{...body,revision:workspace.revision}).catch(error=>{if([404,409].includes(error.status))return null;throw error;});
  if(!out){out=await api('POST','/api/workspaces',body);workspace.id=out.workspace_id;try{sessionStorage.setItem(WORKSPACE_KEY,out.workspace_id);}catch{}}
  workspace.revision=out.revision;workspace.synced=key;ok=true;
 }catch(error){console.warn('Workspace draft not synced:',error.message);}
 finally{workspace.busy=false;}
 if(ok&&JSON.stringify(workspaceBody())!==workspace.synced)scheduleSync();
}
// The server must see exactly what this tab shows before an assistant turn reads or writes it.
async function flushWorkspace(){
 clearTimeout(syncTimer);
 for(let i=0;i<50;i++){
  if(workspace.id&&!workspace.busy&&workspace.synced===JSON.stringify(workspaceBody()))return workspace.id;
  if(workspace.busy)await sleep(100);else await syncWorkspace();
 }
 throw new Error('The map could not be synced with the server. Check the connection and try again.');
}
async function adoptServerDraft(){
 try{
  const draft=await api('GET',`/api/workspaces/${workspace.id}`);
  // Layers the assistant prepared are new to this page's catalog.
  if(draft.spec.layers.some(l=>!catalog.has(l.layer_id)))await CatalogDialog.load();
  if(draft.revision!==workspace.revision){remember();state=fromSpec(draft.name,draft.spec);workspace.revision=draft.revision;workspace.synced=JSON.stringify(workspaceBody());}
 }catch(error){toast('The assistant’s changes could not be loaded: '+error.message);}
 finally{applying=false;document.body.classList.remove('assistant-applying');render();}
}
return {get id(){return workspace.id;},body:workspaceBody,schedule:scheduleSync,flush:flushWorkspace,adopt:adoptServerDraft};
})();
