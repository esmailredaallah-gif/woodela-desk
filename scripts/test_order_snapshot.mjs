import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { QaOrders } from '../cloudflare/orders-qa.mjs';

const sqlite = new DatabaseSync(':memory:');
for (const migration of ['0001_orders', '0002_shared_catalog', '0003_seed_shared_catalog', '0006_store_design']) {
  sqlite.exec(readFileSync(new URL('../cloudflare/d1-qa-migrations/' + migration + '.sql', import.meta.url), 'utf8'));
}
const database = {
  withSession() { return this; },
  prepare(query) {
    const statement = sqlite.prepare(query);
    const bind = (...args) => ({
      first: async () => statement.get(...args),
      all: async () => ({ results: statement.all(...args) }),
      run: async () => statement.run(...args),
    });
    return { ...bind(), bind };
  },
  async batch(statements) {
    return [await statements[0].run(), await statements[1].all()];
  },
};
const orders = new QaOrders(null, { QA_D1: database, QA_SHARED_CATALOG: true, QA_ORDER_SNAPSHOTS: true, QA_STORE_DESIGN: true });
orders.verify = async () => true;
const sku = 'melamine-ornate';
const requestId = crypto.randomUUID();
const submit = (id, total, coupon = '', qty = 1) => orders.fetch(new Request('https://qa.invalid/qa-orders', {
  method: 'POST',
  body: new URLSearchParams({
    request_id: id, expected_total: total, items: JSON.stringify({ lines: [{ sku, qty }] }), coupon_code: coupon,
    mobile: '01000000000', customer_name: 'عميل اختبار', address: 'عنوان اختبار معزول',
    city: 'مدينة الاختبار', governorate: 'القاهرة',
  }),
}));
assert.equal((await submit(requestId, 480)).status, 204);
const readCart = id => JSON.parse(sqlite.prepare('SELECT cart FROM orders WHERE rid=?').get(id).cart);
const historicalCart = readCart(requestId);
assert.deepEqual(historicalCart.slice(1, 5), [JSON.stringify({ [sku]: 1 }), 420, 60, 480]);
const snapshot = historicalCart[5];
assert.equal(snapshot.version, 1);
assert.equal(snapshot.discountMinor, 0);
assert.deepEqual(
  [snapshot.items[0].sku, snapshot.items[0].quantity, snapshot.items[0].unitMinor, snapshot.items[0].lineMinor],
  [sku, 1, 42000, 42000],
);
assert.ok(snapshot.items[0].name && snapshot.items[0].image);
sqlite.prepare("UPDATE storefront_catalog SET item=json_set(item,'$.price',450) WHERE sku=?").run(sku);
assert.equal((await submit(requestId, 480)).status, 204);
assert.deepEqual(readCart(requestId), historicalCart);
const next = crypto.randomUUID();
assert.equal((await submit(next, 480)).status, 422);
assert.equal((await submit(next, 510)).status, 204);
assert.equal(readCart(next)[5].items[0].unitMinor, 45000);
console.log('D1 snapshot persisted historical prices, kept original checkout totals, and used the updated price for new orders.');

const updateCoupon = discount => sqlite.prepare(
  'UPDATE store_design SET published=? WHERE singleton=1',
).run(JSON.stringify({ coupon: { code: 'QA-SNAPSHOT', discount } }));
updateCoupon(35);
const discounted = crypto.randomUUID();
assert.equal((await submit(discounted, 925, 'INVALID', 2)).status, 422);
assert.equal((await submit(discounted, 925, 'QA-SNAPSHOT', 2)).status, 204);
const discountedCart = readCart(discounted);
assert.deepEqual(discountedCart.slice(2, 5), [865, 60, 925]);
assert.equal(discountedCart[5].items[0].unitMinor, 45000);
assert.equal(discountedCart[5].items[0].lineMinor, 90000);
assert.equal(discountedCart[5].discountMinor, 3500);
assert.equal(discountedCart[5].items[0].lineMinor - discountedCart[5].discountMinor + discountedCart[3] * 100,
  discountedCart[4] * 100);
updateCoupon(40);
assert.equal((await submit(discounted, 925, 'QA-SNAPSHOT', 2)).status, 204);
assert.deepEqual(readCart(discounted), discountedCart);
console.log('D1 persisted the order-level discount and kept all original totals after a coupon update.');
