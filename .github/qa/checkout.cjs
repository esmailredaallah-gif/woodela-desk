const assert = require('node:assert/strict');
const { chromium } = require('playwright');

(async () => {
  const origin = 'http://127.0.0.1:4181';
  const worker = process.env.WOODELA_QA_BACKEND === 'worker';
  const browser = await chromium.launch();
  try {
    for (const [quantity, extra, total, shipping] of [[1, 0, 495, 60], [2, 1, 1000, 0]]) {
      const context = await browser.newContext();
      const page = await context.newPage();
      let failedStatus = false;
      await page.route('**/qa-orders?action=status**', route => {
        if (!failedStatus) {
          failedStatus = true;
          return route.abort('connectionreset');
        }
        return route.continue();
      });
      await page.goto(origin);
      if (extra) {
        await page.goto(origin + '/?add=snack-small&qty=' + quantity + '#cart');
        await page.locator('#closeCart').click();
        await page.goto(origin + '/?add=tissues#cart');
      } else {
        await page.locator('#addFeaturedMosaic').click();
      }
      await page.locator('#buyerName').fill('اسم تجريبي');
      await page.locator('#buyerPhone').fill('01000000000');
      await page.locator('#buyerCity').selectOption({ index: 1 });
      await page.locator('#buyerDistrict').fill('مدينة الاختبار');
      await page.locator('#buyerAddress').fill('عنوان تجربة داخلي فقط');
      if (worker) await page.locator('#buyerNote').fill('ملاحظات وهمية للاختبار');
      await page.locator('#privacyConfirm').check();
      await page.waitForFunction(() => document.querySelector('[name="cf-turnstile-response"]')?.value, undefined, {timeout:30000});
      const sent = page.waitForResponse(r => r.url().endsWith('/qa-orders') && r.request().method() === 'POST');
      await page.locator('#sendOrder').click();
      const original = await sent;
      assert.equal(original.status(), worker ? 204 : 200);
      const confirmation = page.locator('.confirm-whatsapp');
      await confirmation.waitFor({ timeout: 25000 });
      const number = await page.locator('.order-code').innerText();
      assert.match(number, /^WD-\d{6}-\d{4,}$/);
      assert.match(await page.locator('#orderSuccess').innerText(), new RegExp(total.toLocaleString('en-US')));
      const whatsapp = new URL(await confirmation.getAttribute('href'));
      assert.equal(whatsapp.origin, 'https://wa.me');
      assert.equal(whatsapp.pathname, '/201555342626');
      assert.equal(whatsapp.searchParams.get('text'), 'مرحبًا WOODELA، أريد تأكيد الطلب ' + number);
      const payload = original.request().postData();
      assert.equal(Number(new URLSearchParams(payload).get('expected_total')), total);
      const reply = await context.request.post(origin + '/qa-orders', {
        data: payload,
        headers: { origin, 'content-type': 'application/x-www-form-urlencoded' },
      });
      assert.equal(reply.status(), worker ? 204 : 200);
      const wrong = new URLSearchParams(payload);
      wrong.set('expected_total', '1');
      const rejected = await context.request.post(origin + '/qa-orders', {
        data: wrong.toString(),
        headers: { origin, 'content-type': 'application/x-www-form-urlencoded' },
      });
      assert.equal(rejected.status(), worker ? 422 : 400);
      const missing = new URLSearchParams(payload);
      missing.set('request_id', 'qa-missing-' + extra);
      missing.delete('turnstile_token');
      const forged = await context.request.post(origin + '/qa-orders', {
        data: missing.toString(),
        headers: { origin, 'content-type': 'application/x-www-form-urlencoded' },
      });
      assert.equal(forged.status(), worker ? 422 : 400);
      assert(failedStatus);
      console.log(`Sheet write and readback verified: ${number}; shipping ${shipping} EGP; total ${total} EGP`);
      await context.close();
    }
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
