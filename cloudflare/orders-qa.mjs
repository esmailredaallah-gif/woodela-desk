import {readStoreDesign,checkoutDesign} from './store-design.mjs';
import storefront from './worker.mjs';
import {embeddedCatalog,readSharedCatalog,renderSharedCatalog} from './shared-catalog.mjs';
import { googleTokenProvider } from './google-token.mjs';
import { createQaSheets } from './sheets-qa.mjs';

const endpoint = '/qa-orders';
const source = 'woodela-order-backend';
const ridPattern = /^[A-Za-z0-9-]{10,100}$/;
const headers = { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' };
const sheetsConfigured = env => Boolean(env.GOOGLE_QA_SERVICE_EMAIL && env.GOOGLE_QA_PRIVATE_KEY ||
  (env.QA_ORIGIN === 'http://127.0.0.1:4181' && env.QA_SHEETS_ACCESS_TOKEN));
const d1Ready = env => Boolean(env.QA_D1 && env.QA_TURNSTILE_SECRET && env.QA_TURNSTILE_SITE_KEY);
const checkoutReady = env => env.QA_D1 ? d1Ready(env) : sheetsConfigured(env);
const rejected = 'تعذر تسجيل الطلب. راجع البيانات والتحقق الأمني ثم حاول مرة أخرى.';

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/qa-admin/orders' || url.pathname === '/qa-admin/orders.csv') {
      if (url.origin !== env.QA_ORIGIN || !env.QA_D1) return new Response(null, { status: 404, headers });
      const response = await adminOrders(request, env);
      const marked = new Response(response.body, response);
      marked.headers.set('X-Woodela-QA-Handler', 'orders');
      return marked;
    }
    if (url.pathname === endpoint) {
      if (!checkoutReady(env) || !env.QA_TURNSTILE_SECRET ||
          url.origin !== env.QA_ORIGIN ||
          (request.method === 'POST' && request.headers.get('Origin') !== url.origin)) {
        return new Response(null, { status: 403, headers });
      }
      if (env.QA_D1) {
        try { return await new QaOrders(null, env).fetch(request); }
        catch { return new Response(null, { status: 503, headers }); }
      }
      return env.QA_ORDERS.get(env.QA_ORDERS.idFromName(env.QA_SHEETS_TAB || 'unconfigured')).fetch(request);
    }
    const response = await storefront.fetch(request, env);
    if (url.pathname !== '/' || request.method !== 'GET' || !response.ok ||
        url.origin !== env.QA_ORIGIN || !checkoutReady(env) || !env.QA_TURNSTILE_SITE_KEY) {
      return response;
    }
    let assetHtml=await response.text();
    if(env.QA_SHARED_CATALOG) assetHtml=renderSharedCatalog(assetHtml,(await readSharedCatalog(env.QA_D1)).products);
    const html = assetHtml
      .replace('const GOOGLE_SHEETS_WEBAPP_URL="";', 'const GOOGLE_SHEETS_WEBAPP_URL="/qa-orders";')
      .replace(/const LIVE_CHECKOUT_ENABLED=[^;]+;/, 'const LIVE_CHECKOUT_ENABLED=true;')
      .replace(/const configured=[^;]+;/, 'const configured=true;')
      .replace('const TURNSTILE_SITE_KEY="";',
        'const TURNSTILE_SITE_KEY=' + JSON.stringify(env.QA_TURNSTILE_SITE_KEY.replace(/[^\w-]/g, '')) + ';');
    return new Response(html, { headers: { ...headers, 'Content-Type': 'text/html; charset=utf-8' } });
  },
};

