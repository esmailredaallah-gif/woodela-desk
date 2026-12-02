import assert from 'node:assert/strict';
import {createDecipheriv,createECDH,hkdfSync,randomBytes,verify,createPublicKey} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import reader from '../cloudflare/owner-orders-reader.mjs';
import {dispatchOwnerPush,vapidPublic} from '../cloudflare/catalog-push.mjs';
import {catalogBodyDigest} from '../cloudflare/shared-catalog.mjs';

const sqlite=new DatabaseSync(':memory:');
for(const file of ['0001_orders.sql','0004_owner_push.sql','0005_push_diagnostics.sql']) sqlite.exec(readFileSync('cloudflare/d1-qa-migrations/'+file,'utf8'));
const prepare=(sql,args=[])=>({
  bind:(...values)=>prepare(sql,values),
  first:async()=>sqlite.prepare(sql).get(...args),
  all:async()=>({results:sqlite.prepare(sql).all(...args)}),
  run:async()=>({meta:{changes:sqlite.prepare(sql).run(...args).changes}}),
});
const db={prepare};
const rsa=await crypto.subtle.generateKey({name:'RSASSA-PKCS1-v1_5',modulusLength:2048,
  publicExponent:new Uint8Array([1,0,1]),hash:'SHA-256'},true,['sign','verify']);
const keyPair=await crypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},true,['sign','verify']);
const vapid=await crypto.subtle.exportKey('jwk',keyPair.privateKey);
const env={PRODUCTION_ORDERS:db,WOODELA_PUSH_ENABLED:'enabled',WOODELA_PUSH_VAPID:JSON.stringify(vapid),
  OWNER_READER_PUBLIC_KEY:Buffer.from(await crypto.subtle.exportKey('spki',rsa.publicKey)).toString('base64')};
const client=createECDH('prime256v1');
client.generateKeys();
const auth=randomBytes(16);
const device={endpoint:'https://fcm.googleapis.com/wp/qa-fixture',
  keys:{p256dh:client.getPublicKey().toString('base64url'),auth:auth.toString('base64url')}};
const origin='https://owner-push.qa.example';
const send=async(path,data,config=env)=>{
  const url=new URL(path,origin),method=data?'POST':'GET',body=data?JSON.stringify(data):null;
  const time=String(Math.floor(Date.now()/1000));
  const canonical=[time,method,url.host,path].join('\n')+(body?'\n'+await catalogBodyDigest(Buffer.from(body)):'');
  const signature=await crypto.subtle.sign('RSASSA-PKCS1-v1_5',rsa.privateKey,Buffer.from(canonical));
  return reader.fetch(new Request(url,{method,body,headers:{'X-Woodela-Time':time,
    'X-Woodela-Signature':Buffer.from(signature).toString('base64')}}),config);
};
assert.equal((await reader.fetch(new Request(origin+'/push-config'),env)).status,403);
assert.equal((await send('/push-config',null,{...env,WOODELA_PUSH_ENABLED:''})).status,403);
const config=await send('/push-config');
assert.equal((await config.json()).publicKey,vapidPublic(vapid));
assert.equal((await send('/push-subscription',{...device,endpoint:'https://example.com/wp/qa'})).status,400);
assert.equal((await send('/push-subscription',device)).status,200);
assert.equal((await send('/push-test',device)).status,202);
assert.equal((await send('/push-test',device)).status,409);
sqlite.exec('UPDATE owner_push_devices SET test_requested=unixepoch()-13');
const insert=sqlite.prepare('INSERT INTO orders(rid,cart,delivery,order_day) VALUES(?,?,?,?)');
insert.run('test','','','261201');
insert.run('real-fixture','','','261202');
const payloads=[];
const fakePush=async request=>{
  assert.equal(request.url,device.endpoint);
  assert.equal(request.redirect,"manual");
  assert.equal(request.headers.get('Content-Encoding'),'aes128gcm');
  const [,token,applicationKey]=/^vapid t=([^,]+), k=(.+)$/.exec(request.headers.get('Authorization'));
  assert.equal(applicationKey,vapidPublic(vapid));
  const [header,claims,signature]=token.split('.');
  assert.equal(JSON.parse(Buffer.from(claims,'base64url')).aud,'https://fcm.googleapis.com');
  assert.equal(verify('sha256',Buffer.from(header+'.'+claims),
    {key:createPublicKey({key:vapid,format:'jwk'}),dsaEncoding:'ieee-p1363'},Buffer.from(signature,'base64url')),true);
  const wire=Buffer.from(await request.arrayBuffer());
  const salt=wire.subarray(0,16),serverKey=wire.subarray(21,86);
  assert.equal(wire.readUInt32BE(16),4096);
  assert.equal(wire[20],65);
  const shared=client.computeSecret(serverKey);
  const ikm=hkdfSync('sha256',shared,auth,Buffer.concat([Buffer.from('WebPush: info\0'),client.getPublicKey(),serverKey]),32);
  const key=hkdfSync('sha256',ikm,salt,'Content-Encoding: aes128gcm\0',16);
  const nonce=hkdfSync('sha256',ikm,salt,'Content-Encoding: nonce\0',12);
  const decipher=createDecipheriv('aes-128-gcm',Buffer.from(key),Buffer.from(nonce));
  decipher.setAuthTag(wire.subarray(-16));
  const plain=Buffer.concat([decipher.update(wire.subarray(86,-16)),decipher.final()]);
  assert.equal(plain.at(-1),2);
  payloads.push(JSON.parse(plain.subarray(0,-1)));
  return new Response(null,{status:201});
};
const ignored=new Set(['WD-261201-1001']);
await Promise.all([dispatchOwnerPush(db,vapid,ignored,fakePush),dispatchOwnerPush(db,vapid,ignored,fakePush)]);
await dispatchOwnerPush(db,vapid,ignored,fakePush);
assert.deepEqual(await (await send('/push-status',device)).json(),{stage:'accepted',http:201});
assert.deepEqual(payloads.map(p=>p.kind).sort(),['owner-order','owner-push-test']);
assert.equal(payloads.find(p=>p.kind==='owner-order').order,'WD-261202-1002');
assert.equal(sqlite.prepare('SELECT count(*) AS n FROM orders').get().n,2);
console.log('PASS: owner push signing, Chrome gate, device enrollment, safe test, independent Web Push decryption, concurrent deduplication and test order exclusion.');
