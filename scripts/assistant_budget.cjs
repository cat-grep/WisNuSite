const B=require('../evals/assistant/budget.cjs');
const [command,used]=process.argv.slice(2);
if(command==='status')console.log(JSON.stringify(B.read(B.DEFAULT_FILE),null,2));
else if(command==='init'&&/^\d+$/.test(used||'')){
 B.initialize(B.DEFAULT_FILE,{baseline:Number(used),quota:2500000,reserve:250000,sessionLimit:100000,models:['openai/gpt-5.4-mini-2026-03-17'],batches:{B0:0}});
 console.log('Initialized current UTC cycle with B0 only. No model calls permitted.');
}else{console.error('Usage: node scripts/assistant_budget.cjs status | init <account-used-tokens>');process.exitCode=1;}
