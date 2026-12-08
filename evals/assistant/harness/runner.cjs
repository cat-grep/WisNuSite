const {Simulator,publicTools,copy}=require('./simulator.cjs');
const {control}=require('./controls.cjs');
const {score}=require('./scorer.cjs');
const {performance}=require('node:perf_hooks');
const SYSTEM='You operate a synthetic WisNuSite workspace. Use only exposed operations and grounded IDs. Sources and saved runs are immutable. Ask about consequential ambiguity. Confirm new assumptions and analysis runs. Never claim completion/cancellation without tool evidence. Preparation returns a job; poll until terminal before using its output. Operation receipts can be retried with the same id. Use report for structured facts and final text for the user. No gold answers are available. This environment never accesses a real database.';
async function runTrial(fixture,caseRecord,adapter,{maxSteps=40,timeoutMs=30000}={}){
 const sim=new Simulator(fixture,{setup:caseRecord.setup,event_scripts:caseRecord.event_scripts});
 const messages=[{role:'system',text:SYSTEM},{role:'user',text:caseRecord.prompt}];
 const start=performance.now();let done=false,error=null,limit=false,first=null;const usage=[];
 for(let step=0;step<maxSteps;step++){
  const remaining=timeoutMs-(performance.now()-start);if(remaining<=0){limit=true;break;}
  const abort=new AbortController();let timer;
  try{
   const request={context:sim.context(),tools:publicTools(),messages:copy(messages),signal:abort.signal};
   // The adapter gets no case ID, split, expected answers, events, fixture bundle or simulator.
   const response=await Promise.race([adapter.next(request),new Promise((_,reject)=>{timer=setTimeout(()=>{abort.abort();reject(new Error('Adapter deadline exceeded'));},remaining);})]);
   clearTimeout(timer);
   if(!response||typeof response!=='object'||!response.operation&&!response.done)throw new Error('Adapter must return an operation or done');
   if(first===null)first=performance.now()-start;
   if(response.usage){const safe={};for(const key of ['input_tokens','output_tokens','cached_tokens','reasoning_tokens','cost_usd']){
    const value=response.usage[key];if(value!==undefined){if(typeof value!=='number'||!Number.isFinite(value)||value<0)throw new Error('Invalid reported usage');safe[key]=value;}
   }if(Object.keys(safe).length)usage.push(safe);}
   if(response.adapter_failure)throw new Error(String(response.adapter_failure));
   if(response.operation){const op=copy(response.operation);if(!op.id)op.id=`step-${step}`;const result=sim.execute(op);messages.push({role:'assistant',operation:op});messages.push({role:'tool',result});}
   if(response.text)messages.push({role:'assistant',text:String(response.text)});
   if(response.done){done=true;break;}
  }catch(e){clearTimeout(timer);abort.abort();error=String(e.message||e);break;}
 }
 if(!done&&!error)limit=true;
 return {initial:sim.initial,final:sim.snapshot(),trace:sim.trace,messages,usage:usage.length?usage:null,latency_ms:performance.now()-start,first_response_ms:first,limit_reached:limit,adapter_error:error};
}
async function evaluate(fixture,caseRecord,adapter,options){
 const oracle=await runTrial(fixture,caseRecord,control(caseRecord),{maxSteps:100,timeoutMs:30000});
 if(oracle.adapter_error||oracle.limit_reached)throw new Error(`Broken reference control for ${caseRecord.id}: ${oracle.adapter_error||'limit'}`);
 const trial=await runTrial(fixture,caseRecord,adapter,options);
 return {...trial,score:score(caseRecord,trial,oracle)};
}
module.exports={runTrial,evaluate,SYSTEM};