export class QaOrders {
  constructor(state, env) {
    this.env = env;
    if (env.QA_D1) {
      this.db = env.QA_D1.withSession('first-primary');
      return;
    }
    this.state = state;
    this.env = env;
    this.sql = state.storage.sql;
    this.getToken = env.GOOGLE_QA_SERVICE_EMAIL && env.GOOGLE_QA_PRIVATE_KEY
      ? googleTokenProvider(env.GOOGLE_QA_SERVICE_EMAIL, env.GOOGLE_QA_PRIVATE_KEY)
      : async () => env.QA_SHEETS_ACCESS_TOKEN;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS orders (
      seq INTEGER PRIMARY KEY AUTOINCREMENT, rid TEXT UNIQUE NOT NULL,
      cart TEXT NOT NULL, number TEXT NOT NULL, done INTEGER NOT NULL DEFAULT 0
    )`);
  }

  async fetch(request) {
    const query = new URL(request.url).searchParams;
    if (request.method === 'GET') {
      const rid = query.get('request_id') ?? '';
      const callback = query.get('callback') ?? '';
      if (query.get('action') !== 'status' || !ridPattern.test(rid) ||
          !/^woodelaStatus_[A-Za-z0-9_]{10,130}$/.test(callback)) {
        return new Response(null, { status: 400, headers });
      }
      const row = await this.find(rid);
      const result = { source, request_id: rid, ok: null, pending: true };
      if (row?.done) Object.assign(result, {
        ok: true, pending: false, order_number: row.number, total: JSON.parse(row.cart)[4],
      });
      return new Response(callback + '(' + JSON.stringify(result) + ');', {
        headers: { ...headers, 'Content-Type': 'application/javascript; charset=utf-8' },
      });
    }
    if (request.method !== 'POST') return new Response(null, { status: 405, headers });
    if (!request.body || !request.headers.get('Content-Type')?.startsWith('application/x-www-form-urlencoded')) {
      return new Response(null, { status: 400, headers });
    }
    const reader = request.body.getReader();
    const decoder = new TextDecoder();
    let bytes = 0;
    let text = '';
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      bytes += chunk.value.byteLength;
      if (bytes > 12000) {
        await reader.cancel();
        return new Response(null, { status: 413, headers });
      }
      text += decoder.decode(chunk.value, { stream: true });
    }
    const data = new URLSearchParams(text + decoder.decode());
    const rid = data.get('request_id') ?? '';
    if (!ridPattern.test(rid)) return new Response(null, { status: 400, headers });
    let cart;
    let delivery;
    let catalogRevision=null;
    try {
      delivery = this.delivery(data);
      const fingerprint = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(delivery)));
      const hex = Array.from(new Uint8Array(fingerprint), byte => byte.toString(16).padStart(2, '0')).join('');
      if (this.env.QA_SHARED_CATALOG) {
        const prior=await this.find(rid);
        if(prior?.done) {
          const [savedHash,savedLines,,,savedTotal]=JSON.parse(prior.cart);
          const lines=JSON.parse(data.get('items')).lines;
          if(!Array.isArray(lines)||new Set(lines.map(line=>line.sku)).size!==lines.length) return this.reject();
          const wanted=JSON.stringify(Object.fromEntries(lines.map(line=>[line.sku,line.qty]).sort()));
          return new Response(null,{status:!data.get('website')&&savedHash===hex&&savedLines===wanted&&Number(data.get('expected_total'))===savedTotal?204:409,headers});
        }
      }
      const {quote,revision,snapshot}=await this.quote(data);
      catalogRevision=revision;
      cart = JSON.stringify([hex,...quote,...(snapshot?[snapshot]:[])]);
    } catch {
      return this.reject();
    }
    let row = await this.find(rid);
    if (row && row.cart !== cart) return new Response(null, { status: 409, headers });
    if (row?.done) return new Response(null, { status: 204, headers });
    if (!row) {
      try {
        if (!await this.verify(data.get('turnstile_token'))) {
          // An overlapping retry can consume the token before this request verifies it.
          const saved = this.db ? await this.find(rid) : null;
          if (!saved) return this.reject();
          return new Response(null, { status: saved.cart === cart ? 204 : 409, headers });
        }
      } catch {
        return new Response(null, { status: 503, headers });
      }
      if (this.db) {
        try {
          const day = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Africa/Cairo' }).format(new Date());
          const insertion=catalogRevision===null?
            this.db.prepare(`INSERT INTO orders (rid,cart,delivery,order_day)
              VALUES (?,?,?,?) ON CONFLICT(rid) DO NOTHING`)
              .bind(rid,cart,JSON.stringify(delivery),day.slice(2).replaceAll('-','')):
            this.db.prepare(`INSERT INTO orders (rid,cart,delivery,order_day,catalog_revision_at_checkout)
              VALUES (?,?,?,?,?) ON CONFLICT(rid) DO NOTHING`)
              .bind(rid,cart,JSON.stringify(delivery),day.slice(2).replaceAll('-',''),catalogRevision);
          const [, saved] = await this.db.batch([insertion,this.orderStatement(rid)]);
          return new Response(null, { status: saved.results[0]?.cart === cart ? 204 : 409, headers });
        } catch (failure) {
          if (/CATALOG_(REVISION|STOCK)_CONFLICT/.test(failure?.message||'')) return new Response(null,{status:409,headers});
          return new Response(null, { status: 503, headers });
        }
      }
      row = this.state.storage.transactionSync(() => {
        const existing = this.find(rid);
        if (existing) return existing;
        const day = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Africa/Cairo' }).format(new Date());
        const [{seq}] = this.sql.exec('INSERT INTO orders (rid, cart, number) VALUES (?, ?, ?) RETURNING seq',
          rid, cart, '').toArray();
        this.sql.exec('UPDATE orders SET number=? WHERE seq=?', 'WD-' + day.slice(2).replaceAll('-', '') + '-' + (1000 + seq), seq);
        return this.find(rid);
      });
    }
    if (row.cart !== cart) return new Response(null, { status: 409, headers });
    try {
      // Fixed address makes duplicate writes and retries after uncertain delivery safe.
      await createQaSheets(this.getToken, this.env.QA_SHEETS_TAB)
        .writeAndVerify(row.seq + 1, [row.number, rid, ...JSON.parse(row.cart).slice(1,5), ...delivery]);
      this.sql.exec('UPDATE orders SET done=1 WHERE rid=?', rid);
    } catch {
      return new Response(null, { status: 503, headers });
    }
    return new Response(null, { status: 204, headers });
  }

  orderStatement(rid) {
    return this.db.prepare(`SELECT cart, 1 AS done,
      'WD-' || order_day || '-' || (1000 + seq) AS number
      FROM orders WHERE rid = ?`).bind(rid);
  }

  find(rid) {
    if (this.db) return this.orderStatement(rid).first();
    return this.sql.exec('SELECT seq, cart, number, done FROM orders WHERE rid=?', rid).toArray()[0];
  }

  reject() {
    // Never let failed submissions create durable records at arbitrary request IDs.
    return new Response(null, { status: 422, headers });
  }

  delivery(data) {
    const [name, mobile, governorate, city, address, notes] =
      ['customer_name', 'mobile', 'governorate', 'city', 'address', 'notes']
        .map(field => (data.get(field) ?? '').trim());
    if (name.length < 3 || name.length > 100 || !/^01[0125][0-9]{8}$/.test(mobile) ||
        governorate.length < 2 || governorate.length > 50 || city.length < 2 || city.length > 100 ||
        address.length < 10 || address.length > 300 || notes.length > 300) {
      throw new Error('Invalid delivery details');
    }
    return [name, mobile, governorate, city, address, notes];
  }

  async quote(data) {
    if (data.get('website')) throw new Error('Honeypot');
    let catalog;
    if(this.env.QA_SHARED_CATALOG) catalog=await readSharedCatalog(this.db);
    else {
      const asset=await this.env.ASSETS.fetch(new Request(this.env.QA_ORIGIN+'/index.html'));
      catalog={revision:null,products:embeddedCatalog(await asset.text())};
    }
    const prices=new Map(catalog.products.map(p=>[p.id,p]));
    const lines = JSON.parse(data.get('items')).lines;
    if (!Array.isArray(lines) || !lines.length || lines.length > prices.size) throw new Error('Invalid cart');
    const quantities = new Map();
    const snapshots=[];
    let units = 0;
    let subtotal = 0;
    for (const { sku, qty } of lines) {
      if (!prices.has(sku) || quantities.has(sku) || !Number.isInteger(qty) || qty < 1 || qty > 25) {
        throw new Error('Invalid item');
      }
      const product=prices.get(sku);
      if(product.stock!=null&&qty>product.stock) throw new Error('Insufficient stock');
      quantities.set(sku, qty);
      units += qty;
      subtotal += qty * product.price;
      if(this.env.QA_ORDER_SNAPSHOTS&&this.env.QA_D1&&this.env.QA_SHARED_CATALOG){
        snapshots.push({sku,quantity:qty,name:product.name,image:product.image,
          unitMinor:product.price*100,lineMinor:qty*product.price*100});
      }
    }
    const design=this.env.QA_STORE_DESIGN?await readStoreDesign(this.db):{};
    const {fee,freeFrom,coupon}=checkoutDesign(design);
    const code=(data.get('coupon_code')??'').trim().toUpperCase();
    if(code&&coupon?.code!==code) throw new Error('Invalid coupon');
    const shipping=subtotal>=freeFrom?0:fee;
    const discount=code?Math.min(coupon.discount,Math.max(0,subtotal-1)):0;
    subtotal-=discount;
    const total = subtotal + shipping;
    if (units > 50 || Number(data.get('expected_total')) !== total) throw new Error('Invalid total');
    return {revision:catalog.revision,quote:[JSON.stringify(Object.fromEntries([...quantities].sort())),subtotal,shipping,total],snapshot:snapshots.length?{version:1,items:snapshots,discountMinor:discount*100}:null};
  }

  async verify(token) {
    if (!token || token.length > 2048) return false;
    const result = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST', body: new URLSearchParams({ secret: this.env.QA_TURNSTILE_SECRET, response: token }),
    });
    if (!result.ok) throw new Error('Turnstile unavailable');
    const data = await result.json();
    const dummy = this.env.QA_TURNSTILE_SECRET === '1x0000000000000000000000000000000AA';
    return data.success === true && ((dummy && new URL(this.env.QA_ORIGIN).hostname === '127.0.0.1') ||
      (data.action === 'checkout' && data.hostname === new URL(this.env.QA_ORIGIN).hostname));
  }
}

async function adminOrders(request, env) {
  const expected = env.QA_ORDERS_ADMIN_TOKEN;
  const supplied = request.headers.get('Authorization')?.match(/^Bearer ([A-Za-z0-9_-]{32,128})$/)?.[1];
  if (!expected || !/^[A-Za-z0-9_-]{32,128}$/.test(expected) || !supplied) {
    return new Response(null, { status: 403, headers });
  }
  const encoder = new TextEncoder();
  const digest = value => crypto.subtle.digest('SHA-256', encoder.encode(value));
  const [left, right] = (await Promise.all([digest(expected), digest(supplied)])).map(buffer => new Uint8Array(buffer));
  let difference = 0;
  for (let i = 0; i < left.length; i++) difference |= left[i] ^ right[i];
  if (difference) return new Response(null, { status: 403, headers });
  if (request.method !== 'GET') return new Response(null, { status: 405, headers });

  const url = new URL(request.url);
  const after = url.searchParams.get('after') ?? '0';
  if (!/^\d{1,15}$/.test(after)) return new Response(null, { status: 400, headers });
  const pageSize = 500;
  const { results } = await env.QA_D1.prepare(`SELECT seq, rid, cart, delivery, created_at,
    'WD-' || order_day || '-' || (1000 + seq) AS number
    FROM orders WHERE seq > ? ORDER BY seq LIMIT ?`).bind(Number(after), pageSize + 1).all();
  const columns = ['order_number', 'request_id', 'created_at', 'items', 'subtotal', 'shipping', 'total',
    'customer_name', 'mobile', 'governorate', 'city', 'address', 'notes'];
  const records = results.slice(0, pageSize).map(row =>
    [row.number, row.rid, row.created_at, ...JSON.parse(row.cart).slice(1,5), ...JSON.parse(row.delivery)]);
  const next = results.length > pageSize ? results[pageSize - 1].seq : null;
  if (url.pathname.endsWith('.csv')) {
    const csvCell = value => {
      const string = String(value);
      const safe = typeof value === 'string' && /^[\s\uFEFF]*[=+@-]/u.test(string) ? "'" + string : string;
      return '"' + safe.replaceAll('"', '""') + '"';
    };
    const csv = [columns, ...records].map(row => row.map(csvCell).join(',')).join('\r\n') + '\r\n';
    return new Response('\uFEFF' + csv, { headers: { ...headers,
      'X-Content-Type-Options': 'nosniff', 'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': 'attachment; filename="woodela-qa-orders.csv"',
      ...(next === null ? {} : { 'X-Next-Cursor': String(next) }),
    } });
  }
  return Response.json({ next, orders: records.map(row =>
    Object.fromEntries(columns.map((column, i) => [column, row[i]]))) }, { headers });
}
