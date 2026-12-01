const TEST_ORDERS = new Set(['WD-261201-1001','WD-261201-1002','WD-261201-1003','WD-261201-1004']);
const headers={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','X-Robots-Tag':'noindex'};
const reply=(data,status=200)=>Response.json(data,{status,headers});
const bytes=value=>Uint8Array.from(atob(value),char=>char.charCodeAt(0));
const encode=value=>new TextEncoder().encode(value);

async function authorized(request,url,env) {
  const time=request.headers.get('X-Woodela-Time') ?? '';
  const signature=request.headers.get('X-Woodela-Signature') ?? '';
  if (!env.OWNER_READER_PUBLIC_KEY || !/^\d{10}$/.test(time) || Math.abs(Date.now()/1000-Number(time))>45 ||
      !/^[A-Za-z0-9+/]{342}==$/.test(signature)) return false;
  try {
    const key=await crypto.subtle.importKey('spki',bytes(env.OWNER_READER_PUBLIC_KEY),
      {name:'RSASSA-PKCS1-v1_5',hash:'SHA-256'},false,['verify']);
    return crypto.subtle.verify('RSASSA-PKCS1-v1_5',key,bytes(signature),
      encode(time+'\nGET\n'+url.host+'\n'+url.pathname+url.search));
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
  async fetch(request,env) {
    const url=new URL(request.url);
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
