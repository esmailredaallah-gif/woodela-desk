import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
const target = new URL('../dist/cloudflare/admin/',import.meta.url);
mkdirSync(target,{recursive:true});
for (const name of ['index.html','style.css','app.js']) {
  cpSync(new URL('../cloudflare/admin/'+name,import.meta.url),new URL(name,target));
}
const text = readFileSync(new URL('../index.html',import.meta.url),'utf8');
const products = JSON.parse(text.match(/const PRODUCTS=(\[[^\n]*?\]);/)[1]);
const quote = value => "'" + String(value).replaceAll("'","''") + "'";
const day = new Intl.DateTimeFormat('sv-SE',{timeZone:'Africa/Cairo'}).format(new Date());
const seed = Array.from({length:8},(_,index)=>{
  const product = products[index % 4];
  const quantity = index % 3 + 1;
  const subtotal = product.price * quantity;
  const shipping = subtotal>=1000?0:60;
  const id = 'preview-demo-'+(index+1);
  const items = JSON.stringify([id,JSON.stringify({[product.id]:quantity}),subtotal,shipping,subtotal+shipping]);
  const delivery = JSON.stringify(['عميل معاينة '+(index+1),'01000000000','القاهرة','القاهرة','عنوان افتراضي غير مخصص للتوصيل','سجل افتراضي للعرض']);
  const values = [id,items,delivery,day.slice(2).replaceAll('-','')].map(quote).join(',');
  const status = ['confirmed','shipped','delivered','new'][index%4];
  return `INSERT OR IGNORE INTO orders(rid,cart,delivery,order_day) VALUES(${values});\n`+
    `INSERT OR IGNORE INTO admin_order_state(seq,status,tracking,is_test) SELECT seq,'${status}','',${index>=5?1:0} FROM orders WHERE rid=${quote(id)};`;
}).join('\n');
writeFileSync(new URL('../dist/admin-seed.sql',import.meta.url),seed);
