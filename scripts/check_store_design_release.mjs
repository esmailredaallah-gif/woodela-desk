import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {embeddedCatalog} from '../cloudflare/shared-catalog.mjs';
const [before,after]=process.argv.slice(2).map(path=>readFileSync(path,'utf8'));
const products=embeddedCatalog(before);
assert.equal(products.length,11);
assert.deepEqual(embeddedCatalog(after),products);
const document=html=>html.replace(/<script\b(?![^>]*application\/ld\+json)[^>]*>[\s\S]*?<\/script>/gi,'')
  .replace(/^.*\bid="storeCoupon(?:Field|DiscountRow)"[^\n]*\n/gm,'');
assert.equal(document(after),document(before),'Visible HTML, links, and structured data must stay unchanged');
for(const marker of ['const SHIPPING_FEE=60;','const FREE_SHIPPING_FROM=1000;','const GOOGLE_SHEETS_WEBAPP_URL="/qa-orders";']){
  assert.ok(before.includes(marker)&&after.includes(marker),marker);
}
assert.ok(after.includes('const STORE_COUPON=null;'));
console.log('Production homepage keeps all 11 products, prices, images, SEO, links, and current checkout settings.');
