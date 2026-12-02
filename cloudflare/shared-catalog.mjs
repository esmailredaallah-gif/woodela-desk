const embedded=/const PRODUCTS=(\[[^\n]*?\]);/;
export function embeddedCatalog(html) {
  const match=html.match(embedded);
  if(!match) throw new Error('Storefront catalog missing');
  const items=JSON.parse(match[1]);
  if(!Array.isArray(items)||!items.length) throw new Error('Storefront catalog empty');
  return items;
}
export async function readSharedCatalog(db) {
  const {results}=await db.prepare(`SELECT p.sku,p.item,p.stock,r.revision FROM storefront_catalog p
    CROSS JOIN storefront_catalog_revision r WHERE r.singleton=1 ORDER BY p.position`).all();
  if(!results.length) throw new Error('Shared catalog not seeded');
  return {revision:results[0].revision,products:results.map(row=>{
    const item=JSON.parse(row.item);
    if(row.sku!==item.id||!Number.isSafeInteger(item.price)||item.price<0) throw new Error('Inconsistent catalog entry');
    return {...item,stock:row.stock};
  })};
}
export function renderSharedCatalog(html,products) {
  if(!embedded.test(html)) throw new Error('Storefront catalog missing');
  const safe=JSON.stringify(products).replaceAll('<','\\u003c').replaceAll('>','\\u003e').replaceAll('&','\\u0026');
  return html.replace(embedded,()=>`const PRODUCTS=${safe};`);
}

// The owner bridge must authorize the request before invoking this operation.
export async function updateSharedProduct(db,edit) {
  const {sku,revision,price,image,stock}=edit;
  if(typeof sku!=='string'||!/^[a-z0-9-]{1,75}$/.test(sku)||
     !Number.isSafeInteger(revision)||revision<0||!Number.isSafeInteger(price)||price<0||price>1000000||
     typeof image!=='string'||!/^\/assets\/[a-zA-Z0-9_/-]+\.(?:png|webp|jpe?g)$/.test(image)||
     (stock!==null&&(!Number.isSafeInteger(stock)||stock<0||stock>1000000))) throw new TypeError('Invalid product edit');
  const [changed]=await db.batch([
    db.prepare(`UPDATE storefront_catalog SET item=json_set(item,'$.price',?,'$.image',?),stock=?
      WHERE sku=? AND (SELECT revision FROM storefront_catalog_revision WHERE singleton=1)=?`)
      .bind(price,image,stock,sku,revision),
    db.prepare('UPDATE storefront_catalog_revision SET revision=revision+1 WHERE singleton=1 AND changes()=1'),
  ]);
  return changed.meta.changes===1;
}
