import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {execFileSync} from 'node:child_process';
import storefront from '../cloudflare/orders-production.mjs';
import gateway from '../cloudflare/owner-orders-reader.mjs';
import {embeddedCatalog,catalogBodyDigest} from '../cloudflare/shared-catalog.mjs';

const sqlite=new DatabaseSync(':memory:');
for(const file of ['0001_orders.sql','0002_shared_catalog.sql','0006_store_design.sql'])
  sqlite.exec(readFileSync('cloudflare/d1-qa-migrations/'+file,'utf8'));
sqlite.exec(execFileSync(process.execPath,['scripts/seed_shared_catalog.mjs','index.html'],{encoding:'utf8'}));
const prepare=(sql,args=[])=>({
  bind:(...values)=>prepare(sql,values),
  all:async()=>({results:sqlite.prepare(sql).all(...args)}),
  first:async()=>sqlite.prepare(sql).get(...args),
  run:async()=>({meta:{changes:sqlite.prepare(sql).run(...args).changes}}),
});
const db={prepare};
const storefrontOrigin='https://woodela.com';
const reader='https://woodela-owner-orders-reader.fluff-peanut.workers.dev';
const assets={fetch(request){
  try {return new Response(readFileSync('.'+new URL(request.url).pathname));}
  catch {return new Response(null,{status:404});}
}};
const storefrontEnv={PRODUCTION_ORDERS:db,ASSETS:assets,WOODELA_SHARED_CATALOG:'enabled',WOODELA_STORE_DESIGN:'enabled',
  PRODUCTION_TURNSTILE_SITE_KEY:'fixture',PRODUCTION_TURNSTILE_SECRET:'fixture'};
const keys=await crypto.subtle.generateKey({name:'RSASSA-PKCS1-v1_5',modulusLength:2048,publicExponent:new Uint8Array([1,0,1]),
  hash:'SHA-256'},true,['sign','verify']);
const b64=bytes=>Buffer.from(bytes).toString('base64');
const env={PRODUCTION_ORDERS:db,WOODELA_DESIGN_ADMIN:'enabled',WOODELA_CATALOG_ADMIN:'enabled',
  OWNER_READER_PUBLIC_KEY:b64(await crypto.subtle.exportKey('spki',keys.publicKey))};
const site=path=>storefront.fetch(new Request(storefrontOrigin+path),storefrontEnv);
const gatewayRequest=async(path,data,settings=env)=>{
  const url=new URL(path,reader),method=data?'POST':'GET',body=data?JSON.stringify(data):null;
  const time=String(Math.floor(Date.now()/1000));
  const canonical=[time,method,url.host,path].join('\n')+(body?'\n'+await catalogBodyDigest(Buffer.from(body)):'');
  const signature=await crypto.subtle.sign('RSASSA-PKCS1-v1_5',keys.privateKey,Buffer.from(canonical));
  return gateway.fetch(new Request(url,{method,body,headers:{'X-Woodela-Time':time,'X-Woodela-Signature':b64(signature)}}),settings);
};
const realFetch=globalThis.fetch;
globalThis.fetch=(url)=>site(new URL(url).pathname);
try {
  const baseline=await (await site('/')).text();
  const catalog=embeddedCatalog(baseline);
  assert.equal(catalog.length,11);
  assert.equal((await gateway.fetch(new Request(reader+'/design'),env)).status,403);
  assert.equal((await gatewayRequest('/design',null,{...env,WOODELA_DESIGN_ADMIN:'disabled'})).status,403);
  assert.equal((await gatewayRequest('/design-save',{revision:0,design:{facebook:'https://evil.example'}})).status,400);
  const asset=await gatewayRequest('/catalog-image',{mime:'image/webp',data:b64(readFileSync('.'+catalog[0].image))});
  assert.equal(asset.status,200);
  const {image}=await asset.json();
  const draft={headline:'عنوان جديد للاختبار',intro:'نبذة جديدة',banner:'إعلان تجريبي <img onerror=x>',
    logo:image,bannerImage:image,accent:'#683a27',background:'#fff8ea',font:'system',sections:['shipping'],
    shippingPolicy:'سياسة التوصيل التجريبية',facebook:'https://www.facebook.com/woodela',
    seoTitle:'عنوان بحث تجريبي',seoDescription:'وصف بحث تجريبي',
    pages:[{slug:'about-qa',title:'عن المتجر',body:'نص معلومات عن المتجر'}]};
  assert.equal((await gatewayRequest('/design-save',{revision:0,design:draft})).status,200);
  assert.equal((await gatewayRequest('/design-save',{revision:0,design:{}})).status,409);
  assert.equal(await (await site('/')).text(),baseline);
  assert.equal((await site('/pages/about-qa')).status,404);
  assert.equal((await gatewayRequest('/design-preview?version=0')).status,409);
  const {html}=await (await gatewayRequest('/design-preview?version=1')).json();
  assert.ok(html.includes(draft.headline)&&html.includes(image)&&html.includes('noindex'));
  assert.ok(!html.includes('<script')&&!html.includes('<img onerror=x>'));
  assert.equal((await gatewayRequest('/design-publish',{revision:1})).status,200);
  const live=await (await site('/')).text();
  assert.ok(live.includes(draft.headline)&&live.includes(draft.intro)&&live.includes(draft.seoTitle)&&live.includes('سياسة التوصيل'));
  assert.ok(!live.includes('class="warm-life"'));
  assert.deepEqual(embeddedCatalog(live),catalog);
  assert.match(await (await site('/pages/about-qa')).text(),/نص معلومات عن المتجر/);
  assert.match(await (await site('/sitemap.xml')).text(),/woodela.com\/pages\/about-qa/);
  assert.equal((await gatewayRequest('/design-rollback',{revision:1,release:0})).status,409);
  assert.equal((await gatewayRequest('/design-rollback',{revision:2,release:0})).status,200);
  assert.equal(await (await site('/')).text(),baseline);
  assert.equal((await site('/pages/about-qa')).status,404);
  const state=await (await gatewayRequest('/design')).json();
  assert.equal(state.release,2);
  assert.deepEqual(state.history.map(row=>row.release),[2,1,0]);
  assert.equal(sqlite.prepare('SELECT count(*) AS count FROM orders').get().count,0);
  console.log('PASS: owner gate, validation, isolated draft and preview, publish, SEO/page render, stale revision rejection and exact rollback with unchanged catalog.');
} finally { globalThis.fetch=realFetch; }
