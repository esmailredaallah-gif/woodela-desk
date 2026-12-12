const embedded=/const PRODUCTS=(\[[^\n]*?\]);/;
export function embeddedCatalog(html) {
  const match=html.match(embedded);
  if(!match) throw new Error('Storefront catalog missing');
  const items=JSON.parse(match[1]);
  if(!Array.isArray(items)||!items.length) throw new Error('Storefront catalog empty');
  return items;
}
export async function readSharedCatalog(db,{includeHidden=false}={}) {
  const {results}=await db.prepare(`SELECT p.sku,p.item,p.stock,p.hidden,r.revision FROM storefront_catalog p
    CROSS JOIN storefront_catalog_revision r WHERE r.singleton=1 ORDER BY p.position`).all();
  if(!results.length) throw new Error('Shared catalog not seeded');
  return {revision:results[0].revision,products:results.filter(row=>includeHidden||!row.hidden).map(row=>{
    const item=JSON.parse(row.item);
    if(row.sku!==item.id||!Number.isSafeInteger(item.price)||item.price<0) throw new Error('Inconsistent catalog entry');
    return {...item,stock:row.stock,...(includeHidden?{hidden:!!row.hidden}:{})};
  })};
}
export function renderSharedCatalog(html,products) {
  const original=new Map(embeddedCatalog(html).map(p=>[p.id,p]));
  const current=products.map(p=>({...p,originalImage:original.get(p.id)?.image===p.image}));
  const cards=renderCards(html,current,/<article class="product(?: signature-product)?">[\s\S]*?<\/article>/g);
  const safe=JSON.stringify(current).replaceAll('<','\\u003c').replaceAll('>','\\u003e').replaceAll('&','\\u0026');
  return cards.replace(embedded,()=>`const PRODUCTS=${safe};`);
}

