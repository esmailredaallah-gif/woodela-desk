const security = {
  'Cache-Control': 'no-store',
  'X-Robots-Tag': 'noindex, nofollow',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' blob:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
};
const statuses = ['new','confirmed','shipped','delivered','cancelled'];
const defaults = {
  shipping: 60, freeFrom: 1000, ink: '#2e211a', accent: '#c99a66',
  email: 'info@woodela.com', phone: '', logo: '', banner: '', offer: '', bannerEnabled: false,
};
const orderQuery = `SELECT o.seq, o.rid, o.cart, o.delivery, o.created_at,
 'WD-' || o.order_day || '-' || (1000 + o.seq) AS number,
 '20' || substr(o.order_day,1,2) || '-' || substr(o.order_day,3,2) || '-' || substr(o.order_day,5,2) AS day,
 coalesce(s.status,'new') AS status, coalesce(s.tracking,'') AS tracking, coalesce(s.is_test,0) AS isTest
 FROM orders o LEFT JOIN admin_order_state s ON o.seq=s.seq`;
const json = (data, status = 200) => Response.json(data, { status, headers: security });
const error = (message, status = 400) => Object.assign(new Error(message), { status });
const digest = async value => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',
  new TextEncoder().encode(value))), byte => byte.toString(16).padStart(2,'0')).join('');
