// The six-stage controller runs in Python (backend/app/assistant/controller.py); this keeps the evaluated call signature.
const {session}=require('./bridge.cjs');
async function runStaged({request,interpret,execute,reviewPlan,signal,maxCalls,maxPolls}){
 return session({op:'run',request,has_review:!!reviewPlan,...(maxCalls!==undefined?{max_calls:maxCalls}:{}),...(maxPolls!==undefined?{max_polls:maxPolls}:{})},{
  interpret:({request,context})=>interpret({request,context,signal}),
  execute:op=>execute(op),
  review_plan:review=>reviewPlan(review,signal)
 },signal);
}
module.exports={runStaged};