// The owner bridge must authorize the request before invoking these operations.
export async function updateSharedProduct(db,edit) {
  const {sku,revision,price,image,stock,create=false,hidden}=edit;
  if(typeof sku!=='string'||!/^[a-z0-9-]{1,75}$/.test(sku)||
     !Number.isSafeInteger(revision)||revision<0||!Number.isSafeInteger(price)||price<0||price>1000000||
     typeof image!=='string'||!/^\/assets\/[a-zA-Z0-9_/-]+\.(?:png|webp|jpe?g)$/.test(image)||
     (stock!==null&&(!Number.isSafeInteger(stock)||stock<0||stock>1000000))||
     (hidden!==undefined&&typeof hidden!=='boolean')||typeof create!=='boolean') throw new TypeError('Invalid product edit');
  if(managedImage.test(image)&&!await db.prepare('SELECT 1 FROM storefront_catalog_images WHERE path=?').bind(image).first())
    throw new TypeError('Unknown catalog image');
  const visible=hidden===undefined?null:Number(hidden);
  const safe=(value,max)=>typeof value==='string'&&value.trim().length>=2&&value.length<=max&&!/[<>&"'\u0000-\u001f]/.test(value);
  if((edit.name!==undefined&&!safe(edit.name,100))||(edit.description!==undefined&&!safe(edit.description,500)))
    throw new TypeError('Invalid product text');
  let write;
  if(create) {
    if(!safe(edit.name,100)||!safe(edit.description,500)||!safe(edit.category,40)) throw new TypeError('Invalid product text');
    const item={id:sku,name:edit.name.trim(),description:edit.description.trim(),category:edit.category.trim(),
      price,image,product_count:'',width:800,height:800};
    write=db.prepare(`INSERT INTO storefront_catalog(sku,position,item,stock,hidden)
      SELECT ?,coalesce((SELECT max(position)+1 FROM storefront_catalog),0),?,?,? FROM storefront_catalog_revision
      WHERE singleton=1 AND revision=? ON CONFLICT(sku) DO NOTHING`)
      .bind(sku,JSON.stringify(item),stock,visible??0,revision);
  } else write=db.prepare(`UPDATE storefront_catalog SET stock=?,hidden=coalesce(?,hidden),
    item=json_set(item,'$.price',?,'$.image',?,'$.name',coalesce(?,json_extract(item,'$.name')),
      '$.description',coalesce(?,json_extract(item,'$.description')))
    WHERE sku=? AND (SELECT revision FROM storefront_catalog_revision WHERE singleton=1)=?`)
    .bind(stock,visible,price,image,edit.name?.trim()??null,edit.description?.trim()??null,sku,revision);
  const [changed]=await db.batch([write,db.prepare(
    'UPDATE storefront_catalog_revision SET revision=revision+1 WHERE singleton=1 AND changes()=1')]);
  return changed.meta.changes===1;
}

const mediaTypes={'image/png':'png','image/jpeg':'jpg','image/webp':'webp'};
export async function storeCatalogImage(db,mime,data) {
  if(!Object.hasOwn(mediaTypes,mime)||typeof data!=='string'||data.length>400000) throw new TypeError('Invalid image');
  let raw;
  try { raw=atob(data); } catch { throw new TypeError('Invalid image'); }
  const valid=mime==='image/png'?raw.startsWith('\x89PNG\r\n\x1a\n'):
    mime==='image/jpeg'?raw.startsWith('\xff\xd8\xff'):raw.startsWith('RIFF')&&raw.slice(8,12)==='WEBP';
  if(!valid) throw new TypeError('Invalid image');
  const bytes=Uint8Array.from(raw,c=>c.charCodeAt(0));
  const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');
  const path='/assets/managed/'+hash+'.'+mediaTypes[mime];
  await db.prepare('INSERT INTO storefront_catalog_images VALUES(?,?,?) ON CONFLICT DO NOTHING').bind(path,mime,bytes).run();
  return path;
}

export const managedImage=/^\/assets\/managed\/[a-f0-9]{64}\.(?:png|jpg|webp)$/;
export async function catalogImage(db,path,head=false) {
  const item=await db.prepare('SELECT mime,bytes FROM storefront_catalog_images WHERE path=?').bind(path).first();
  if(!item) return new Response(null,{status:404});
  return new Response(head?null:new Uint8Array(item.bytes),{headers:{'Content-Type':item.mime,
    'Cache-Control':'public,max-age=31536000,immutable','X-Content-Type-Options':'nosniff'}});
}

const escape=value=>String(value).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;');
const jsonScript=value=>JSON.stringify(value).replaceAll('<','\\u003c');
export function preserveProductCampaign(html, searchParams) {
  const campaign = new URLSearchParams();
  for (const key of ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term', 'utm_id']) {
    const value = searchParams.get(key);
    if (value && /^[\p{L}\p{N} ._~-]{1,120}$/u.test(value)) campaign.set(key, value);
  }
  if (!campaign.size) return html;
  return html.replace(/href="(\/\?add=[a-z0-9-]+)(#cart)"/g,
    (_, link, anchor) => `href="${link}&amp;${escape(campaign.toString())}${anchor}"`);
}

export function renderCatalogDetail(html,product) {
  const image='https://woodela.com'+product.image;
  const canonical='https://woodela.com/products/'+product.id+'.html';
  // A null stock value is continuous sale. Checkout only limits finite stock.
  const availability=product.stock===0?'https://schema.org/OutOfStock':'https://schema.org/InStock';
  const returnPolicy={'@type':'MerchantReturnPolicy',applicableCountry:'EG',
    returnPolicyCategory:'https://schema.org/MerchantReturnFiniteReturnWindow',merchantReturnDays:14,
    merchantReturnLink:'https://woodela.com/#policies'};
  // Quote a single unit. The basket threshold applies to the entire order.
  const shippingDetails={'@type':'OfferShippingDetails',
    shippingDestination:{'@type':'DefinedRegion',addressCountry:'EG'},
    shippingRate:{'@type':'MonetaryAmount',currency:'EGP',value:product.price>=1000?0:60},
    shippingSettingsLink:'https://woodela.com/#policies',
    description:'الشحن 60 جنيهًا للطلبات الأقل من 1000 جنيه، ومجاني من 1000 جنيه. التوصيل خلال 3 إلى 5 أيام.'};
  if(!html) {
    const offer={'@type':'Offer',price:product.price,priceCurrency:'EGP',url:canonical,availability,shippingDetails,hasMerchantReturnPolicy:returnPolicy};
    const schema={'@context':'https://schema.org','@type':'Product',sku:product.id,name:product.name,
      description:product.description,image:[image],offers:offer};
    return `<!doctype html><html lang="ar" dir="rtl"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
    <title>${escape(product.name)} | WOODELA</title><meta name="description" content="${escape(product.description)}">
    <link rel="canonical" href="${canonical}"><meta property="og:image" content="${escape(image)}">
    <script type="application/ld+json">${jsonScript(schema)}</script><link rel="preload" href="/assets/woodela-arabic.woff2" as="font" type="font/woff2" crossorigin><link rel="stylesheet" href="/assets/product.css">
    <body><header class="site-header"><a href="/">WOODELA</a></header><main><article class="product">
    <div class="product-photo"><img src="${escape(product.image)}" alt="${escape(product.name)}" fetchpriority="high"></div>
    <div class="product-info"><h1>${escape(product.name)}</h1><p>${escape(product.description)}</p>
    <p class="price">${product.price} جنيه</p>${product.stock===0?'<p>نفد المخزون</p>':`<a href="/?add=${product.id}#cart">أضف للسلة</a>`}</div></article></main></body></html>`;
  }
  return html
    .replace(/(<meta property="og:image" content=")[^"]+/,(_,start)=>start+escape(image))
    .replace(/(<h1[^>]*>)[^<]+/,(_,start)=>start+escape(product.name))
    .replace(/(<p class="description">)[^<]+/,(_,start)=>start+escape(product.description))
    .replace(/(<p class="price">)[0-9.]+/,(_,start)=>start+product.price)
    .replace(/(<span class="detail-purchase-price">)[0-9.]+/,(_,start)=>start+product.price)
    .replace(/(<div class="product-photo">[\s\S]*?<img\b)([^>]+)/,(_,start,attrs)=>{
      const current=attrs.match(/\bsrc="([^"]+)"/)?.[1];
      return start+(current===product.image?attrs:attrs.replace(/\s+srcset="[^"]*"/,'').replace(/\bsrc="[^"]+"/,()=>`src="${escape(product.image)}"`));
    })
    .replace(/(<script type="application\/ld\+json">)([^<]+)(<\/script>)/,(_,start,value,end)=>{
      const schema=JSON.parse(value);
      const originalImages=[schema.image].flat().filter(Boolean);
      schema.image=[image,...originalImages.slice(1).filter(url=>url!==image)];
      schema.name=product.name;schema.description=product.description;schema.offers.price=product.price;
      schema.offers.availability=availability;
      schema.offers.shippingDetails=shippingDetails;
      schema.offers.hasMerchantReturnPolicy=returnPolicy;
      return start+jsonScript(schema)+end;
    })
    .replace(/<a class="buy"[^>]*>[^<]*<\/a>/g,markup=>product.stock===0?'<span>نفد المخزون</span>':markup);
}

