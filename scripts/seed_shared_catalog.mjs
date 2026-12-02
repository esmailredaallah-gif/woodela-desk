import {readFileSync} from 'node:fs';
import {embeddedCatalog} from '../cloudflare/shared-catalog.mjs';

const input=process.argv[2];
if(!input) throw new Error('Pass the verified storefront HTML path');
const catalog=embeddedCatalog(readFileSync(input,'utf8'));
if(catalog.length!==11||new Set(catalog.map(item=>item.id)).size!==11) throw new Error('Expected the eleven verified SKUs');
const quote=value=>"'"+String(value).replaceAll("'","''")+"'";
for(const [index,product] of catalog.entries()) {
  if(!Number.isSafeInteger(product.price)||product.price<0||!product.image) throw new Error('Invalid baseline');
  console.log(`INSERT INTO storefront_catalog(sku,position,item,stock) VALUES(${quote(product.id)},${index},${quote(JSON.stringify(product))},NULL) ON CONFLICT(sku) DO NOTHING;`);
}
