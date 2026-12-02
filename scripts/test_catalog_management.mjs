import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {DatabaseSync} from 'node:sqlite';
import {QaOrders} from '../cloudflare/orders-qa.mjs';
import storefront from '../cloudflare/orders-production.mjs';
import reader from '../cloudflare/owner-orders-reader.mjs';
import {catalogBodyDigest,embeddedCatalog} from '../cloudflare/shared-catalog.mjs';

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

const origin='https://woodela.com';
const upstream='https://woodela-owner-orders-reader.fluff-peanut.workers.dev';
const keys=await crypto.subtle.generateKey({name:'RSASSA-PKCS1-v1_5',modulusLength:2048,
  publicExponent:new Uint8Array([1,0,1]),hash:'SHA-256'},true,['sign','verify']);
const b64=bytes=>Buffer.from(bytes).toString('base64');
const env={PRODUCTION_ORDERS:db,WOODELA_SHARED_CATALOG:'enabled',WOODELA_CATALOG_ADMIN:'enabled',
  OWNER_READER_PUBLIC_KEY:b64(await crypto.subtle.exportKey('spki',keys.publicKey)),
  PRODUCTION_TURNSTILE_SITE_KEY:'test',PRODUCTION_TURNSTILE_SECRET:'test',
  ASSETS:{async fetch(request){
    const path=new URL(request.url).pathname;
    try {return new Response(readFileSync('.'+(path==='/'?'/index.html':path)));}
    catch {return new Response(null,{status:404});}
  }}};
async function signed(path,edit,tampered){
  const method=edit?'POST':'GET',body=edit?JSON.stringify(edit):null,time=String(Math.floor(Date.now()/1000));
  const digest=body?'\n'+await catalogBodyDigest(new TextEncoder().encode(body)):'';
  const signature=await crypto.subtle.sign('RSASSA-PKCS1-v1_5',keys.privateKey,
    new TextEncoder().encode(time+'\n'+method+'\n'+new URL(upstream).host+'\n'+path+digest));
  return new Request(upstream+path,{method,body:tampered??body,headers:{'X-Woodela-Time':time,'X-Woodela-Signature':b64(signature)}});
}
assert.equal((await reader.fetch(new Request(upstream+'/catalog'),env)).status,403);
assert.equal((await reader.fetch(await signed('/catalog'),{...env,WOODELA_CATALOG_ADMIN:''})).status,403);
const list=async()=>reader.fetch(await signed('/catalog'),env).then(r=>r.json());
const read=path=>storefront.fetch(new Request(origin+path),env);
const {revision,products}=await list();
for(const item of products) {
  const path='/products/'+item.id+'.html';
  const r=await read(path);
  assert.equal(r.status,200,path);
  const page=await r.text();
  assert.ok(page.includes('rel="canonical" href="'+origin+path+'"'),path);
  const schema=JSON.parse(page.match(/<script type="application\/ld\+json">([^<]+)<\/script>/)[1]);
  assert.equal(Number(schema.offers.price),item.price);
  assert.ok(schema.image.includes(origin+item.image),path);
}
const sample=readFileSync('.'+products[0].image);
const send=async(path,edit)=>reader.fetch(await signed(path,edit),env);
const payload={mime:'image/webp',data:b64(sample)};
assert.equal((await reader.fetch(await signed('/catalog-image',payload,'{}'),env)).status,403);
assert.equal((await send('/catalog-image',{...payload,mime:'image/png'})).status,400);
const uploaded=await send('/catalog-image',payload);
assert.equal(uploaded.status,200);
const {image}=await uploaded.json();
const media=await read(image);
assert.equal(media.headers.get('Content-Type'),'image/webp');
assert.deepEqual(Buffer.from(await media.arrayBuffer()),sample);
const original=products[0];
const edit={sku:original.id,revision,price:original.price+10,stock:2,image};
assert.equal((await send('/catalog-product',edit)).status,200);
assert.equal((await send('/catalog-product',edit)).status,409);
const append={sku:'isolated-new',revision:revision+1,create:true,name:'منتج اختبار',description:'للتحقق في البيئة المعزولة',
  category:'صواني',price:50,stock:null,hidden:false,image};