export async function readBoundedCatalogBody(request,limit=410000) {
  if(!request.body) throw new TypeError('Missing body');
  const reader=request.body.getReader();
  const data=new Uint8Array(limit);
  let size=0;
  try {
    while(true) {
      const {value,done}=await reader.read();
      if(done) return data.subarray(0,size);
      if(size+value.length>data.length) {
        await reader.cancel();
        throw new TypeError('Catalog body too large');
      }
      data.set(value,size);
      size+=value.length;
    }
  } finally { reader.releaseLock(); }
}
export async function catalogBodyDigest(body) {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',body)),byte=>byte.toString(16).padStart(2,'0')).join('');
}

const productLink=id=>'/products/'+id+'.html';
function renderCards(html,products,pattern) {
  const byId=new Map(products.map(p=>[p.id,p]));
  const newItems=new Set(byId.keys());
  const cards=[...html.matchAll(pattern)].filter(m=>/href="\/products\/[a-z0-9-]+\.html"/.test(m[0]));
  const last=cards.at(-1)?.index;
  return html.replace(pattern,(markup,offset)=>{
    const id=markup.match(/href="\/products\/([a-z0-9-]+)\.html"/)?.[1];
    if(!id) return markup;
    const p=byId.get(id);
    newItems.delete(id);
    const card=p?markup
      .replace(/<img[^>]+>/,image=>{
        const source=image.match(/\ssrc="([^"]+)"/)?.[1];
        return source&&source!==p.image?image.replace(/\s+srcset="[^"]*"/,'')
          .replace(/\ssrc="[^"]+"/,()=>` src="${escape(p.image)}"`):image;
      })
      .replace(/(<(?:h2|h3)[^>]*><a [^>]*>)[^<]+/,(_,start)=>start+escape(p.name))
      .replace(/(<(?:p class="collection-price"|span class="price")>)[0-9.]+/,(_,start)=>start+p.price):'';
    if(offset!==last) return card;
    return card+[...newItems].map(key=>{
      const item=byId.get(key),link=productLink(key);
      const kind=markup.includes('collection-card')?'collection-card':'product';
      return `<article class="${kind}"><a href="${link}"><img loading="lazy" width="${item.width}" height="${item.height}" src="${escape(item.image)}" alt="${escape(item.name)}"></a><h3><a href="${link}">${escape(item.name)}</a></h3><p>${item.price} جنيه</p></article>`;
    }).join('');
  });
}
export function renderCatalogCollection(html,products,category) {
  const items=products.filter(p=>p.category===category);
  return renderCards(html,items,/<article class="collection-card">[\s\S]*?<\/article>/g)
    .replace(/(<script type="application\/ld\+json">)([^<]+)(<\/script>)/,(_,start,raw,end)=>{
      const schema=JSON.parse(raw);
      schema.mainEntity.numberOfItems=items.length;
      schema.mainEntity.itemListElement=items.map((p,index)=>({'@type':'ListItem',position:index+1,
        url:'https://woodela.com'+productLink(p.id),name:p.name}));
      return start+jsonScript(schema)+end;
    });
}
export function renderCatalogSitemap(xml,products) {
  const urls=products.map(p=>`<url><loc>https://woodela.com${productLink(p.id)}</loc><image:image><image:loc>https://woodela.com${escape(p.image)}</image:loc></image:image></url>`).join('');
  return xml.replace(/<url><loc>https:\/\/woodela\.com\/products\/[^<]+<\/loc>[\s\S]*?<\/url>/g,'')
    .replace('</urlset>',()=>urls+'</urlset>');
}
