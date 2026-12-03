import {changeStoreDesign,readStoreDesign,previewDocument,storefront} from './store-design.mjs';
import {dispatchOwnerPush,savePushSubscription,queuePushTest,pushTestStatus,vapidPublic} from './catalog-push.mjs';
import {readSharedCatalog,updateSharedProduct,storeCatalogImage,readBoundedCatalogBody,catalogBodyDigest} from './shared-catalog.mjs';
const TEST_ORDERS = new Set(['WD-261201-1001','WD-261201-1002','WD-261201-1003','WD-261201-1004','WD-261202-1005']);
const headers={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','X-Robots-Tag':'noindex'};
const reply=(data,status=200)=>Response.json(data,{status,headers});
const bytes=value=>Uint8Array.from(atob(value),char=>char.charCodeAt(0));
const encode=value=>new TextEncoder().encode(value);

export async function authorized(request,url,env,body) {
  const time=request.headers.get('X-Woodela-Time') ?? '';
  const signature=request.headers.get('X-Woodela-Signature') ?? '';
  if (!env.OWNER_READER_PUBLIC_KEY || !/^\d{10}$/.test(time) || Math.abs(Date.now()/1000-Number(time))>45 ||
      !/^[A-Za-z0-9+/]{342}==$/.test(signature)) return false;
  try {
    const key=await crypto.subtle.importKey('spki',bytes(env.OWNER_READER_PUBLIC_KEY),
      {name:'RSASSA-PKCS1-v1_5',hash:'SHA-256'},false,['verify']);
    return crypto.subtle.verify('RSASSA-PKCS1-v1_5',key,bytes(signature),
      encode(time+'\n'+request.method+'\n'+url.host+'\n'+url.pathname+url.search+(body?'\n'+await catalogBodyDigest(body):'')));
  } catch { return false; }
}
function orderFor(row) {
  const [,items,subtotal,shipping,total]=JSON.parse(row.cart);
  const [name,mobile,governorate,city,address,notes]=JSON.parse(row.delivery);
  const number='WD-'+row.order_day+'-'+(1000+row.seq);
  return {seq:row.seq,number,createdAt:row.created_at,items:JSON.parse(items),subtotal,shipping,total,
    name,mobile,governorate,city,address,notes,isTest:TEST_ORDERS.has(number)};
}
export default {
  async scheduled(_controller,env) {
    if(env.WOODELA_PUSH_PAUSED==='enabled'||env.WOODELA_PUSH_ENABLED!=='enabled'||!env.WOODELA_PUSH_VAPID) return;
    const retry=env.WOODELA_PUSH_RETRY==='enabled';
    const cutoff=env.WOODELA_PUSH_RETRY_AFTER_SEQ;
    if(retry&&(!/^\d{1,15}$/.test(cutoff??'')||!Number.isSafeInteger(Number(cutoff)))) return;
    await dispatchOwnerPush(env.PRODUCTION_ORDERS,JSON.parse(env.WOODELA_PUSH_VAPID),TEST_ORDERS,fetch,
      {retry,retryAfterSeq:retry?Number(cutoff):0});
  },
  async fetch(request,env) {
    const url=new URL(request.url);
    const designPath=/^\/design(?:-(save|publish|rollback|preview))?$/.exec(url.pathname);
    if(designPath) {
      const operation=designPath[1];
      if(env.WOODELA_DESIGN_ADMIN!=='enabled'||request.method!==(operation&&operation!=='preview'?'POST':'GET')||(operation!=='preview'&&url.search))
        return reply({},403);
      try {
        const body=request.method==='POST'?await readBoundedCatalogBody(request,16000):null;
        if(!await authorized(request,url,env,body)) return reply({},403);
        const db=env.PRODUCTION_ORDERS;
        if(!operation) return reply(await readStoreDesign(db,true));
        if(operation==='preview'){
          const {draft,revision}=await readStoreDesign(db,true);
          if(String(revision)!==url.searchParams.get('version')) return reply({},409);
          const origin=env.DESIGN_PREVIEW_ORIGIN==='https://woodela-qa.fluff-peanut.workers.dev'?env.DESIGN_PREVIEW_ORIGIN:storefront;
          const html=env.DESIGN_PREVIEW_SOURCE?await env.DESIGN_PREVIEW_SOURCE():
            await fetch(origin+'/__design-base',{redirect:'manual',signal:AbortSignal.timeout(5000)});
          if(!html.ok) return reply({},503);
          return reply({html:previewDocument(await html.text(),draft,origin)});
        }
        const input=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(body));
        return await changeStoreDesign(db,operation,input)?reply({ok:true}):reply({},409);
      } catch(error) {return reply({},error instanceof TypeError||error instanceof SyntaxError?400:503);}
    }
    const pushPath=new Map([['/push-config','GET'],['/push-subscription','POST'],['/push-test','POST'],['/push-status','POST']]);
    if(pushPath.has(url.pathname)) {
      if(env.WOODELA_PUSH_ENABLED!=='enabled'||!env.WOODELA_PUSH_VAPID||request.method!==pushPath.get(url.pathname)||url.search)
        return reply({},403);
      try {
        const body=request.method==='POST'?await readBoundedCatalogBody(request,3500):null;
        if(!await authorized(request,url,env,body)) return reply({},403);
        if(!body) return reply({publicKey:vapidPublic(JSON.parse(env.WOODELA_PUSH_VAPID))});
        const input=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(body));
        const db=env.PRODUCTION_ORDERS;
        if(url.pathname==='/push-status') return reply(await pushTestStatus(db,input));
        if(url.pathname==='/push-test') return await queuePushTest(db,input)?reply({ok:true},202):reply({},409);
        return await savePushSubscription(db,input)?reply({ok:true}):reply({},409);
      } catch(error) { return reply({},error instanceof TypeError||error instanceof SyntaxError||error.name==='DataError'?400:503); }
    }
    const catalogPath=new Map([['/catalog','GET'],['/catalog-product','POST'],['/catalog-image','POST']]);
    if(catalogPath.has(url.pathname)) {
      if(env.WOODELA_CATALOG_ADMIN!=='enabled'||request.method!==catalogPath.get(url.pathname)||url.search) return reply({},403);
      try {
        const body=request.method==='POST'?await readBoundedCatalogBody(request):null;
        if(!await authorized(request,url,env,body)) return reply({},403);
        const db=env.PRODUCTION_ORDERS;
        if(!body) return reply(await readSharedCatalog(db,{includeHidden:true}));
        const edit=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(body));
        if(!edit||typeof edit!=='object'||Array.isArray(edit)) return reply({},400);
        if(url.pathname==='/catalog-image') return reply({image:await storeCatalogImage(db,edit.mime,edit.data)});
        return await updateSharedProduct(db,edit)?reply({ok:true}):reply({},409);
      } catch(error) { return reply({},error instanceof TypeError||error instanceof SyntaxError?400:503); }
    }
    if(request.method!=='GET'||!['/list','/latest'].includes(url.pathname)||!await authorized(request,url,env)) return reply({},403);
    try {
      if(url.pathname==='/latest'){
        const row=await env.PRODUCTION_ORDERS.prepare('SELECT coalesce(max(seq),0) AS newest FROM orders').first();
        return reply({newest:row.newest});
      }
      const before=url.searchParams.get('before');
      const q=url.searchParams.get('q') || '';
      if (before!==null&&!/^\d{1,15}$/.test(before)||q.length>100) return reply({},400);
      const {results}=await env.PRODUCTION_ORDERS.prepare(`SELECT seq,order_day,created_at,cart,delivery FROM orders
        WHERE seq<? AND (?='' OR instr(lower('WD-'||order_day||'-'||(1000+seq)||' '||delivery),lower(?))>0)
        ORDER BY seq DESC LIMIT 31`).bind(before===null?Number.MAX_SAFE_INTEGER:Number(before),q,q).all();
      return reply({orders:results.slice(0,30).map(orderFor),next:results.length>30?results[29].seq:null});
    } catch { return reply({},503); }
  },
};
