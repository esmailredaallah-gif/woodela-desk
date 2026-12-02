import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {DatabaseSync} from 'node:sqlite';
import storefront,{QaOrders} from '../cloudflare/orders-qa.mjs';
import {embeddedCatalog,readSharedCatalog,renderSharedCatalog,updateSharedProduct} from '../cloudflare/shared-catalog.mjs';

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
const raw=readFileSync('index.html','utf8'),baseline=embeddedCatalog(raw),loaded=await readSharedCatalog(db);
assert.deepEqual(loaded.products,baseline.map(p=>({...p,stock:null})));
const sku=baseline[0].id, image=baseline[0].image;
assert.equal(await updateSharedProduct(db,{sku,revision:0,price:511,image,stock:1}),true);
assert.equal(await updateSharedProduct(db,{sku,revision:0,price:600,image,stock:5}),false);
assert.equal(embeddedCatalog(renderSharedCatalog(raw,(await readSharedCatalog(db)).products))[0].price,511);
const home=await storefront.fetch(new Request('https://test.woodela.example/'),{
  QA_D1:db,QA_SHARED_CATALOG:true,QA_ORIGIN:'https://test.woodela.example',
  QA_TURNSTILE_SECRET:'fixture',QA_TURNSTILE_SITE_KEY:'fixture',
  ASSETS:{fetch:()=>new Response(raw)}
});
assert.equal(home.status,200);
assert.equal(home.headers.get('cache-control'),'no-store');
assert.equal(embeddedCatalog(await home.text())[0].price,511);
const order=new QaOrders(null,{QA_D1:db,QA_SHARED_CATALOG:true});
order.verify=async()=>true;
const body=(id,total)=>new URLSearchParams({request_id:id,items:JSON.stringify({lines:[{sku,qty:1}]}),
 expected_total:String(total),customer_name:'Synthetic name',mobile:'01000000000',governorate:'Cairo',city:'Cairo',address:'Synthetic address example'});
const post=(id,total)=>order.fetch(new Request('http://local.test/qa-orders',{method:'POST',body:body(id,total)}));
assert.equal((await post('shared-order-00001',baseline[0].price+60)).status,422);
const two=await Promise.all([post('shared-order-00001',571),post('shared-order-00002',571)]);
const statuses=two.map(r=>r.status).sort();
assert.equal(statuses[0],204);
assert.ok([409,422].includes(statuses[1]));
const saved=sqlite.prepare('SELECT cart,delivery,order_day FROM orders').get();
assert.throws(()=>sqlite.prepare('INSERT INTO orders(rid,cart,delivery,order_day,catalog_revision_at_checkout) VALUES(?,?,?,?,?)')
  .run('stale-insert',saved.cart,saved.delivery,saved.order_day,1),/CATALOG_REVISION_CONFLICT/);
assert.throws(()=>sqlite.prepare('INSERT INTO orders(rid,cart,delivery,order_day,catalog_revision_at_checkout) VALUES(?,?,?,?,?)')
  .run('out-of-stock',saved.cart,saved.delivery,saved.order_day,2),/CATALOG_STOCK_CONFLICT/);
assert.equal((await readSharedCatalog(db)).products[0].stock,0);
const winner=sqlite.prepare('SELECT rid FROM orders').get().rid;
assert.equal((await post(winner,571)).status,204);
assert.equal(sqlite.prepare('SELECT count(*) n FROM orders').get().n,1);
assert.equal((await readSharedCatalog(db)).products[0].stock,0);
sqlite.exec(seed);
assert.equal((await readSharedCatalog(db)).products[0].price,511);
console.log('PASS: exact 11 item seed, unknown stock, shared rendering/quoting, stale edit rejection, concurrent last-unit reservation and duplicate retries.');
