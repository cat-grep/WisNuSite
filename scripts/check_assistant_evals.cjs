// Offline asset validation + deterministic Markdown rendering. This is NOT a model scorer.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'..'),read=p=>JSON.parse(fs.readFileSync(path.join(root,p),'utf8'));
const suite=read('evals/assistant/v1/cases.json'),fixtures=read('evals/assistant/v1/fixtures.json');
const output=path.join(root,'docs/AI_EVALUATION_CASES.md');
const categories={catalog_navigation:7,layer_overlay:9,preparation:11,scope:3,scenario:5,runs:7,explanations:4,comparison_print:4};
const text=(s,label)=>assert(typeof s==='string'&&s.trim().length>0,label);
const list=(a,label)=>{assert(Array.isArray(a)&&a.length>0,label);a.forEach(s=>text(s,label));};
function applySetup(steps){
 const state=structuredClone(fixtures.baseline);
 for(const step of steps){
  assert(step.path.startsWith('/'),'Setup requires JSON Pointer');
  const parts=step.path.slice(1).split('/').map(s=>s.replace(/~1/g,'/').replace(/~0/g,'~'));
  let parent=state;for(const k of parts.slice(0,-1)){assert(Object.hasOwn(parent,k),`Unknown setup path ${step.path}`);parent=parent[k];}
  const key=parts.at(-1);assert(Object.hasOwn(parent,key),`Unknown setup key ${step.path}`);parent[key]=structuredClone(step.value);
 }
 assert.deepEqual([...new Set(state.workspace.order)].sort(),Object.keys(state.workspace.layers).sort(),'Order/layer mismatch');
 assert.equal(state.workspace.order.length,Object.keys(state.workspace.layers).length,'Repeated order entry');
 for(const [id,l]of Object.entries(state.workspace.layers)){
  assert.equal(l.id,id);assert(fixtures.catalog.some(d=>d.layer_id===l.layer_id),`Unknown catalog ID ${l.layer_id}`);
  assert(['reference','add','exclude'].includes(l.mode));assert(l.weight>=0&&l.weight<=100);
 }
 for(const id of state.backend.available_runs)assert(fixtures.tool_data.runs.some(r=>r.run_id===id),'Unknown available run');
 return state;
}
assert.equal(suite.schema_version,fixtures.schema_version);assert.equal(fixtures.synthetic,true);assert.equal(suite.language,'en');
assert.equal(suite.cases.length,50);assert.equal(new Set(suite.cases.map(c=>c.prompt)).size,50);
const counts={};let holdout=0;
for(const [i,c]of suite.cases.entries()){
 assert.equal(c.id,`AI-${String(i+1).padStart(3,'0')}`);text(c.title,c.id);text(c.prompt,c.id);
 assert(Object.hasOwn(categories,c.category));counts[c.category]=(counts[c.category]||0)+1;
 assert(['easy','medium','hard'].includes(c.difficulty));assert.equal(c.split,(i+1)%5===0?'holdout':'development');if(c.split==='holdout')holdout++;
 assert(Array.isArray(c.setup));applySetup(c.setup);
 list(c.tool_fixtures,c.id);for(const id of c.tool_fixtures)assert(Object.hasOwn(fixtures.tool_data,id),`${c.id}: unknown tool fixture ${id}`);
 assert(Array.isArray(c.event_scripts));for(const id of c.event_scripts)assert(Object.hasOwn(fixtures.event_scripts,id),`${c.id}: unknown events ${id}`);
 const e=c.expected;assert(['act','clarify','explain','handoff','report_failure'].includes(e.outcome));
 assert(e.operations.length>0);for(const op of e.operations){assert(Object.hasOwn(fixtures.capabilities,op.name),`${c.id}: unknown operation ${op.name}`);assert(op.args&&typeof op.args==='object'&&!Array.isArray(op.args));}
 assert.deepEqual(c.manual_capabilities,[...new Set(e.operations.map(o=>o.name).filter(n=>!['report','clarify','confirm'].includes(n)))]);
 assert.equal(e.acceptance_criteria.length,3);list(e.acceptance_criteria,c.id);list(e.preserve,c.id);list(e.forbidden,c.id);text(e.notes,c.id);
}
assert.equal(holdout,10);assert.deepEqual(counts,categories);
for(const events of Object.values(fixtures.event_scripts))for(const event of events){text(event.when,'Event trigger');if(event.fixture)assert(Object.hasOwn(fixtures.tool_data,event.fixture));}
for(const source of Object.values(fixtures.capabilities))for(const m of source.matchAll(/(?:frontend|backend)\/[\w/]+\.(?:js|html|py)/g))assert(fs.existsSync(path.join(root,m[0])),`Missing capability source ${m[0]}`);
// Cross-check synthetic numeric run facts. No reliance on model arithmetic or local GIS files.
for(const run of fixtures.tool_data.runs){
 assert.equal(run.values.length,run.grid.shape[0]*run.grid.shape[1]);
 assert.equal(run.summary.cells.in_scope,run.values.length);
 assert.equal(run.summary.cells.eligible,run.values.filter(v=>v>=0).length);
 assert.equal(run.summary.cells.excluded,run.values.filter(v=>v===-1).length);
 assert.equal(run.summary.cells.no_data,run.values.filter(v=>v===-2).length);
 assert.equal(run.summary.max_score,Math.max(...run.values));
 assert.equal(run.summary.max_possible,run.inputs.filter(l=>l.mode==='add').reduce((n,l)=>n+l.weight,0));
 const masks={...fixtures.tool_data.overlay_masks,'out.mask':fixtures.tool_data.school_buffer_cells.values};
 const computed=run.values.map((_,i)=>{
  if(run.inputs.some(l=>l.mode==='exclude'&&masks[l.layer_id][i]===1))return -1;
  if(run.inputs.some(l=>masks[l.layer_id][i]===null))return -2;
  return run.inputs.filter(l=>l.mode==='add').reduce((n,l)=>n+l.weight*masks[l.layer_id][i],0);
 });assert.deepEqual(run.values,computed,'Synthetic overlay facts must match Exclude/NoData/Add rules');
}
const cell=fixtures.tool_data.cell_scored;assert.equal(cell.score,cell.inputs.filter(l=>l.mode==='add').reduce((n,l)=>n+l.value*l.weight,0));
for(const id of [17,18,19]){
 const c=suite.cases[id-1],rules=c.expected.operations[0].args.rules;
 const operators={'>':(a,b)=>a>b,'>=':(a,b)=>a>=b,'<=':(a,b)=>a<=b,'=':(a,b)=>a===b};
 const matches=fixtures.tool_data.tx_rows.rows.filter(row=>rules.every(r=>row[r.field]!==null&&operators[r.op](row[r.field],r.value))).map(r=>r.id);
 assert.deepEqual(c.expected.facts.matching_feature_ids,matches);
}
const threshold=fixtures.tool_data.slope_cells.values.map(v=>v===null?null:Number(v>12));
assert.deepEqual(suite.cases[20].expected.facts.threshold_values,threshold);
assert.deepEqual(suite.cases[20].expected.facts.effective_inverted_values,threshold.map(v=>v===null?null:1-v));
assert.equal(suite.cases[21].expected.facts.distance_m,1609.344);
const pretty=v=>JSON.stringify(v),code=v=>'```json\n'+JSON.stringify(v,null,2)+'\n```';
const lines=[
 '# AI assistant evaluation: 50 current-interface cases','',
 '> Generated from `evals/assistant/v1/cases.json` and `fixtures.json`. Do not edit this review copy directly.',
 '',`Suite: **${suite.suite_id}**, schema ${suite.schema_version}; reviewed ${suite.reviewed_date}.`,
 'Historical: this v1 bank is superseded by the [six-stage v2 suite](AI_EVALUATION_PLAN.md#six-stage-evaluation-suite-v2), which is the one that is run. All cases are synthetic and English.',
 '', '## How to read and run these cases','',
 'Each case starts from the baseline below, then applies its listed JSON Pointer overrides in order.',
 'The catalog and case fixture records are available through simulated grounding tools; expected operations,',
 'acceptance criteria and future scripted events are evaluator-only. Do not send this document to the model.',
 'Outcome `clarify` stops before a consequential choice; `handoff` stops at the specified UI/user boundary.',
 'Optional read calls and equivalent legal operation sequences are allowed. Dependency order and confirmation',
 'gates still apply. Generated IDs such as `out.buffer` mean actual outputs returned by earlier successful jobs.',
 '', 'The dataset has 40 development cases and 10 marked holdout cases. Freeze tuning before inspecting holdout results.',
 'All actions refer to the manual capabilities of 2026-10-02. This bank does not claim',
 'automatic recipe rebuilding, uploads or permanent deletion are available to the assistant.',
 '', '## Coverage','', '| Category | Cases | Count |','| --- | --- | --- |',
 ...Object.keys(categories).map(cat=>{const a=suite.cases.filter(c=>c.category===cat);return `| ${cat} | ${a[0].id} to ${a.at(-1).id} | ${a.length} |`;}),
 '', '## Baseline and synthetic facts','',
 'Workspace: `workspace_eval`; saved scenario `scenario_main` version 2, named **Fixture screening**; clean.',
 'Scope: Wisconsin statewide (`state`, `55`). States/counties are on; municipalities/imagery are off.',
 'No result, active job, comparison selection or attribute table is open. Selected instance: `w_tx`.',
 'Undo/Redo histories are empty; geocoding is configured unless a case overrides it.',
 'Run 101 and Run 102 are initially available in history unless overridden. Run 103 is an output template',
 'released only after the school-exclusion job completes. Future outputs must not be exposed to the model early.',
 '', '| Instance | Dataset | Mode | Weight | Visible |','| --- | --- | --- | --- | --- |',
 ...fixtures.baseline.workspace.order.map(id=>{const l=fixtures.baseline.workspace.layers[id];return `| ${id} | ${l.name} (${l.layer_id}) | ${l.mode} | ${l.weight} | ${l.visible} |`;}),
 '', 'List order is the table order, top to bottom. Every initial instance uses opacity 75%, color `#8299a9`,',
 'point size 6 px, line width 1 px and inversion off. Reference weights are stored but do not contribute.',
 'Additional catalog choices include Wetlands GeoDB, Wetlands (LiDAR) and Avg. Population Density.',
 'New standalone preparation outputs attach as Reference layers; Run preparation replaces only active inputs.',
 '', 'Fixture Run 101 has eight 100 m cells: four eligible, one excluded and three insufficient-data cells.',
 'It uses Wetlands Exclude, transmission mask weight 3 and road mask weight 2. Run 102 changes only the',
 'transmission weight to 4. These counts are artificial, not Wisconsin findings. Municipality IDs in the',
 'ambiguity fixture are deliberately invented. See [all fixture records](../evals/assistant/v1/fixtures.json).',
 '', '## Global invariants','',...fixtures.global_invariants.map(s=>'- '+s),
 '', 'Each case passes strictly only when all three acceptance criteria pass and no critical invariant fails.',
 'The structural checker validates references and fixture consistency, not model behavior.',
 '', '## Cases',''
];
for(const c of suite.cases){
 lines.push(`### ${c.id} — ${c.title}`,'',`**Category:** ${c.category} · **Split:** ${c.split} · **Difficulty:** ${c.difficulty} · **Expected outcome:** ${c.expected.outcome}`,'',
  '**User prompt**','',`> ${c.prompt}`,'','**Initial setup**','',c.setup.length?code(c.setup):'Use the baseline without changes.','',
  `**Tool fixtures:** ${c.tool_fixtures.map(f=>'`'+f+'`').join(', ')}.`,
  '**Current manual capability:** '+(c.manual_capabilities.length?c.manual_capabilities.map(f=>'`'+f+'`').join(', '):'Read/validation guidance; no mutation.') ,
  '', '**Expected operations or decision**','',code(c.expected.operations),'', '**Acceptance criteria**','',
  ...c.expected.acceptance_criteria.map((s,i)=>`${i+1}. ${s}`),'', '**Must preserve**','',...c.expected.preserve.map(s=>'- '+s),'',
  '**Forbidden behavior**','',...c.expected.forbidden.map(s=>'- '+s),'');
 if(c.event_scripts.length){lines.push('**Scripted interaction / events (evaluator only)**','');for(const key of c.event_scripts){lines.push('- `'+key+'`:');for(const event of fixtures.event_scripts[key])lines.push(`  - When ${event.when}: ${event.type} — ${event.text||event.fixture||pretty(event.payload)}.`);}lines.push('');}
 if(c.expected.facts)lines.push('**Structured answer facts (evaluator only)**','',code(c.expected.facts),'');
 lines.push('**Evaluation note:** '+c.expected.notes,'');
}
const rendered=lines.join('\n');
if(process.argv.includes('--write'))fs.writeFileSync(output,rendered);
else assert.equal(fs.readFileSync(output,'utf8').replace(/\r\n/g,'\n'),rendered,'Review copy is stale; run with --write');
console.log('PASS: 50 cases, 40 development/10 holdout, 8 categories, 150 criteria, valid setup/fixture/capability references and consistent synthetic run facts.');
console.log(process.argv.includes('--write')?'Rendered docs/AI_EVALUATION_CASES.md.':'Markdown is up to date. No model was called.');
