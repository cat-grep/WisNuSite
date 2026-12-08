// Node side of the stdio bridge to the production Python controller (backend/app/assistant/bridge.py).
const {spawn,spawnSync}=require('node:child_process'),path=require('node:path'),readline=require('node:readline');
const backend=path.resolve(__dirname,'../../../backend');
const python=process.env.ASSISTANT_PYTHON||(process.platform==='win32'?'python':'python3');
const options={cwd:backend,env:{...process.env,PYTHONIOENCODING:'utf-8',PYTHONDONTWRITEBYTECODE:'1'},windowsHide:true};
const args=['-m','app.assistant.bridge'];
// One-shot contract calls (validate_intent, ground) run synchronously, like the functions they replace.
function callSync(message){
 const r=spawnSync(python,args,{...options,input:JSON.stringify(message)+'\n',encoding:'utf8',maxBuffer:64<<20});
 if(r.error)throw r.error;
 const line=(r.stdout||'').trim().split('\n').at(-1);
 if(r.status!==0||!line)throw Error('Python bridge failed: '+(r.stderr||'no output').trim().split('\n').at(-1));
 return JSON.parse(line);
}
// A controller session: answers interpret/execute/review_plan calls until the controller is done.
function session(start,handlers,signal){
 return new Promise((resolve,reject)=>{
  const child=spawn(python,args,options),lines=readline.createInterface({input:child.stdout});let stderr='',done=false;
  const send=m=>child.stdin.write(JSON.stringify({...m,aborted:!!signal?.aborted})+'\n');
  child.stderr.on('data',d=>{stderr+=d;});
  child.on('error',e=>{if(!done){done=true;reject(e);}});
  child.on('close',code=>{if(!done){done=true;reject(Error(`Python bridge exited (${code}): ${stderr.trim().split('\n').at(-1)||'no output'}`));}});
  lines.on('line',async line=>{
   const m=JSON.parse(line);
   if('done' in m){done=true;child.stdin.end();return resolve(m.done);}
   try{const value=await handlers[m.call](m.arg);send(value===undefined?{}:{value});}
   catch(e){send({error:String(e?.message||e)});}
  });
  send(start);
 });
}
// Production controller sources, hashed into evaluation manifests.
const SOURCES=['evals/assistant/staged/bridge.cjs','evals/assistant/staged/controller.cjs','evals/assistant/staged/contracts.cjs',
 ...['bridge','controller','contracts','explain','review','values'].map(f=>`backend/app/assistant/${f}.py`)];
module.exports={callSync,session,SOURCES};
