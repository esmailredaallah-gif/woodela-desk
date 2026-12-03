import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { embeddedCatalog, preserveProductCampaign, renderCatalogDetail } from '../cloudflare/shared-catalog.mjs';

const raw = readFileSync('index.html', 'utf8');
const campaign = new URLSearchParams({utm_source:'meta',utm_medium:'paid_social',utm_campaign:'افتتاح ديسمبر',
  utm_term:'<bad>',fbclid:'excluded',email:'excluded@example.test'});
const data = embeddedCatalog(raw);
assert.equal(data.length,11);
for (const product of data) {
  const source = readFileSync('products/'+product.id+'.html','utf8');
  const baseline = renderCatalogDetail(source,product);
  assert.equal(preserveProductCampaign(baseline,new URLSearchParams()),baseline);
  const rendered = preserveProductCampaign(baseline,campaign);
  const link = rendered.match(/href="(\/\?add=[^"]+#cart)"/)[1].replaceAll('&amp;','&');
  const url = new URL(link,'https://woodela.example');
  assert.deepEqual(Object.fromEntries(url.searchParams),{
    add:product.id,utm_source:'meta',utm_medium:'paid_social',utm_campaign:'افتتاح ديسمبر',
  });
  assert.equal(url.hash,'#cart');
  assert.ok(rendered.includes('href="https://woodela.com/products/'+product.id+'.html"'));
}
console.log('PASS: all 11 product CTAs preserve safe campaign parameters; unknown fields excluded and canonical URL unchanged.');
