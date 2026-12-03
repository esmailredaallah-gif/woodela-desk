#!/usr/bin/env node
// Read-only preflight for a *separately exported* WOODELA CONTROL QA source tree.
// Never deploys, accesses Cloudflare, reads secret values or mutates a database.
import fs from 'node:fs';
import path from 'node:path';

const root = process.argv[2];
if (!root || !fs.existsSync(root) || !fs.statSync(root).isDirectory()) {
  console.error('Usage: node scripts/control-qa-cron-preflight.mjs /path/to/exported-control-qa');
  process.exit(2);
}
const files = [];
const skip = new Set(['.git','node_modules','.wrangler','dist','.next','.cache']);
function walk(dir) {
  for (const e of fs.readdirSync(dir,{withFileTypes:true})) {
    if (skip.has(e.name)) continue;
    const p=path.join(dir,e.name);
    if(e.isDirectory()) walk(p);
    else if(e.isFile() && /\.(?:mjs|js|ts|json|toml)$/.test(e.name) && fs.statSync(p).size<500000) files.push(p);
  }
}
walk(root);
const source=files.filter(f=>/\.(?:mjs|js|ts)$/.test(f)).map(f=>[f,fs.readFileSync(f,'utf8')]);
const configs=files.filter(f=>/\.(?:toml|json)$/.test(f)).map(f=>[f,fs.readFileSync(f,'utf8')]);
const checks=[
 ['scheduled handler exists',source.some(([,s])=>/\bscheduled\s*\(/.test(s))],
 ['CONTROL_QA_DB binding referenced', [...source,...configs].some(([,s])=>s.includes('CONTROL_QA_DB'))],
 ['push retry implementation referenced',source.some(([f,s])=>/push.retry|retry.push|retry.*push|push.*retry/i.test(f+' '+s))],
 ['cron schedule declared',configs.some(([,s])=>/\* \* \* \* \*/.test(s))],
 ['no production D1 database name in config',!configs.some(([,s])=>/woodela-orders-production|woodela-production/i.test(s))],
];
for(const [name,ok] of checks) console.log((ok?'PASS':'BLOCK')+' '+name);
console.log('Read-only inspection only; does not prove Cloudflare deployment, database identity, Access configuration or live Cron execution.');
process.exit(checks.every(([,ok])=>ok)?0:1);
