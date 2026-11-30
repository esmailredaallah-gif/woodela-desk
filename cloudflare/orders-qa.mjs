import storefront from './worker.mjs';
import { googleTokenProvider } from './google-token.mjs';
import { createQaSheets } from './sheets-qa.mjs';

const endpoint = '/qa-orders';
const source = 'woodela-order-backend';
const ridPattern = /^[A-Za-z0-9-]{10,100}$/;
const headers = { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' };
const sheetsConfigured = env => Boolean(env.GOOGLE_QA_SERVICE_EMAIL && env.GOOGLE_QA_PRIVATE_KEY ||
  (env.QA_ORIGIN === 'http://127.0.0.1:4181' && env.QA_SHEETS_ACCESS_TOKEN));
const rejected = 'تعذر تسجيل الطلب. راجع البيانات والتحقق الأمني ثم حاول مرة أخرى.';

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === endpoint) {
      if (!sheetsConfigured(env) || !env.QA_TURNSTILE_SECRET ||
          url.origin !== env.QA_ORIGIN ||
          (request.method === 'POST' && request.headers.get('Origin') !== url.origin)) {
        return new Response(null, { status: 403, headers });
      }
      return env.QA_ORDERS.get(env.QA_ORDERS.idFromName(env.QA_SHEETS_TAB || 'unconfigured')).fetch(request);
    }
    const response = await storefront.fetch(request, env);
    if (url.pathname !== '/' || request.method !== 'GET' || !response.ok ||
        url.origin !== env.QA_ORIGIN || !sheetsConfigured(env) || !env.QA_TURNSTILE_SITE_KEY) {
      return response;
    }
    const html = (await response.text())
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
      const row = this.find(rid);
      const result = { source, request_id: rid, ok: null, pending: true };
      if (row?.done) Object.assign(result, {
        ok: true, pending: false, order_number: row.number, total: JSON.parse(row.cart).at(-1),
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
    try {
      delivery = this.delivery(data);
      const quote = await this.quote(data);
      const fingerprint = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(delivery)));
      const hex = Array.from(new Uint8Array(fingerprint), byte => byte.toString(16).padStart(2, '0')).join('');
      cart = JSON.stringify([hex, ...quote]);
    } catch {
      return this.reject();
    }
    let row = this.find(rid);
    if (row && row.cart !== cart) return new Response(null, { status: 409, headers });
    if (row?.done) return new Response(null, { status: 204, headers });
    if (!row) {
      try {
        if (!await this.verify(data.get('turnstile_token'))) return this.reject();
      } catch {
        return new Response(null, { status: 503, headers });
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
        .writeAndVerify(row.seq + 1, [row.number, rid, ...JSON.parse(row.cart).slice(1), ...delivery]);
      this.sql.exec('UPDATE orders SET done=1 WHERE rid=?', rid);
    } catch {
      return new Response(null, { status: 503, headers });
    }
    return new Response(null, { status: 204, headers });
  }

  find(rid) {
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
    const asset = await this.env.ASSETS.fetch(new Request(this.env.QA_ORIGIN + '/index.html'));
    const match = (await asset.text()).match(/const PRODUCTS=(\[[^\n]*?\]);/);
    const prices = new Map(JSON.parse(match[1]).map(p => [p.id, p.price]));
    const lines = JSON.parse(data.get('items')).lines;
    if (!Array.isArray(lines) || !lines.length || lines.length > prices.size) throw new Error('Invalid cart');
    const quantities = new Map();
    let units = 0;
    let subtotal = 0;
    for (const { sku, qty } of lines) {
      if (!prices.has(sku) || quantities.has(sku) || !Number.isInteger(qty) || qty < 1 || qty > 25) {
        throw new Error('Invalid item');
      }
      quantities.set(sku, qty);
      units += qty;
      subtotal += qty * prices.get(sku);
    }
    const shipping = subtotal >= 1000 ? 0 : 60;
    const total = subtotal + shipping;
    if (units > 50 || Number(data.get('expected_total')) !== total) throw new Error('Invalid total');
    return [JSON.stringify(Object.fromEntries([...quantities].sort())), subtotal, shipping, total];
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
