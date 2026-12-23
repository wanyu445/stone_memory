const fs = require('node:fs');
const runtime = require('../src/services/developer-adapter-runtime');
async function run(args) {
  const [id, action, ...flags] = args;
  let memoryId, file, apply=false;
  while(flags.length) {
    const flag=flags.shift();
    if(flag==='--memory')memoryId=flags.shift();
    else if(flag==='--batch-file')file=flags.shift();
    else if(flag==='--apply')apply=true;
    else throw new Error('Unknown adapter argument');
  }
  if(file && (!fs.statSync(file).isFile() || fs.statSync(file).size>32*1024*1024))throw new Error('Invalid adapter batch');
  const payload=file?JSON.parse(fs.readFileSync(file,'utf8')):{};
  const result=await runtime.command(id,action,memoryId,payload,apply);
  console.log(JSON.stringify(result??{}));
  return result;
}
module.exports={run};
