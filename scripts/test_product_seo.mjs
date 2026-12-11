import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { embeddedCatalog, renderCatalogDetail } from '../cloudflare/shared-catalog.mjs';

const products = embeddedCatalog(readFileSync('index.html', 'utf8'));
const paths = readdirSync('products').filter(name => name.endsWith('.html'));
const titles = new Set();
const descriptions = new Set();
assert.equal(products.length, 11);
assert.equal(paths.length, products.length);

function productSchema(page) {
  return [...page.matchAll(/<script type="application\/ld\+json">([^<]+)<\/script>/g)]
    .map(match => JSON.parse(match[1]))
    .find(node => node['@type'] === 'Product');
}

for (const product of products) {
  const path = 'products/' + product.id + '.html';
  const source = readFileSync(path, 'utf8');
  const title = source.match(/<title>([^<]+)<\/title>/)[1];
  const description = source.match(/<meta name="description" content="([^"]+)"/)[1];
  assert.match(title, /\| WOODELA$/);
  titles.add(title);
  descriptions.add(description);
  assert.ok(source.indexOf('as="font"') >= 0 && source.indexOf('as="font"') < source.indexOf('rel="stylesheet"'));
  for (const [stock, expected] of [[null, 'InStock'], [3, 'InStock'], [0, 'OutOfStock']]) {
    const html = renderCatalogDetail(source, { ...product, stock });
    const schema = productSchema(html);
    const url = 'https://woodela.com/' + path;
    assert.ok(html.includes('rel="canonical" href="' + url + '"'));
    assert.equal(schema.sku, product.id);
    assert.equal(schema.offers.url, url);
    assert.equal(schema.offers.price, product.price);
    assert.equal(schema.offers.priceCurrency, 'EGP');
    assert.equal(schema.offers.availability, 'https://schema.org/' + expected);
    assert.equal(schema.offers.hasMerchantReturnPolicy.applicableCountry, 'EG');
    assert.equal(schema.offers.hasMerchantReturnPolicy.merchantReturnDays, 14);
    assert.equal(/class="buy"/.test(html), stock !== 0);
  }
}
assert.equal(titles.size, products.length);
assert.equal(descriptions.size, products.length);
const newProduct = { ...products[0], id: 'new-qa-product', stock: 0 };
assert.equal(productSchema(renderCatalogDetail(null, newProduct)).offers.availability, 'https://schema.org/OutOfStock');
console.log('PASS: 11 unique SEO titles and descriptions, 33 stock fixtures, 11 stable canonical URLs, offers, return policy, and font preload.');
