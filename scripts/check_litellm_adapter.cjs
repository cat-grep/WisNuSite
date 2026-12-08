const {test}=require('node:test'),assert=require('node:assert/strict');
const {createAdapter,settings,toolSchemas,transcript}=require('../evals/assistant/adapters/litellm.cjs');
const {publicTools}=require('../evals/assistant/harness/simulator.cjs');
const env={OPENAI_EVAL_MODEL:'openai/test-model',LITELLM_MASTER_KEY:'secret-test-only',AI_EVAL_MAX_REQUESTS:'100'};
const request={context:{workspace:{}},messages:[{role:'system',text:'Test'},{role:'user',text:'Read workspace'}],tools:publicTools(),signal:new AbortController().signal};
const completion=message=>({ok:true,json:async()=>({choices:[{finish_reason:'stop',message}],usage:{prompt_tokens:20,completion_tokens:5}})});
test('configuration requires model and protects local gateway credentials',()=>{
 assert.throws(()=>settings({}),/MODEL/);assert.throws(()=>settings({...env,LITELLM_BASE_URL:'https://example.com'}),/loopback/);
 assert.throws(()=>settings({...env,LITELLM_BASE_URL:'http://user:pass@localhost:4000'}),/loopback/);
 assert.throws(()=>settings({...env,AI_EVAL_MAX_REQUESTS:'0'}),/Invalid/);
});
test('all exposed tools have schemas; typed booleans, rules and optional style fields',()=>{
 const schemas=toolSchemas(publicTools());assert.equal(schemas.length,publicTools().length);
 assert.equal(schemas.find(t=>t.function.name==='set_invert').function.parameters.properties.args.properties.invert.type,'boolean');
 assert.equal(schemas.find(t=>t.function.name==='threshold').function.parameters.properties.args.properties.rules.items.required.length,3);
 assert.equal(schemas.find(t=>t.function.name==='set_style').function.parameters.properties.args.required,undefined);
});
test('operation and receipt translate to paired native tool messages',()=>{
 const result=transcript([{role:'assistant',operation:{id:'step-1',name:'get_workspace',args:{}}},{role:'tool',result:{ok:true}}],{});
 assert.equal(result[0].tool_calls[0].id,result[1].tool_call_id);assert.equal(result[1].content,'{"ok":true}');
});
test('model calls use a fixed alias, no parallel calls, usage and normalized operation',async()=>{
 let sent;const adapter=createAdapter({env,fetchImpl:async(url,options)=>{sent={url,...options};return completion({tool_calls:[{function:{name:'get_workspace',arguments:'{"args":{}}'}}]});}});
 const output=await adapter.next(request),body=JSON.parse(sent.body);
 assert.deepEqual(output.operation,{name:'get_workspace',args:{}});assert.equal(output.usage.input_tokens,20);
 assert.equal(body.model,'wisnusite-eval');assert.equal(body.parallel_tool_calls,false);assert.equal(body.max_completion_tokens,2048);
 assert.equal(sent.redirect,'error');assert.ok(!sent.body.includes(env.LITELLM_MASTER_KEY));
 assert.ok(!JSON.stringify(adapter.metadata).includes(env.LITELLM_MASTER_KEY));assert.equal(output.usage.cost_usd,undefined);
});
test('HTTP errors redact provider payloads and never retry',async()=>{
 let count=0;const adapter=createAdapter({env,fetchImpl:async()=>{count++;return {ok:false,status:401,json:()=>{throw Error('secret');}};}});
 await assert.rejects(adapter.next(request),/^Error: Gateway HTTP 401; not retried$/);assert.equal(count,1);
});
test('abort propagates and prevents follow-up calls',async()=>{
 const abort=new AbortController();abort.abort();let calls=0;
 await assert.rejects(createAdapter({env,fetchImpl:async()=>{calls++;}}).next({...request,signal:abort.signal}),/cancelled/);assert.equal(calls,0);
});
test('malformed or parallel tool responses fail without executing a partial operation',async()=>{
 for(const tool_calls of [[{function:{name:'get_workspace',arguments:'bad'}}],[{},{}]]){
  const output=await createAdapter({env,fetchImpl:async()=>completion({tool_calls})}).next(request);
  assert.ok(output.adapter_failure);assert.equal(output.operation,undefined);assert.equal(output.usage.output_tokens,5);
 }
});
test('process-wide cap survives adapter recreation',async()=>{
 await assert.rejects(createAdapter({env:{...env,AI_EVAL_MAX_REQUESTS:'1'},fetchImpl:async()=>{throw Error('must not call');}}).next(request),/cap reached/);
});
test('truncated provider responses retain usage and fail the trial',async()=>{
 const {runTrial}=require('../evals/assistant/harness/runner.cjs');
 const fixture=require('../evals/assistant/v1/fixtures.json'),suite=require('../evals/assistant/v1/cases.json');
 const adapter=createAdapter({env,fetchImpl:async()=>({ok:true,json:async()=>({choices:[{finish_reason:'length',message:{content:'partial'}}],usage:{prompt_tokens:10,completion_tokens:2048}})})});
 const trial=await runTrial(fixture,suite.cases[0],adapter);
 assert.match(trial.adapter_error,/Incomplete/);assert.equal(trial.usage[0].output_tokens,2048);assert.equal(trial.trace.length,0);
});
test('multi-case selection validates command options',()=>{
 const {options}=require('./run_assistant_evals.cjs');
 assert.equal(options(['--case','AI-001,AI-008','--repeats','1']).caseId,'AI-001,AI-008');
});
test('description experiment changes only instructions and tool descriptions',async()=>{
 const described=require('../evals/assistant/adapters/litellm-described.cjs');
 const bodies=[];const fetchImpl=async(url,init)=>{bodies.push(JSON.parse(init.body));return completion({content:'Done'});};
 await createAdapter({env,fetchImpl}).next(request);
 await described.createAdapter({env,fetchImpl}).next(request);
 const [a,b]=bodies;b.messages.shift();
 for(let i=0;i<a.tools.length;i++)b.tools[i].function.description=a.tools[i].function.description;
 assert.deepEqual(a,b);
 assert.ok(!/AI-\d{3}|w_tx|scenario_main|55025|115/.test(described.RULES+JSON.stringify(described.descriptions)));
});
test('Claude uses its own alias, model variable and max_tokens; thinking stays off and is recorded',async()=>{
 const claudeEnv={ANTHROPIC_EVAL_MODEL:'anthropic/test-claude',LITELLM_MASTER_KEY:'secret-test-only',AI_EVAL_MAX_REQUESTS:'100',AI_EVAL_REASONING_EFFORT:'low'};
 assert.throws(()=>settings({LITELLM_MASTER_KEY:'k'},'anthropic'),/ANTHROPIC_EVAL_MODEL=anthropic\//);
 assert.throws(()=>settings({...claudeEnv,ANTHROPIC_EVAL_MODEL:'openai/gpt'},'anthropic'),/ANTHROPIC_EVAL_MODEL/);
 assert.throws(()=>settings(claudeEnv,'unknown-provider'),/AI_EVAL_PROVIDER/);
 let sent;const fetchImpl=async(url,options)=>{sent=JSON.parse(options.body);return completion({tool_calls:[{function:{name:'get_workspace',arguments:'{"args":{}}'}}]});};
 for(const adapter of [createAdapter({env:claudeEnv,provider:'anthropic',fetchImpl}),createAdapter({env:{...claudeEnv,AI_EVAL_PROVIDER:'anthropic'},fetchImpl})]){
  const output=await adapter.next(request);
  assert.deepEqual(output.operation,{name:'get_workspace',args:{}});
  assert.equal(sent.model,'wisnusite-eval-claude');assert.equal(sent.max_tokens,2048);assert.equal(sent.max_completion_tokens,undefined);
  assert.equal(sent.reasoning_effort,undefined,'extended thinking is never requested');assert.equal(sent.parallel_tool_calls,false);
  assert.equal(adapter.metadata.provider,'anthropic');assert.equal(adapter.metadata.name,'litellm-anthropic');assert.equal(adapter.metadata.model,'anthropic/test-claude');
  assert.match(adapter.metadata.reasoning_effort,/^not applied: requested low/,'unsupported settings are recorded, not silently dropped');
 }
});
test('OpenAI defaults are unchanged when no provider is set',async()=>{
 let sent;await createAdapter({env:{...env,AI_EVAL_REASONING_EFFORT:'low'},fetchImpl:async(url,options)=>{sent=JSON.parse(options.body);return completion({content:'Done'});}}).next(request);
 assert.equal(sent.model,'wisnusite-eval');assert.equal(sent.reasoning_effort,'low');assert.equal(sent.max_completion_tokens,2048);
});
test('described experiment keeps the provider in its name',()=>{
 const described=require('../evals/assistant/adapters/litellm-described.cjs');
 assert.equal(described.createAdapter({env,fetchImpl:async()=>completion({content:'x'})}).metadata.name,'litellm-openai-described-v1');
 assert.equal(described.createAdapter({env:{ANTHROPIC_EVAL_MODEL:'anthropic/t',LITELLM_MASTER_KEY:'k'},provider:'anthropic',fetchImpl:async()=>completion({content:'x'})}).metadata.name,'litellm-anthropic-described-v1');
});
test('Claude requests mark tools and the first system message for prompt caching; OpenAI is unmarked',async()=>{
 const bodies=[];const fetchImpl=async(url,init)=>{bodies.push(JSON.parse(init.body));return completion({content:'Done'});};
 const claude=createAdapter({env:{ANTHROPIC_EVAL_MODEL:'anthropic/t',LITELLM_MASTER_KEY:'k',AI_EVAL_MAX_REQUESTS:'100'},provider:'anthropic',fetchImpl});
 await claude.next(request);await createAdapter({env,fetchImpl}).next(request);
 const [c,o]=bodies;
 assert.deepEqual(c.tools.at(-1).cache_control,{type:'ephemeral'});assert.equal(c.tools.filter(t=>t.cache_control).length,1);
 assert.deepEqual(c.messages[0].content,[{type:'text',text:'Test',cache_control:{type:'ephemeral'}}]);
 assert.ok(c.messages.at(-1).content.startsWith('Current observable workspace'),'changing context is never a cache breakpoint');
 assert.ok(!JSON.stringify(o).includes('cache_control'));assert.equal(o.messages[0].content,'Test');
 assert.equal(claude.metadata.prompt_cache,'ephemeral: tools + first system message');
 const {options}=require('./run_assistant_evals.cjs');assert.ok(options([]));
});
test('cache read and write tokens are recorded separately',async()=>{
 const output=await createAdapter({env,fetchImpl:async()=>({ok:true,json:async()=>({choices:[{finish_reason:'stop',message:{content:'x'}}],usage:{prompt_tokens:7000,completion_tokens:5,prompt_tokens_details:{cached_tokens:6000},cache_creation_input_tokens:0}})})}).next(request);
 assert.equal(output.usage.cached_tokens,6000);assert.equal(output.usage.cache_write_tokens,0);
});
test('experiment C types every ID field, describes every tool and maps IDs back to target',async()=>{
 const typed=require('../evals/assistant/adapters/litellm-typed.cjs');
 let sent;const fetchImpl=async(url,init)=>{sent=JSON.parse(init.body);return completion({tool_calls:[{function:{name:'run_overlay',arguments:'{"scenario_id":"s1","args":{"version":2}}'}}]});};
 const history={...request,messages:[...request.messages,{role:'assistant',operation:{id:'c1',name:'set_mode',target:'inst_a',args:{mode:'exclude'}}},{role:'tool',result:{ok:true}},{role:'assistant',operation:{id:'c2',name:'set_scope',args:{kind:'state',ids:['x']}}},{role:'tool',result:{ok:true}}]};
 const adapter=typed.createAdapter({env,fetchImpl});const output=await adapter.next(history);
 assert.deepEqual(output.operation,{name:'run_overlay',target:'s1',args:{version:2}});
 const tool=n=>sent.tools.find(t=>t.function.name===n).function;
 assert.equal(sent.tools.length,publicTools().length);
 for(const t of sent.tools){assert.ok(!('target' in t.function.parameters.properties),t.function.name+' has no generic target');assert.ok(typed.DESCRIPTIONS[t.function.name],t.function.name+' is described');}
 assert.deepEqual(tool('set_mode').parameters.required,['instance_id','args']);assert.deepEqual(tool('add_layer').parameters.required,['dataset_id','args']);
 assert.deepEqual(tool('run_overlay').parameters.required,['args'],'run_overlay may omit scenario_id');assert.ok(tool('run_overlay').parameters.properties.scenario_id);
 assert.deepEqual(Object.keys(tool('set_scope').parameters.properties),['args'],'no ID field for workspace-wide tools');
 assert.equal(tool('get_job').parameters.properties.job_id.type,'string');
 const calls=sent.messages.flatMap(m=>m.tool_calls||[]).map(c=>JSON.parse(c.function.arguments));
 assert.deepEqual(calls,[{instance_id:'inst_a',args:{mode:'exclude'}},{args:{kind:'state',ids:['x']}}]);
 assert.equal(sent.messages[0].content,typed.RULES);assert.equal(adapter.metadata.name,'litellm-openai-typed-v1');
 assert.ok(!/AI-\d{3}|w_tx|w_wet|w_school|scenario_main|workspace_eval|55025|115|run_10\d|job_eval|school buffer/.test(typed.RULES+JSON.stringify(typed.DESCRIPTIONS)),'no case or fixture specifics');
});
test('experiment C rejects untyped or mixed envelopes through the baseline check and keeps Claude caching',async()=>{
 const typed=require('../evals/assistant/adapters/litellm-typed.cjs');
 const bad=await typed.createAdapter({env,fetchImpl:async()=>completion({tool_calls:[{function:{name:'set_scope',arguments:'{"instance_id":"x","args":{}}'}}]})}).next(request);
 assert.ok(bad.adapter_failure);assert.equal(bad.operation,undefined);
 let sent;await typed.createAdapter({env:{ANTHROPIC_EVAL_MODEL:'anthropic/t',LITELLM_MASTER_KEY:'k',AI_EVAL_MAX_REQUESTS:'100'},provider:'anthropic',fetchImpl:async(url,init)=>{sent=JSON.parse(init.body);return completion({content:'x'});}}).next(request);
 assert.deepEqual(sent.tools.at(-1).cache_control,{type:'ephemeral'});assert.equal(sent.messages[0].content,typed.RULES);
 assert.deepEqual(sent.messages[1].content[0].cache_control,{type:'ephemeral'});
});
test('Gemini uses its own alias and model variable, keeps reasoning and is never cache-marked',async()=>{
 const gEnv={GEMINI_EVAL_MODEL:'gemini/test-flash',LITELLM_MASTER_KEY:'k',AI_EVAL_MAX_REQUESTS:'100',AI_EVAL_REASONING_EFFORT:'low'};
 assert.throws(()=>settings({LITELLM_MASTER_KEY:'k'},'gemini'),/GEMINI_EVAL_MODEL=gemini\//);
 let sent;const adapter=createAdapter({env:{...gEnv,AI_EVAL_PROVIDER:'gemini'},fetchImpl:async(url,init)=>{sent=JSON.parse(init.body);return completion({content:'Done'});}});
 await adapter.next(request);
 assert.equal(sent.model,'wisnusite-eval-gemini');assert.equal(sent.max_completion_tokens,2048);assert.equal(sent.reasoning_effort,'low');
 assert.ok(!JSON.stringify(sent).includes('cache_control'));
 assert.equal(adapter.metadata.provider,'gemini');assert.equal(adapter.metadata.prompt_cache,'provider-automatic (implicit)');
});
test('optional request spacing waits between calls and is recorded; invalid values are rejected',async()=>{
 assert.throws(()=>settings({...env,AI_EVAL_MIN_REQUEST_INTERVAL_MS:'-1'}),/INTERVAL/);
 const times=[];const adapter=createAdapter({env:{...env,AI_EVAL_MIN_REQUEST_INTERVAL_MS:'120'},fetchImpl:async()=>{times.push(Date.now());return completion({content:'x'});}});
 await adapter.next(request);await adapter.next(request);
 assert.ok(times[1]-times[0]>=110,'second request waited');assert.equal(adapter.metadata.min_request_interval_ms,120);
 const abort=new AbortController(),slow=createAdapter({env:{...env,AI_EVAL_MIN_REQUEST_INTERVAL_MS:'60000'},fetchImpl:async()=>completion({content:'x'})});
 setTimeout(()=>abort.abort(),20);await assert.rejects(slow.next({...request,signal:abort.signal}),/cancelled/);
});
