const maxAttempts=4;
const delays=[60,300,900];
const retryable=new Set([408,429,500,502,503,504]);

export async function attemptDeviceHash(endpoint){
  const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(endpoint)));
  return Array.from(digest,b=>b.toString(16).padStart(2,'0')).join('');
}

export async function recordPushAttempt(db,deviceHash,seq,kind,attempt,send){
  const claim=await db.prepare(`INSERT INTO owner_push_attempts(device_hash,seq,kind,attempt)
    VALUES(?,?,?,?) ON CONFLICT DO NOTHING RETURNING attempt`).bind(deviceHash,seq,kind,attempt).first();
  if(!claim) return null;
  let result;
  try { result=await send(); } catch { result={stage:'transport'}; }
  const safeStage=/^(accepted|rejected|transport|encoding(?:-[a-z-]+-[A-Za-z]+)?)$/.test(result?.stage??'')
    ?result.stage:'unknown';
  const http=Number.isInteger(result?.http)&&result.http>=100&&result.http<=599?result.http:null;
  await db.prepare(`UPDATE owner_push_attempts SET outcome=?,http=?,finished_at=unixepoch()
    WHERE device_hash=? AND seq=? AND kind=? AND attempt=?`).bind(safeStage,http,deviceHash,seq,kind,attempt).run();
  return {...result,stage:safeStage,http};
}

export async function dispatchWithRetry(db,device,orderNumber,testOrders,transmit,now=Math.floor(Date.now()/1000)){
  await db.prepare(`UPDATE owner_push_delivery SET state='failed'
    WHERE endpoint=? AND state='sending' AND attempts>=? AND due_at<=?`)
    .bind(device.endpoint,maxAttempts,now).run();
  const {results}=await db.prepare(`SELECT o.seq,o.order_day FROM orders o
    LEFT JOIN owner_push_delivery d ON d.endpoint=? AND d.seq=o.seq
    WHERE o.seq>? AND (d.seq IS NULL OR (d.state IN ('retry','sending') AND d.due_at<=? AND d.attempts<?))
    ORDER BY o.seq LIMIT 6`).bind(device.endpoint,device.subscribed_after,now,maxAttempts).all();
  if(!results.length)return;
  const deviceHash=await attemptDeviceHash(device.endpoint);
  for(const row of results){
    const order=orderNumber(row);
    if(testOrders.has(order)){
      await db.prepare(`INSERT INTO owner_push_delivery(endpoint,seq,state) VALUES(?,?,'skipped')
        ON CONFLICT DO NOTHING`).bind(device.endpoint,row.seq).run();
      continue;
    }
    const lease=await db.prepare(`INSERT INTO owner_push_delivery(endpoint,seq,state,attempts,due_at)
        VALUES(?,?,'sending',1,?)
      ON CONFLICT(endpoint,seq) DO UPDATE SET state='sending',attempts=attempts+1,due_at=excluded.due_at
      WHERE state IN ('retry','sending') AND due_at<=? AND attempts<?
      RETURNING attempts`).bind(device.endpoint,row.seq,now+120,now,maxAttempts).first();
    if(!lease) continue;
    const result=await recordPushAttempt(db,deviceHash,row.seq,'order',lease.attempts,
      ()=>transmit({kind:'owner-order',order,retryVersion:1}));
    if(!result) continue;
    const retry=lease.attempts<maxAttempts&&(result.stage==='transport'||retryable.has(result.http));
    const status=result.stage==='accepted'?'accepted':retry?'retry':'failed';
    const after=Number(result.retryAfter);
    const retryAt=retry?now+Math.max(delays[lease.attempts-1],Number.isFinite(after)?after:0):0;
    await db.prepare(`UPDATE owner_push_delivery SET state=?,due_at=?,last_http=?
      WHERE endpoint=? AND seq=? AND state='sending' AND attempts=?`)
      .bind(status,retryAt,result.http??null,device.endpoint,row.seq,lease.attempts).run();
    if(result.http===404||result.http===410) return true;
  }
}

export function retryDelay(header,now=Date.now()){
  if(!header) return 0;
  const seconds=/^\d+$/.test(header)?Number(header):Math.ceil((Date.parse(header)-now)/1000);
  return Number.isFinite(seconds)?Math.min(86400,Math.max(0,seconds)):0;
}
