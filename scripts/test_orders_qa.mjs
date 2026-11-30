import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { QaOrders } from '../cloudflare/orders-qa.mjs';

const db = new DatabaseSync(':memory:');
const state = { storage: {
  sql: { exec(statement, ...args) {
    const all = db.prepare(statement).all(...args);
    return { toArray: () => all };
  } },
  transactionSync(fn) {
    db.exec('BEGIN');
    try { const result = fn(); db.exec('COMMIT'); return result; }
    catch (error) { db.exec('ROLLBACK'); throw error; }
  },
} };
const env = {
  QA_ORIGIN: 'http://127.0.0.1:4181',
  QA_SHEETS_ACCESS_TOKEN: 'mock-short-lived-token',
  QA_SHEETS_TAB: 'Worker QA 1-1',
  QA_TURNSTILE_SECRET: 'mock-secret',
  ASSETS: { fetch: async () => new Response('const PRODUCTS=[{"id":"sample","price":435}];') },
};
const orders = new QaOrders(state, env);
const sheets = new Map();
let loseResponse = true;
const externalFetch = globalThis.fetch;
globalThis.fetch = async (url, options) => {
  if (url.endsWith('/siteverify')) {
    const token = options.body.get('response');
    assert.equal(options.body.get('secret'), env.QA_TURNSTILE_SECRET);
    return Response.json({ success: token === 'valid' || token === 'wrong-host', action: 'checkout',
      hostname: token === 'wrong-host' ? 'other.example' : '127.0.0.1' });
  }
  const target = new URL(url);
  assert.match(decodeURIComponent(target.pathname), /14OzIxR6KLIR9CVuo_jv87xBODm8F7iW7lmEGeqS_-Ss\/values\/'Worker QA 1-1'!/);
  assert.equal(options.headers.Authorization, 'Bearer mock-short-lived-token');
  if (options.method === 'PUT') {
    assert.equal(target.searchParams.get('valueInputOption'), 'RAW');
    sheets.set(target.pathname, JSON.parse(options.body).values);
    if (loseResponse) { loseResponse = false; throw new Error('response lost'); }
  }
  return Response.json({ values: sheets.get(target.pathname) });
};

function post(id, token = 'valid', total = '495', qty = 1) {
  const body = new URLSearchParams({ request_id: id, turnstile_token: token, expected_total: total,
    items: JSON.stringify({ lines: [{ sku: 'sample', qty }] }) });
  return orders.fetch(new Request(env.QA_ORIGIN + '/qa-orders', { method: 'POST', body }));
}

async function status(id) {
  const response = await orders.fetch(new Request(env.QA_ORIGIN + '/qa-orders?action=status&callback=woodelaStatus_abcdefghij&request_id=' + id));
  return JSON.parse((await response.text()).slice('woodelaStatus_abcdefghij('.length, -2));
}

try {
  for (const token of ['', 'expired', 'wrong-host']) assert.equal((await post('false-order-1', token)).status, 422);
  assert.equal((await post('false-order-2', 'valid', '1')).status, 422);
  assert.equal(sheets.size, 0);
  assert.equal((await post('attempt-00001')).status, 503);
  assert.equal((await status('attempt-00001')).pending, true);
  assert.equal((await post('attempt-00001', '')).status, 204);
  assert.equal((await status('attempt-00001')).total, 495);
  assert.equal((await post('attempt-00001', 'valid', '930', 2)).status, 409);
  const concurrent = await Promise.all([post('attempt-00002'), post('attempt-00002'), post('attempt-00003')]);
  assert.deepEqual(concurrent.map(res => res.status), [204, 204, 204]);
  assert.equal(sheets.size, 3);
  assert.equal(db.prepare('SELECT count(*) AS n FROM orders WHERE done=1').get().n, 3);
  console.log('Worker QA: price checks, Turnstile, concurrent duplicates, lost response and same-row retry passed.');
} finally {
  globalThis.fetch = externalFetch;
  db.close();
}
