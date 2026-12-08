// Intent contracts live in Python (backend/app/assistant/contracts.py); these synchronous wrappers keep the evaluated API.
const {callSync}=require('./bridge.cjs');
class ContractError extends Error{constructor(code,message,details){super(message);this.code=code;if(details)this.details=details;}}
function call(message){const r=callSync(message);if(r.contract_error){const e=r.contract_error;throw new ContractError(e.code,e.message,e.details??undefined);}return r.done;}
const validateIntent=intent=>call({op:'validate_intent',intent});
const ground=(intent,context,catalog,boundaries)=>call({op:'ground',intent,context,catalog,boundaries});
module.exports={ContractError,validateIntent,ground};