const token = () => Array.from(crypto.getRandomValues(new Uint8Array(32)), x => x.toString(16).padStart(2,'0')).join('');
const cookie = (value, age) => `__Host-woodela=${value}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${age}`;
const strings = (value, limit, required = false) => {
  if (typeof value !== 'string' || value.trim().length > limit || (required && !value.trim())) throw error('راجع الحقول النصية.');
  return value.trim();
};
const integer = (value, min, max) => {
  if (!Number.isSafeInteger(value) || value < min || value > max) throw error('راجع القيم الرقمية.');
  return value;
};
const identifier = value => {
  if (typeof value !== 'string' || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(value)) throw error('رمز المنتج غير صالح.');
  return value;
};
const photo = value => {
  if (typeof value !== 'string' || !/^(?:\/assets\/[a-z0-9/_-]+\.(?:webp|png|jpe?g)|\/media\/[a-f0-9]{64})?$/i.test(value)) throw error('الصورة غير صالحة.');
  return value;
};
function audit(db, action, target) {
  return db.prepare("INSERT INTO admin_audit(actor,action,target) VALUES('مدير المتجر',?,?)").bind(action,target);
}
async function body(request, limit = 8192) {
  if (!request.body || request.headers.get('content-type')?.split(';')[0] !== 'application/json') throw error('صيغة الطلب غير صالحة.');
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let value = '';
  while (true) {
    const chunk = await reader.read();
    if (chunk.done) break;
    size += chunk.value.length;
    if (size > limit) { await reader.cancel(); throw error('الملف أكبر من الحد المسموح.',413); }
    value += decoder.decode(chunk.value,{stream:true});
  }
  try {
    const result = JSON.parse(value + decoder.decode());
    if (!result || typeof result !== 'object' || Array.isArray(result)) throw new Error();
    return result;
  } catch { throw error('صيغة الطلب غير صالحة.'); }
}
async function catalog(env, origin) {
  const home = await env.ASSETS.fetch(new Request(origin + '/index.html'));
  const source = JSON.parse((await home.text()).match(/const PRODUCTS=(\[[^\n]*?\]);/)[1]);
  const {results} = await env.DB.prepare('SELECT * FROM admin_products ORDER BY id').all();
  const items = new Map(source.map(p => [p.id,{...p,stock:null,hidden:false,discount:0}]));
  for (const row of results) {
    if (row.deleted) items.delete(row.id);
    else items.set(row.id,{...items.get(row.id),...JSON.parse(row.payload),id:row.id,hidden:!!row.hidden,stock:row.stock});
  }
  return [...items.values()];
}
function unpack(row) {
  const [,raw,subtotal,shipping,total] = JSON.parse(row.cart);
  const [name,mobile,governorate,city,address,notes] = JSON.parse(row.delivery);
  const {cart,delivery,...rest} = row;
  return {...rest,items:JSON.parse(raw),subtotal,shipping,total,name,mobile,governorate,city,address,notes};
}
function download(data, filename, type) {
  return new Response(data,{headers:{...security,'Content-Type':type,'Content-Disposition':`attachment; filename="${filename}"`}});
}
function csv(orders) {
  const keys = ['number','created_at','status','tracking','isTest','name','mobile','governorate','city','address','notes','items','subtotal','shipping','total'];
  const labels = ['رقم الطلب','التاريخ','الحالة','تتبع الشحنة','طلب تجريبي','العميل','الموبايل','المحافظة','المدينة','العنوان','ملاحظات','المنتجات','الإجمالي قبل الشحن','الشحن','الإجمالي'];
  const cell = value => {
    const text = typeof value === 'object' ? JSON.stringify(value) : String(value ?? '');
    const safe = typeof value === 'string' && /^[\s\uFEFF]*[=+@-]/u.test(text) ? "'" + text : text;
    return '"' + safe.replaceAll('"','""') + '"';
  };
  return '\uFEFF' + [labels,...orders.map(row => keys.map(key => row[key]))].map(row => row.map(cell).join(',')).join('\r\n');
}
async function reports(db, search) {
  const daily = search.get('period') !== 'month';
  const cairo = new Intl.DateTimeFormat('sv-SE',{timeZone:'Africa/Cairo'}).format(new Date());
  const date = search.get('date') || cairo;
  if (!/^20\d\d-\d\d-\d\d$/.test(date) || Number.isNaN(Date.parse(date))) throw error('التاريخ غير صالح.');
  const day = date.slice(2).replaceAll('-','');
  const prefix = daily ? day : day.slice(0,4);
  const filters = "order_day LIKE ? AND coalesce(s.is_test,0)=0 AND coalesce(s.status,'new')<>'cancelled'";
  const join = 'FROM orders o LEFT JOIN admin_order_state s ON o.seq=s.seq';
  const total = "CAST(json_extract(cart,'$[4]') AS INTEGER)";
  const statements = [
    db.prepare(`SELECT count(*) AS count, coalesce(sum(${total}),0) AS total,
      coalesce(round(avg(${total}),2),0) AS average ${join} WHERE ${filters}`).bind(prefix+'%'),
    db.prepare(`SELECT order_day AS day, count(*) AS count, sum(${total}) AS total
      ${join} WHERE ${filters} GROUP BY order_day ORDER BY order_day`).bind(prefix+'%'),
    db.prepare(`SELECT items.key AS id, sum(items.value) AS qty ${join},
      json_each(json_extract(cart,'$[1]')) items WHERE ${filters}
      GROUP BY items.key ORDER BY qty DESC, id LIMIT 10`).bind(prefix+'%'),
  ];
  const [summary, days, top] = await db.batch(statements);
  return {date,summary:summary.results[0],days:days.results,top:top.results};
}
async function api(request, env, url) {
  const db = env.DB;
  const route = url.pathname.slice(5);
  const method = request.method;
  if (method !== 'GET' && request.headers.get('Origin') !== url.origin) throw error('الطلب غير مصرح به.',403);
  const now = Math.floor(Date.now()/1000);
  if (route === 'login' && method === 'POST') {
    const {key} = await body(request);
    if (typeof key !== 'string' || !/^[a-f0-9]{64}$/.test(key) || !/^[a-f0-9]{64}$/.test(env.ADMIN_KEY_HASH ?? '')) throw error('مفتاح الدخول غير صالح.',401);
    const hashed = await digest(key);
    let mismatch = 0;
    for (let index=0; index<64; index++) mismatch |= hashed.charCodeAt(index) ^ env.ADMIN_KEY_HASH.charCodeAt(index);
    if (mismatch) throw error('مفتاح الدخول غير صالح.',401);
    const value = token();
    await db.batch([db.prepare('DELETE FROM admin_sessions WHERE expires<=?').bind(now),
      db.prepare('INSERT INTO admin_sessions VALUES(?,?)').bind(await digest(value),now+28800),
      audit(db,'تسجيل الدخول','لوحة الإدارة')]);
    const response = json({ok:true});
    response.headers.set('Set-Cookie',cookie(value,28800));
    return response;
  }
  const session = request.headers.get('Cookie')?.match(/(?:^|;\s*)__Host-woodela=([a-f0-9]{64})(?:;|$)/)?.[1];
  const hash = session && await digest(session);
  if (!hash || !await db.prepare('SELECT 1 FROM admin_sessions WHERE hash=? AND expires>?').bind(hash,now).first()) throw error('سجّل الدخول للمتابعة.',401);
  if (route === 'logout' && method === 'POST') {
    await db.prepare('DELETE FROM admin_sessions WHERE hash=?').bind(hash).run();
    const response = json({ok:true});
    response.headers.set('Set-Cookie',cookie('',0));
    return response;
  }
  if (method === 'GET' && route === 'catalog') {
    const products = await catalog(env,url.origin);
    const {results} = await db.prepare('SELECT name FROM admin_categories ORDER BY name').all();
    return json({products,categories:[...new Set([...products.map(p=>p.category),...results.map(r=>r.name)])].sort()});
  }
  if (method === 'POST' && route === 'category') {
    const input = await body(request);
    const name = strings(input.name,60,true);
    if (input.remove) {
      if ((await catalog(env,url.origin)).some(p=>p.category===name)) throw error('انقل منتجات التصنيف أولًا.',409);
      await db.batch([db.prepare('DELETE FROM admin_categories WHERE name=?').bind(name),audit(db,'حذف تصنيف',name)]);
    } else await db.batch([db.prepare('INSERT OR IGNORE INTO admin_categories VALUES(?)').bind(name),audit(db,'حفظ تصنيف',name)]);
    return json({ok:true});
  }
  if (method === 'POST' && route === 'product') {
    const input = await body(request);
    const id = identifier(input.id);
    const existing = (await catalog(env,url.origin)).find(p=>p.id===id);
    if (input.remove && !existing) throw error('المنتج غير موجود.',404);
    if (input.create && existing) throw error('رمز المنتج مستخدم بالفعل.',409);
    const payload = input.remove ? {} : {
      name:strings(input.name,120,true),category:strings(input.category,60,true),
      description:strings(input.description,1200), price:integer(input.price,0,1000000),
      discount:integer(input.discount,0,90),image:photo(input.image),
    };
    const stock = input.remove || input.stock === null ? null : integer(input.stock,0,1000000);
    const write = db.prepare(`INSERT INTO admin_products VALUES(?,?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET payload=excluded.payload,stock=excluded.stock,hidden=excluded.hidden,deleted=excluded.deleted`)
      .bind(id,JSON.stringify(payload),stock,Number(!!input.hidden),Number(!!input.remove));
    const actions = [write,audit(db,input.remove?'حذف منتج':existing?'تعديل منتج':'إضافة منتج',id)];
    if (!input.remove) actions.unshift(db.prepare('INSERT OR IGNORE INTO admin_categories VALUES(?)').bind(payload.category));
    await db.batch(actions);
    return json({ok:true});
  }
  if (method === 'POST' && route === 'media') {
    const {data,mime} = await body(request,550000);
    if (!['image/jpeg','image/png','image/webp'].includes(mime) || typeof data !== 'string' || data.length>520000) throw error('اختر صورة JPEG أو PNG أو WebP أقل من 380 كيلوبايت.');
    let bytes;
    try { bytes = atob(data); } catch { throw error('الصورة غير صالحة.'); }
    const valid = mime==='image/jpeg' ? bytes.startsWith('\xff\xd8\xff') : mime==='image/png' ?
      bytes.startsWith('\x89PNG\r\n\x1a\n') : bytes.startsWith('RIFF') && bytes.slice(8,12)==='WEBP';
    if (!valid) throw error('محتوى الصورة لا يطابق نوع الملف.');
    const id = await digest(data);
    await db.batch([db.prepare('INSERT OR IGNORE INTO admin_media VALUES(?,?,?)').bind(id,mime,data),audit(db,'رفع صورة',id)]);
    return json({url:'/media/'+id});
  }
  if (method === 'GET' && route === 'settings') {
    const saved = await db.prepare('SELECT payload FROM admin_preferences WHERE id=1').first();
    return json({...defaults,...JSON.parse(saved?.payload ?? '{}')});
  }
  if (method === 'POST' && route === 'settings') {
    const input = await body(request);
    const color = value => {
      if (!/^#[a-f0-9]{6}$/i.test(value)) throw error('صيغة اللون غير صالحة.');
      return value;
    };
    const settings = {shipping:integer(input.shipping,0,100000),freeFrom:integer(input.freeFrom,0,1000000),
      ink:color(input.ink),accent:color(input.accent),email:strings(input.email,150),
      phone:strings(input.phone,35),logo:photo(input.logo),banner:strings(input.banner,240),
      offer:strings(input.offer,240),bannerEnabled:!!input.bannerEnabled};
    await db.batch([db.prepare('INSERT INTO admin_preferences VALUES(1,?) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload').bind(JSON.stringify(settings)),audit(db,'تعديل الإعدادات','المتجر')]);
    return json(settings);
  }
  if (method === 'GET' && (route === 'orders' || route === 'orders.csv')) {
    const q = strings(url.searchParams.get('q') ?? '',100);
    const status = url.searchParams.get('status') || '';
    const type = url.searchParams.get('type') || '';
    const before = integer(Number(url.searchParams.get('before') || Number.MAX_SAFE_INTEGER),1,Number.MAX_SAFE_INTEGER);
    if (status && !statuses.includes(status) || type && !['0','1'].includes(type)) throw error('خيارات التصفية غير صالحة.');
    const size = route.endsWith('.csv') ? 1000 : 50;
    const {results} = await db.prepare(`WITH records AS (${orderQuery}) SELECT * FROM records
      WHERE seq < ? AND (?='' OR status=?) AND (?='' OR CAST(isTest AS TEXT)=?)
      AND (?='' OR instr(lower(number || ' ' || delivery),lower(?))>0) ORDER BY seq DESC LIMIT ?`)
      .bind(before,status,status,type,type,q,q,size+1).all();
    const orders = results.slice(0,size).map(unpack);
    const next = results.length>size ? orders.at(-1).seq : null;
    if (route.endsWith('.csv')) {
      if (next) throw error('ضيّق نطاق البحث لتصدير ألف طلب أو أقل.',422);
      await audit(db,'تصدير الطلبات','CSV').run();
      return download(csv(orders),'woodela-orders.csv','text/csv; charset=utf-8');
    }
    return json({orders,next});
  }
  if (method === 'POST' && route === 'order') {
    const data = await body(request);
    integer(data.seq,1,Number.MAX_SAFE_INTEGER);
    if (!statuses.includes(data.status)) throw error('الحالة غير صالحة.');
    const tracking = strings(data.tracking,180);
    const order = await db.prepare('SELECT 1 FROM orders WHERE seq=?').bind(data.seq).first();
    if (!order) throw error('الطلب غير موجود.',404);
    await db.batch([db.prepare(`INSERT INTO admin_order_state VALUES(?,?,?,?)
      ON CONFLICT(seq) DO UPDATE SET status=excluded.status,tracking=excluded.tracking,is_test=excluded.is_test`)
      .bind(data.seq,data.status,tracking,Number(!!data.isTest)),audit(db,'تعديل الطلب',String(data.seq))]);
    return json({ok:true});
  }
  if (method === 'GET' && route === 'report') return json(await reports(db,url.searchParams));
  if (method === 'GET' && route === 'audit') {
    const {results} = await db.prepare('SELECT * FROM admin_audit ORDER BY id DESC LIMIT 100').all();
    return json(results);
  }
  if (method === 'POST' && route === 'backup') {
    const tables = ['orders','admin_order_state','admin_products','admin_categories','admin_preferences','admin_media','admin_audit'];
    const snapshots = await db.batch([...tables.map(table=>db.prepare('SELECT * FROM '+table)),audit(db,'تنزيل نسخة احتياطية','D1')]);
    const data = Object.fromEntries(tables.map((table,i)=>[table,snapshots[i].results]));
    data.catalog = await catalog(env,url.origin);
    return download(JSON.stringify({version:1,at:new Date().toISOString(),data}), 'woodela-preview-backup.json','application/json');
  }
  throw error('المسار غير موجود.',404);
}
export default {
  async fetch(request,env) {
    const url = new URL(request.url);
    try {
      if (url.pathname.startsWith('/api/')) return await api(request,env,url);
      if (request.method !== 'GET' && request.method !== 'HEAD') return json({error:'الطريقة غير متاحة.'},405);
      if (url.pathname.startsWith('/media/')) {
        const id = url.pathname.slice(7);
        if (!/^[a-f0-9]{64}$/.test(id)) return json({},404);
        const media = await env.DB.prepare('SELECT mime,data FROM admin_media WHERE id=?').bind(id).first();
        if (!media) return json({},404);
        return new Response(Uint8Array.from(atob(media.data),value=>value.charCodeAt(0)),{headers:{...security,'Content-Type':media.mime}});
      }
      const path = url.pathname==='/' ? '/admin/index.html' : url.pathname;
      if (!/^\/(?:admin\/(?:index\.html|app\.js|style\.css)|assets\/[\w./-]+)$/.test(path)) return json({},404);
      const asset = await env.ASSETS.fetch(new Request(new URL(path,url),request));
      const response = new Response(asset.body,asset);
      for (const [key,value] of Object.entries(security)) response.headers.set(key,value);
      return response;
    } catch (failure) {
      return json({error:failure.status?failure.message:'تعذر إكمال العملية. حاول مرة أخرى.'},failure.status || 500);
    }
  },
};
