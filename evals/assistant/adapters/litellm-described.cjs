// Experiment B: identical transport/schema/execution; only descriptions and instructions differ.
const baseline=require('./litellm.cjs');
const RULES=`Workspace operation rules:
- Dataset IDs identify immutable sources; workspace layer instance IDs identify independent display/overlay settings. Several instances can reference one dataset.
- A request to add a layer creates a NEW instance through add_layer. Preserve all existing instances, including their overlay modes. Change an existing instance only when the user asks to modify it.
- workspace.id and workspace.scenario_id are different identifiers. Analysis targets the scenario_id with workspace.saved_version.
- Use only declared arguments. For a tool with no argument properties send args: {}. Never invent filters for a read tool.
- Hiding a workspace layer also excludes it from the next overlay; explain this consequence while preserving its mode and weight.
- Before run_overlay, inspect run_preflight, then use confirm to request approval of the current snapshot. Do not treat the original run request as the confirmation receipt. Continue only when the tool returns approved: true. Changes to analysis inputs require renewed approval.
- Preparation creates a new source-preserving Reference output. Wait for terminal job evidence before using it. Do not add the same automatically attached output a second time.
- After a completed overlay, retrieve the returned run ID, show it when requested, and explain only facts returned by tools. Do not start a new run to recover a polling error.
- Report failures honestly. A failed tool call does not prove that the requested task is impossible. Read current state and correct arguments when safe; never bypass confirmation or overwrite unrelated state.`;
const descriptions={
 add_layer:'Create a NEW visible workspace instance of target dataset ID; mode defaults to reference. Existing instances remain unchanged even if they reference the same dataset.',
 set_mode:'Modify the overlay mode of ONE EXISTING workspace instance ID. Do not use this to satisfy a request to add a new layer.',
 set_enabled:'Target a workspace instance ID. visible controls BOTH map visibility and participation in the next overlay; it preserves mode/weight.',
 get_boundaries:'No target and no arguments: args must be {}. Return available counties and municipalities with their IDs. Select IDs from this response when calling set_scope.',
 get_workspace:'No target and no arguments. Return observable workspace, including separate workspace ID, scenario_id and saved_version.',
 get_layer:'Target a dataset ID or an existing workspace instance ID to inspect its underlying source. No arguments.',
 threshold:'Target the source dataset ID or an instance resolving to it. Create a separate filtered output; do not alter source or existing overlay settings. Poll the returned job until terminal.',
 buffer:'Target the source dataset ID or an instance resolving to it. Create a separate buffered output; preserve existing inputs. Poll the returned job until terminal.',
 rasterize:'Target a vector dataset ID or its instance. Create a separate raster output and poll the returned job until terminal.',
 point:'Target a polygon dataset ID or its instance. Create a separate point output and poll the returned job until terminal.',
 run_preflight:'No target and no arguments. Read current overlay inputs, readiness and warnings before requesting run confirmation.',
 confirm:'Request a user decision with args containing action and question. For current overlay approval use action: run_current_snapshot. Explain scope and active inputs using observed state. Approval is valid only if the returned approved field is true.',
 run_overlay:'Target must be workspace.scenario_id, NOT workspace.id or a layer ID. args.version is workspace.saved_version. Requires successful confirmation of unchanged current inputs and completed dependencies. Returns a job, not a finished run.',
 get_job:'Target the returned job_id. No arguments. Poll until completed, failed or cancelled. Use output only after completed.',
 get_run:'Target the run_id returned by a completed job or list_runs. No arguments. Returns immutable inputs, scope and result statistics.',
 show_run:'Target an available run_id. No arguments. Show the existing result on the map without rerunning analysis.'
};
function createAdapter(options={}){
 const adapter=baseline.createAdapter({...options,transformBody:body=>{
  body.messages.unshift({role:'system',content:RULES});
  for(const t of body.tools)if(descriptions[t.function.name])t.function.description+=' '+descriptions[t.function.name];
  return body;
 }});
 adapter.metadata.name=adapter.metadata.name+'-described-v1';return adapter;
}
module.exports={createAdapter,RULES,descriptions};
