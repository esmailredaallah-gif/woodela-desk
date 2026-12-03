import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {DatabaseSync} from 'node:sqlite';
import {QaOrders} from '../cloudflare/orders-qa.mjs';
import {readSharedCatalog} from '../cloudflare/shared-catalog.mjs';

const sqlite=new DatabaseSync(':memory:');
for(const file of ['cloudflare/d1-qa-migrations/0001_orders.sql','cloudflare/catalog-migrations/0001_shared_catalog.sql'])
  sqlite.exec(readFileSync(file,'utf8'));
const seed=execFileSync(process.execPath,['scripts/seed_shared_catalog.mjs','index.html'],{encoding:'utf8'});
sqlite.exec(seed);
const prepare=(query,args=[])=>{
  const run=()=>({results:sqlite.prepare(query).all(...args),meta:{changes:sqlite.prepare('SELECT changes() n').get().n}});
  return {all:run,run,bind:(...values)=>prepare(query,values),first:()=>run().results[0]};
};
const db={prepare,withSession(){return db;},batch(list){
  sqlite.exec('BEGIN');
  try{const result=list.map(s=>s.run());sqlite.exec('COMMIT');return result;}
  catch(error){sqlite.exec('ROLLBACK');throw error;}
}};
const original=await readSharedCatalog(db,{includeHidden:true});

assert.equal(original.products.length,11);
assert.ok(original.products.every(product=>product.stock===null && !product.hidden));
const checkout=new QaOrders(null,{QA_D1:db,QA_SHARED_CATALOG:true});
checkout.verify=async()=>true;
const sku='melamine-ornate';
const price=original.products.find(p=>p.id===sku).price;
const post=(id,qty)=>checkout.fetch(new Request('https://qa.invalid/qa-orders',{
  method:'POST',body:new URLSearchParams({request_id:id, items:JSON.stringify({lines:[{sku,qty}]}),
  expected_total:price*qty+(price*qty<1000?60:0),customer_name:'Synthetic name',mobile:'01000000000',
  governorate:'Cairo',city:'Cairo',address:'Synthetic address example'}),
}));

const first='qa-continuous-stock-01';
const second='qa-continuous-stock-02';
assert.equal((await post(first,13)).status,204);
assert.equal((await post(first,13)).status,204);
assert.equal((await post(second,20)).status,204);
assert.equal((await post(first,14)).status,409);
assert.equal((await post('qa-per-line-guard-01',26)).status,422);
const records=sqlite.prepare('SELECT rid,cart FROM orders ORDER BY seq').all();
assert.deepEqual(records.map(row=>[row.rid,JSON.parse(JSON.parse(row.cart)[1])[sku]]),[[first,13],[second,20]]);
assert.deepEqual((await readSharedCatalog(db,{includeHidden:true})).products,original.products);
console.log('PASS: continuous stock across 11 active SKUs, saved distinct quantities, idempotent retry, mismatched retry blocked, per-line guard retained.');