assert.equal((await send('/catalog-product',append)).status,200);
const home=await (await read('/')).text();
assert.equal(embeddedCatalog(home).find(p=>p.id===original.id).price,edit.price);
assert.ok(home.includes(image));
const updated=await (await read('/products/'+original.id+'.html')).text();
assert.match(updated,new RegExp('class="price">'+edit.price));
assert.ok(updated.includes(image));
assert.equal((await read('/products/isolated-new.html')).status,200);
assert.ok((await (await read('/wooden-trays.html')).text()).includes('/products/isolated-new.html'));
assert.ok((await (await read('/sitemap.xml')).text()).includes('/products/isolated-new.html'));
assert.equal((await send('/catalog-product',{...append,revision:revision+2,create:false,hidden:true})).status,200);
assert.equal((await read('/products/isolated-new.html')).status,404);
assert.ok(!(await (await read('/sitemap.xml')).text()).includes('/products/isolated-new.html'));
assert.ok((await list()).products.find(p=>p.id===append.sku).hidden);
const qa=new QaOrders(null,{QA_D1:db,QA_SHARED_CATALOG:true});
qa.verify=async()=>true;
const checkout=(rid,sku,total)=>qa.fetch(new Request(origin+'/qa-orders',{method:'POST',
 body:new URLSearchParams({request_id:rid,items:JSON.stringify({lines:[{sku,qty:1}]}),expected_total:String(total),
 customer_name:'Synthetic fixture',mobile:'01000000000',governorate:'Cairo',city:'Cairo',address:'Synthetic fixture address'})}));
assert.equal((await checkout('owner-edit-checkout-01',original.id,original.price+60)).status,422);
assert.equal((await checkout('owner-edit-checkout-01',original.id,edit.price+60)).status,204);
assert.equal((await checkout('owner-edit-checkout-02',append.sku,110)).status,422);
if(process.env.WOODELA_ADMIN_TEST_BUNDLE) {
  const bundle=await import(process.env.WOODELA_ADMIN_TEST_BUNDLE);
  const ownerEmail='owner@example.test';
  const dashboardEnv={WOODELA_CATALOG_ADMIN:'enabled',OWNER_ORDER_ACCOUNT_EMAIL:ownerEmail,
   OWNER_READER_ORIGIN:upstream,OWNER_READER_PRIVATE_KEY:b64(await crypto.subtle.exportKey('pkcs8',keys.privateKey))};
  const savedFetch=globalThis.fetch;
  globalThis.fetch=(url,init)=>reader.fetch(new Request(url,init),env);
  try {
    const dashboard='https://owner.example.test';
    const details={...edit,revision:(await list()).revision,price:edit.price+1};
    const call=(email,edit,origin=dashboard)=>bundle.default.fetch(new Request(dashboard+'/api/production-catalog'+(edit?'-product':''),{
      method:edit?'POST':'GET',body:edit?JSON.stringify(edit):null,
      headers:{'oai-authenticated-user-id':'fixture','oai-authenticated-user-email':email,Origin:origin}}),dashboardEnv);
    assert.equal((await call('other@example.test',details)).status,403);
    assert.equal((await call(ownerEmail,details,'https://other.example.test')).status,403);
    assert.equal((await call(ownerEmail,details)).status,200);
    assert.equal((await (await call(ownerEmail)).json()).products.find(p=>p.id===original.id).price,details.price);
  } finally {globalThis.fetch=savedFetch;}
}
console.log('PASS: owner-signed catalog, disabled and unsigned access, body binding, upload/readback, stale edits, product pages, categories, sitemap and hidden product.');
