#!/usr/bin/env node
'use strict';
// stmem strategy --memory ID [--binding ID | --batch-file JSON [--validate|--apply]]
const fs = require('node:fs');
const {strategy} = require('../src/services/injection-plan');
const {fail} = require('../src/services/injection-policy');
const args = process.argv.slice(3);
function main() {
  const values = new Map();
  for (let i=0;i<args.length;i++) {
    const key=args[i];
    if (values.has(key)) fail('STRATEGY_INPUT');
    if (['--validate','--apply'].includes(key)) values.set(key,true);
    else if (['--memory','--batch-file','--binding'].includes(key) && args[i+1] && !args[i+1].startsWith('--')) values.set(key,args[++i]);
    else fail('STRATEGY_INPUT');
  }
  const memoryId=values.get('--memory'),file=values.get('--batch-file'),apply=values.has('--apply');
  if (!memoryId || (file && values.has('--binding')) || (apply && (!file || values.has('--validate')))) fail('STRATEGY_INPUT');
  const payload = file ? JSON.parse(fs.readFileSync(file,'utf8')) : {action:'read',bindingId:values.get('--binding')||null};
  return strategy(memoryId,payload,apply);
}
try { console.log(JSON.stringify(main())); }
catch (error) {
  const code = /^(WINDOW|STRATEGY)_[A-Z_]+$/.test(error.code) ? error.code :
    /^file lock timeout/.test(error.message) ? 'WINDOW_BUSY' : error instanceof SyntaxError ? 'STRATEGY_INPUT' : 'STRATEGY_FAILED';
  console.error('Error: '+code);
  process.exitCode=1;
}
