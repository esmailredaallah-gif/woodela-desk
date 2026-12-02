import {dispatchWithRetry,retryDelay} from './push-retry.mjs';
const utf8=new TextEncoder();
const bytes=value=>Uint8Array.from(atob(value.replaceAll('-','+').replaceAll('_','/')),c=>c.charCodeAt(0));
const base64=value=>btoa(String.fromCharCode(...value)).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
function join(...parts) {
  const output=new Uint8Array(parts.reduce((sum,part)=>sum+part.length,0));
  let offset=0;
  for(const part of parts){output.set(part,offset);offset+=part.length;}
  return output;
}
async function hkdf(salt,secret,context,length) {
  const key=await crypto.subtle.importKey('raw',secret,'HKDF',false,['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({name:'HKDF',hash:'SHA-256',salt,info:context},key,length*8));
}
export function chromeSubscription(input) {
  const {endpoint,keys}=input??{};
  const valid=typeof endpoint==='string' && endpoint.length<=1800 &&
    /^https:\/\/fcm\.googleapis\.com\/(?:fcm\/send|wp)\/[a-zA-Z0-9_:-]+$/.test(endpoint);
  if(!valid || !/^[A-Za-z0-9_-]{87}$/.test(keys?.p256dh??'') || !/^[A-Za-z0-9_-]{22}$/.test(keys?.auth??''))
    throw new TypeError('Invalid Chrome push subscription');
  const publicKey=bytes(keys.p256dh);
  if(publicKey[0]!==4 || bytes(keys.auth).length!==16) throw new TypeError('Invalid push key');
  return {endpoint,keys:{p256dh:keys.p256dh,auth:keys.auth}};
}
export async function pushRequest(subscription,payload,vapid) {
  let stage='subscription';
  try {
    const {endpoint,keys}=chromeSubscription(subscription);
    const client=bytes(keys.p256dh);
    stage='client';
    const receiver=await crypto.subtle.importKey('raw',client,{name:'ECDH',namedCurve:'P-256'},false,[]);
    stage='sender';
    const sender=await crypto.subtle.generateKey({name:'ECDH',namedCurve:'P-256'},true,['deriveBits']);
    const publicKey=new Uint8Array(await crypto.subtle.exportKey('raw',sender.publicKey));
    stage='ecdh';
    const shared=new Uint8Array(await crypto.subtle.deriveBits({name:'ECDH',public:receiver},sender.privateKey,256));
    stage='hkdf';
    const inputKey=await hkdf(bytes(keys.auth),shared,join(utf8.encode('WebPush: info\0'),client,publicKey),32);
    const salt=crypto.getRandomValues(new Uint8Array(16));
    const contentKey=await hkdf(salt,inputKey,utf8.encode('Content-Encoding: aes128gcm\0'),16);
    const nonce=await hkdf(salt,inputKey,utf8.encode('Content-Encoding: nonce\0'),12);
    stage='aes';
    const encryptionKey=await crypto.subtle.importKey('raw',contentKey,'AES-GCM',false,['encrypt']);
    const ciphertext=new Uint8Array(await crypto.subtle.encrypt({name:'AES-GCM',iv:nonce},encryptionKey,
      join(utf8.encode(JSON.stringify(payload)),new Uint8Array([2]))));
    const tokenHeader=base64(utf8.encode(JSON.stringify({typ:'JWT',alg:'ES256'})));
    const tokenBody=base64(utf8.encode(JSON.stringify({aud:new URL(endpoint).origin,
      exp:Math.floor(Date.now()/1000)+3600,sub:'mailto:ops@woodela.com'})));
    const input=tokenHeader+'.'+tokenBody;
    stage='vapid-key';
    const signingKey=await crypto.subtle.importKey('jwk',vapid,{name:'ECDSA',namedCurve:'P-256'},false,['sign']);
    stage='vapid-sign';
    const signature=base64(new Uint8Array(await crypto.subtle.sign({name:'ECDSA',hash:'SHA-256'},signingKey,utf8.encode(input))));
    const authorization='vapid t='+input+'.'+signature+', k='+vapidPublic(vapid);
    stage='request';
    const topic=payload.retryVersion===1?base64(new Uint8Array(await crypto.subtle.digest('SHA-256',utf8.encode(payload.order))).subarray(0,18)):null;
    return new Request(endpoint,{method:'POST',redirect:'manual',headers:{
      Authorization:authorization,'Content-Encoding':'aes128gcm','Content-Type':'application/octet-stream',
      TTL:'600',Urgency:'high',...(topic?{Topic:topic}:{}),
    },body:join(salt,new Uint8Array([0,0,16,0,65]),publicKey,ciphertext)});
  } catch(error) {
    const kind=['DataError','OperationError','NotSupportedError','TypeError','InvalidAccessError'].includes(error?.name)?error.name:'Error';
    throw new Error('encoding-'+stage+'-'+kind);
  }
}
export function vapidPublic(vapid) {
  return base64(join(new Uint8Array([4]),bytes(vapid.x),bytes(vapid.y)));
}
export async function savePushSubscription(db,input) {
  const subscription=chromeSubscription(input);
  await crypto.subtle.importKey('raw',bytes(subscription.keys.p256dh),{name:'ECDH',namedCurve:'P-256'},false,[]);
  await db.prepare(`INSERT INTO owner_push_devices(endpoint,subscription,subscribed_after)
    SELECT ?,?,coalesce((SELECT max(seq) FROM orders),0)
    WHERE EXISTS(SELECT 1 FROM owner_push_devices WHERE endpoint=?) OR (SELECT count(*) FROM owner_push_devices)<8
    ON CONFLICT(endpoint) DO UPDATE SET subscription=excluded.subscription`)
    .bind(subscription.endpoint,JSON.stringify(subscription),subscription.endpoint).run();
  return !!await db.prepare('SELECT 1 FROM owner_push_devices WHERE endpoint=?').bind(subscription.endpoint).first();
}
export async function queuePushTest(db,input) {
  const {endpoint}=chromeSubscription(input);
  const queued=await db.prepare(`UPDATE owner_push_devices SET test_requested=unixepoch(),test_pending=1,test_result=NULL,test_http=NULL
    WHERE endpoint=? AND test_requested<unixepoch()-120`).bind(endpoint).run();
  return queued.meta.changes===1;
}
export async function pushTestStatus(db,input) {
  const {endpoint}=chromeSubscription(input);
  const row=await db.prepare('SELECT test_pending,test_requested,test_result,test_http FROM owner_push_devices WHERE endpoint=?').bind(endpoint).first();
  if(!row) return {stage:'missing'};
  return {stage:row.test_pending?'queued':row.test_result??(row.test_requested?'unrecorded':'ready'),http:row.test_http};
}
export async function dispatchOwnerPush(db,vapid,testOrders,send=fetch,{retry=false,retryAfterSeq=0}={}) {
  const {results:devices}=await db.prepare('SELECT endpoint,subscription,subscribed_after,test_pending,test_requested FROM owner_push_devices').all();
  const transmit=async(device,payload)=>{
    let request;
    try { request=await pushRequest(JSON.parse(device.subscription),payload,vapid); }
    catch(error) {return {stage:/^encoding-[a-z-]+-[A-Za-z]+$/.test(error?.message)?error.message:'encoding'};}
    try {
      const response=await send(request,{signal:AbortSignal.timeout(15000)});
      return {stage:response.ok?'accepted':'rejected',http:response.status,retryAfter:retryDelay(response.headers.get('Retry-After'))};
    } catch {return {stage:'transport'};}
  };
  for(const device of devices) {
    if(device.test_pending&&device.test_requested<=Date.now()/1000-12) {
      const claim=await db.prepare('UPDATE owner_push_devices SET test_pending=0 WHERE endpoint=? AND test_requested=? AND test_pending=1')
        .bind(device.endpoint,device.test_requested).run();
      if(claim.meta.changes) {
        const result=await transmit(device,{kind:'owner-push-test',id:device.test_requested});
        await db.prepare('UPDATE owner_push_devices SET test_result=?,test_http=? WHERE endpoint=? AND test_requested=?')
          .bind(result.stage,result.http??null,device.endpoint,device.test_requested).run();
      }
    }
    if(retry) {
      const expired=await dispatchWithRetry(db,{...device,subscribed_after:Math.max(device.subscribed_after,retryAfterSeq)},row=>'WD-'+row.order_day+'-'+(1000+row.seq),testOrders,payload=>transmit(device,payload));
      if(expired) await db.prepare('DELETE FROM owner_push_devices WHERE endpoint=?').bind(device.endpoint).run();
      continue;
    }
    const {results:orders}=await db.prepare(`SELECT o.seq,o.order_day FROM orders o WHERE o.seq>?
      AND NOT EXISTS(SELECT 1 FROM owner_push_delivery d WHERE d.endpoint=? AND d.seq=o.seq)
      ORDER BY o.seq LIMIT 6`).bind(device.subscribed_after,device.endpoint).all();
    for(const row of orders) {
      const order='WD-'+row.order_day+'-'+(1000+row.seq);
      const claim=await db.prepare('INSERT OR IGNORE INTO owner_push_delivery(endpoint,seq) VALUES(?,?)')
        .bind(device.endpoint,row.seq).run();
      if(claim.meta.changes&&!testOrders.has(order)) {
        const result=await transmit(device,{kind:'owner-order',order});
        if(result.http===404||result.http===410)
          await db.prepare('DELETE FROM owner_push_devices WHERE endpoint=? AND test_result IS NULL').bind(device.endpoint).run();
      }
    }
  }
}
