import assert from 'node:assert/strict';

const origin = 'http://127.0.0.1:4181';
const token = process.env.QA_TEST_ADMIN;
const admin = { Authorization: 'Bearer ' + token };
const base = '/qa-admin/orders';

assert.equal((await fetch(origin + base)).status, 403);
assert.equal((await fetch(origin + base + '.csv', {
  headers: { Authorization: 'Bearer ' + 'x'.repeat(32) },
})).status, 403);
const before = await (await fetch(origin + base, { headers: admin })).json();
assert.equal(before.orders.length, 2);
assert.deepEqual(before.orders.map(order => order.total), [495, 1000]);
assert.ok(before.orders.every(order => order.mobile === '01000000000' &&
  order.customer_name === 'اسم تجريبي' && order.address === 'عنوان تجربة داخلي فقط' &&
  order.city === 'مدينة الاختبار' && order.governorate === 'القاهرة' &&
  order.notes === 'ملاحظات وهمية للاختبار'));

const { items, total } = before.orders[0];
const rid = crypto.randomUUID();
const submit = (notes, includeToken = true) => {
  const body = new URLSearchParams({ request_id: rid,
    items: JSON.stringify({ lines: Object.entries(JSON.parse(items)).map(([sku, qty]) => ({sku, qty})) }),
    expected_total: total, mobile: '01000000000', customer_name: 'اسم طلب متزامن',
    address: 'عنوان تجربة داخلي فقط', city: 'مدينة الاختبار', governorate: 'القاهرة', notes });
  if (includeToken) body.set('turnstile_token', 'XXXX.DUMMY.TOKEN.XXXX');
  return fetch(origin + '/qa-orders', { method: 'POST', headers: { Origin: origin }, body });
};
const concurrent = await Promise.all(Array.from({ length: 4 }, () => submit('=1+1')));
assert.ok(concurrent.every(response => response.status === 204));
assert.equal((await submit('=1+1', false)).status, 204);
assert.equal((await submit('محتوى مختلف', false)).status, 409);
const after = await (await fetch(origin + base, { headers: admin })).json();
assert.equal(after.orders.length, 3);
assert.equal(after.orders.filter(order => order.request_id === rid).length, 1);
const csv = await fetch(origin + base + '.csv', { headers: admin });
assert.equal(csv.status, 200);
assert.equal(csv.headers.get('Cache-Control'), 'no-store');
assert.match(await csv.text(), /"'=1\+1"/);
console.log('D1 retained three orders, deduplicated concurrent retries, and protected the administrative export.');
