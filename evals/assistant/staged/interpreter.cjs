const {createAdapter}=require('../adapters/litellm.cjs');
const {validateIntent}=require('./contracts.cjs');
// Prompt, tool and intent schema are shared with the backend interpreter; see the file's $comment.
const contract=require('../../../backend/app/assistant/intent_contract.json');
const variant=(properties)=>({type:'object',properties,required:Object.keys(properties),additionalProperties:false});
const schema=contract.intent_schema;
function createInterpreter(options={}){
 const usage=[];
 const adapter=createAdapter({...options,transformBody:body=>{
  body.tools=[{type:'function',function:{name:contract.tool.name,description:contract.tool.description,strict:contract.tool.strict,parameters:variant({args:{anyOf:[schema,contract.clarification_schema]}})}}];
  body.tool_choice={type:'function',function:{name:contract.tool.name}};
  return body;
 }});
 const interpret=async({request,context={},history=[],signal})=>{
  if(!Array.isArray(history)||history.length>8||history.length%2||history.some((m,i)=>!m||Object.keys(m).some(k=>!['role','text'].includes(k))||m.role!==(i%2?'assistant':'user')||typeof m.text!=='string'||!m.text.trim()||m.text.length>4000))throw Error('Invalid clarification history');
  const result=await adapter.next({context,signal,tools:[{name:contract.tool.name,arguments:null,description:'Extract intent',target:'none'}],messages:[
   {role:'system',text:contract.system_prompt},
   ...history,
   {role:'user',text:request}
  ]});
  if(result.usage)usage.push(result.usage);
  if(result.adapter_failure||result.operation?.name!==contract.tool.name)throw new Error('No valid structured intent returned');
  const a=result.operation.args;
  if(a&&Object.keys(a).length===1&&typeof a.clarification==='string'&&a.clarification.trim())return a;
  return validateIntent(a);
 };
 return {interpret,usage,metadata:adapter.metadata};
}
module.exports={createInterpreter,schema,contract};
