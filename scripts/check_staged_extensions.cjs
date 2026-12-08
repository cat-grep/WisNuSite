const {test,after}=require('node:test'),assert=require('node:assert/strict');
const suite=require('../evals/assistant/v2/cases.json');
const {conversation,createBrowserAdapter,scoreExtension,liveStatus}=require('../evals/assistant/v2/extension-harness.cjs');
let browser;
after(async()=>{await browser?.close();});
for(const c of suite.cases.filter(c=>c.split==='development'&&c.readiness==='extension'))test(c.id+' extension adapter and failure score',async t=>{
 if(c.id!=='SA-007'){const unavailable=await liveStatus();if(unavailable)return t.skip('needs the live stack in fixture mode: '+unavailable);}
 const r=c.id==='SA-007'?await conversation(c):await (browser??=await createBrowserAdapter()).execute(c);
 const score=scoreExtension(r);assert.equal(score.automatic_pass,true,JSON.stringify(score.failed_checks));assert.equal(r.model_calls,0);assert.equal(score.strict_success,null);
 for(const key of Object.keys(r.checks)){const negative=structuredClone(r);negative.checks[key]=false;assert.equal(scoreExtension(negative).automatic_pass,false);}
});
