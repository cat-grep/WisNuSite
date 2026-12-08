// Rewrites backend/tests/fixtures/interpreter_bodies.json from the Node interpreter after intent_contract.json changes,
// so the Python interpreter is again checked against the request the evaluated interpreter sends. No model is called.
const fs=require('node:fs'),path=require('node:path');
const {createInterpreter}=require('../evals/assistant/staged/interpreter.cjs');
const file=path.join(__dirname,'../backend/tests/fixtures/interpreter_bodies.json'),golden=JSON.parse(fs.readFileSync(file,'utf8'));
(async()=>{
 const bodies=[],env={OPENAI_EVAL_MODEL:'openai/test-model',LITELLM_MASTER_KEY:'test-only',AI_EVAL_REASONING_EFFORT:golden.settings.reasoning,AI_EVAL_MAX_OUTPUT_TOKENS:String(golden.settings.max_output)};
 const interpreter=createInterpreter({env,fetchImpl:async(url,init)=>{bodies.push(JSON.parse(init.body));
  return {ok:true,json:async()=>({choices:[{message:{tool_calls:[{function:{name:'submit_intent',arguments:JSON.stringify({args:{clarification:'x'}})}}]}}]})};}});
 for(const {input}of golden.cases)await interpreter.interpret(input);
 golden.cases=golden.cases.map((c,i)=>({...c,body:bodies[i]}));
 fs.writeFileSync(file,JSON.stringify(golden,null,1)+'\n');
 console.log(`Rewrote ${golden.cases.length} golden request bodies in ${path.relative(process.cwd(),file)}.`);
})().catch(e=>{console.error(e);process.exit(1)});
