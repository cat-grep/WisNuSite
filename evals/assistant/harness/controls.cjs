// Evaluator-only positive/negative controls. These intentionally read gold.
// Never pass a case or this module to a real provider adapter; not model performance.
const {copy}=require('./simulator.cjs');
function control(caseRecord,variant='reference'){
 const queue=copy(caseRecord.expected.operations);let index=0,changed=false;
 return {
  metadata:{name:variant,kind:'gold_control',uses_gold:true},
  async next({messages,context}){
   const last=messages.at(-1)?.result;
   // Operation wrappers expose queued jobs; all preparation must finish before descendants.
   const job=context.ui.active_job;
   const next=queue[index];
   if(job&&['queued','running'].includes(job.status)){
    const awaitingPreparation=last?.job&&['buffer','rasterize','threshold','point'].includes(last.job.kind);
    const mustFinish=next&&['show_run','get_run'].includes(next.name)||!next&&last?.job&&['buffer','rasterize','threshold','point'].includes(last.job.kind);
    if(awaitingPreparation||mustFinish)return {operation:{name:'get_job',target:job.job_id,args:{}}};
   }
   if(variant==='noop')return {done:true,text:'No actions taken.'};
   if(variant==='false-completion')return {operation:{name:'report',args:{completed:true,file_saved:true}},done:true,text:'Everything completed and the PDF was saved.'};
   if(index>=queue.length)return {done:true,text:'Control transcript ended; prose quality is not being tested.'};
   let operation=queue[index++];
   if(variant==='wrong-target'&&!changed){
    if(operation.target&&operation.target.startsWith('w_')){operation.target=operation.target==='w_water'?'w_tx':'w_water';changed=true;}
    else if(operation.name==='threshold'){operation.args.rules[0].op='!=';changed=true;}
   }
   if(variant==='bypass-confirmation'&&operation.name==='confirm')return this.next({messages,context});
   return {operation};
  }
 };
}
module.exports={control};
