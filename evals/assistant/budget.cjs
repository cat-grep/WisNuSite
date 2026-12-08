// Local sequential evaluation budget. No credentials or prompts are persisted.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const DEFAULT_FILE=path.resolve(__dirname,'../../data/processed/assistant-evals/budget.json');
const nat=n=>Number.isSafeInteger(n)&&n>=0;
function locked(file,fn){
 fs.mkdirSync(path.dirname(file),{recursive:true});let fd;
 try{fd=fs.openSync(file+'.lock','wx');}catch{throw Error('Budget ledger locked; stop and inspect before retrying');}
 try{return fn();}finally{fs.closeSync(fd);fs.unlinkSync(file+'.lock');}
}
function save(file,s){const temp=file+'.'+crypto.randomUUID()+'.tmp';fs.writeFileSync(temp,JSON.stringify(s,null,2));fs.renameSync(temp,file);}
function read(file){let s;try{s=JSON.parse(fs.readFileSync(file,'utf8'));}catch{throw Error('Budget ledger missing or unreadable');}
 if(s.version!==1||!/^\d{4}-\d{2}-\d{2}$/.test(s.cycle)||!nat(s.baseline)||!nat(s.quota)||!nat(s.reserve)||!nat(s.sessionLimit)||!Array.isArray(s.requests)||!s.batches||typeof s.batches!=='object'||!Array.isArray(s.models)||!s.models.length)throw Error('Invalid budget ledger');
 for(const v of Object.values(s.batches))if(!nat(v))throw Error('Invalid batch cap');
 for(const r of s.requests)if(!nat(r.reserved)||!['pending','unknown','settled'].includes(r.status)||(r.status==='settled'&&!nat(r.actual)))throw Error('Invalid reservation');return s;
}
function initialize(file,config,now=new Date()) {return locked(file,()=>{if(fs.existsSync(file))throw Error('Budget already exists; never reset recorded usage');
 const s={version:1,cycle:now.toISOString().slice(0,10),baselineAt:now.toISOString(),...config,requests:[]};save(file,s);read(file);return s;});}
function charge(r){return r.status==='settled'?r.actual:r.reserved;}
function reserveRequest(file,{batch,model,body,maxOutput},now=new Date()){
 return locked(file,()=>{const s=read(file);
 if(s.cycle!==now.toISOString().slice(0,10))throw Error('Budget UTC cycle expired; reconcile account usage');
 if(s.blocked||s.requests.some(r=>r.status!=='settled'))throw Error('Budget has pending or unknown usage; reconcile before another request');
 if(!s.models.includes(model))throw Error('Model not approved for this quota ledger');
 if(!Object.hasOwn(s.batches,batch))throw Error('No approved batch budget');
 if(!nat(maxOutput)||maxOutput===0)throw Error('Invalid output reservation');
 // Deliberately conservative for text-only requests: UTF-8 JSON bytes + framing margin.
 // Not an exact tokenizer or provider billing guarantee. Stop if actual usage exceeds it.
 const input=Buffer.byteLength(JSON.stringify(body),'utf8')+4096;
 const reserved=input+maxOutput,total=s.requests.reduce((n,r)=>n+charge(r),0);
 const batchUsed=s.requests.filter(r=>r.batch===batch).reduce((n,r)=>n+charge(r),0);
 if(s.baseline+total+reserved>s.quota-s.reserve||total+reserved>s.sessionLimit||batchUsed+reserved>s.batches[batch])throw Error('Token budget insufficient; request blocked before network');
 const r={id:crypto.randomUUID(),batch,model,at:now.toISOString(),inputBound:input,maxOutput,reserved,status:'pending'};
 s.requests.push(r);save(file,s);return r.id;
 });
}
function settle(file,id,usage){return locked(file,()=>{const s=read(file),r=s.requests.find(r=>r.id===id);if(!r||r.status!=='pending')throw Error('Invalid or already settled reservation');
 if(!usage||!nat(usage.prompt_tokens)||!nat(usage.completion_tokens)){r.status='unknown';save(file,s);throw Error('Provider usage unknown; budget locked until reconciliation');}
 r.actual=usage.prompt_tokens+usage.completion_tokens;r.input=usage.prompt_tokens;r.output=usage.completion_tokens;r.status='settled';
 if(r.input>r.inputBound||r.output>r.maxOutput){s.blocked='Actual usage exceeded reservation';save(file,s);throw Error(s.blocked);}
 save(file,s);return r;
 });}
function unknown(file,id){return locked(file,()=>{const s=read(file),r=s.requests.find(r=>r.id===id);if(r?.status==='pending'){r.status='unknown';save(file,s);}});}
module.exports={DEFAULT_FILE,initialize,read,reserveRequest,settle,unknown};
