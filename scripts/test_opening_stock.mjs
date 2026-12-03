import {openingStock,setOpeningStock} from './opening-stock.mjs';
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
const oldOrder='legacy-qa-order';
sqlite.prepare('INSERT INTO orders(rid,cart,delivery,order_day) VALUES(?,?,?,?)')
  .run(oldOrder,'["qa","{}",0,0,0]','[]','261202');
assert.deepEqual(Object.keys(openingStock).sort(),original.products.map(p=>p.id).sort());
assert.equal(Object.values(openingStock).reduce((a,b)=>a+b),132);
assert.equal(await setOpeningStock(db,1),false);
sqlite.exec("UPDATE storefront_catalog SET stock=1 WHERE sku='metal-duo'");
assert.equal(await setOpeningStock(db,0),false);
sqlite.exec("UPDATE storefront_catalog SET stock=NULL WHERE sku='metal-duo'");
assert.equal(await setOpeningStock(db,0),true);
assert.equal(await setOpeningStock(db,1),false);
const seeded=await readSharedCatalog(db,{includeHidden:true});
assert.equal(seeded.revision,1);
assert.deepEqual(seeded.products,original.products.map(p=>({...p,stock:12})));
const checkout=new QaOrders(null,{QA_D1:db,QA_SHARED_CATALOG:true});
checkout.verify=async()=>true;
const sku='melamine-ornate';
const price=seeded.products.find(p=>p.id===sku).price;
const post=(id,qty)=>checkout.fetch(new Request('https://qa.invalid/qa-orders',{
  method:'POST',body:new URLSearchParams({request_id:id, items:JSON.stringify({lines:[{sku,qty}]}),
  expected_total:price*qty+(price*qty<1000?60:0),customer_name:'Synthetic name',mobile:'01000000000',
  governorate:'Cairo',city:'Cairo',address:'Synthetic address example'}),
}));
assert.equal((await post('qa-opening-too-many',13)).status,422);
assert.equal((await post('qa-opening-eleven',11)).status,204);
const ids=['qa-opening-last-one','qa-opening-last-two'];
const responses=await Promise.all(ids.map(id=>post(id,1)));
assert.equal(responses.filter(r=>r.status===204).length,1);
assert.equal((await post(ids[responses.findIndex(r=>r.status===204)],1)).status,204);
const final=await readSharedCatalog(db,{includeHidden:true});
assert.equal(final.products.find(p=>p.id===sku).stock,0);
assert.ok(final.products.filter(p=>p.id!==sku).every(p=>p.stock===12));
assert.equal(sqlite.prepare('SELECT count(*) AS n FROM orders').get().n,3);
console.log('PASS 11 exact SKUs / 132 units; precondition guards, unchanged listing metadata, oversell rejection, concurrent last unit and duplicate retry.');
