import {managedImage} from './shared-catalog.mjs';

export const storefront='https://woodela.com';
const limits={headline:110,intro:380,banner:190,seoTitle:70,seoDescription:165,shippingPolicy:650};
const colors=['accent','background'];
const socialHosts={facebook:['www.facebook.com','facebook.com'],instagram:['www.instagram.com','instagram.com'],tiktok:['www.tiktok.com','tiktok.com']};
const fontChoices={system:'system-ui,sans-serif',arial:'Arial,sans-serif',tahoma:'Tahoma,sans-serif'};
const escape=value=>String(value).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;');
const safeText=(value,max)=>typeof value==='string'&&value.length<=max&&!/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value);
const pageSlug=/^[a-z0-9][a-z0-9-]{0,39}$/;

export async function validateDesign(db,input) {
  if(!input||typeof input!=='object'||Array.isArray(input)) throw new TypeError('Invalid design document');
  const design={};
  for(const [name,max] of Object.entries(limits)){
    if(input[name]==null||input[name]==='') continue;
    if(!safeText(input[name],max)) throw new TypeError('Invalid text');
    design[name]=input[name].trim();
  }
  for(const name of colors) {
    if(!input[name]) continue;
    if(typeof input[name]!=='string'||!/^#[a-fA-F0-9]{6}$/.test(input[name])) throw new TypeError('Invalid color');
    design[name]=input[name];
  }
  if(input.font) {
    if(!Object.hasOwn(fontChoices,input.font)) throw new TypeError('Invalid font');
    design.font=input.font;
  }
  for(const name of ['logo','bannerImage']){
    if(!input[name]) continue;
    if(typeof input[name]!=='string'||!managedImage.test(input[name])||
      !await db.prepare('SELECT 1 FROM storefront_catalog_images WHERE path=?').bind(input[name]).first()) throw new TypeError('Invalid image');
    design[name]=input[name];
  }
  for(const [key,hosts] of Object.entries(socialHosts)) {
    if(!input[key]) continue;
    if(typeof input[key]!=='string'||input[key].length>250) throw new TypeError('Invalid social link');
    let url;
    try { url=new URL(input[key]); } catch { throw new TypeError('Invalid social link'); }
    if(url.protocol!=='https:'||!hosts.includes(url.hostname)||url.username||url.password||url.port||url.pathname==='/')
      throw new TypeError('Invalid social link');
    design[key]=url.href;
  }
  for(const [key,max] of [['shippingFee',10000],['freeShippingFrom',1000000]]){
    if(input[key]==null||input[key]==='') continue;
    if(!Number.isSafeInteger(input[key])||input[key]<0||input[key]>max) throw new TypeError('Invalid shipping amount');
    design[key]=input[key];
  }
  if(input.coupon!=null){
    if(!/^[A-Z0-9-]{3,20}$/.test(input.coupon.code??'')||!Number.isSafeInteger(input.coupon.discount)||
      input.coupon.discount<1||input.coupon.discount>10000) throw new TypeError('Invalid public coupon');
    design.coupon={code:input.coupon.code,discount:input.coupon.discount};
  }
  if(input.sections!=null){
    if(!Array.isArray(input.sections)||input.sections.length>2||new Set(input.sections).size!==input.sections.length||
      input.sections.some(section=>!['ideas','shipping'].includes(section))) throw new TypeError('Invalid sections');
    design.sections=input.sections;
  }
  if(input.pages!=null) {
    if(!Array.isArray(input.pages)||input.pages.length>5) throw new TypeError('Invalid pages');
    const slugs=new Set();
    design.pages=input.pages.map(page=>{
      if(!page||typeof page.slug!=='string'||!pageSlug.test(page.slug)||slugs.has(page.slug)||!safeText(page.title,70)||
        !safeText(page.body,1800)||!page.title.trim()||!page.body.trim()) throw new TypeError('Invalid page');
      slugs.add(page.slug);
      return {slug:page.slug,title:page.title.trim(),body:page.body.trim()};
    });
  }
  return design;
}

export async function readStoreDesign(db,admin=false){
  const row=await db.prepare(admin?'SELECT revision,release,draft,published FROM store_design WHERE singleton=1':
    'SELECT published FROM store_design WHERE singleton=1').first();
  if(!row) throw new Error('Store design state is missing');
  if(!admin) return JSON.parse(row.published);
  const history=await db.prepare('SELECT release,created_at AS createdAt FROM store_design_history ORDER BY release DESC LIMIT 30').all();
  return {revision:row.revision,release:row.release,draft:JSON.parse(row.draft),published:JSON.parse(row.published),history:history.results};
}

export async function changeStoreDesign(db,action,input){
  const {revision}=input??{};
  if(!Number.isSafeInteger(revision)||revision<0) throw new TypeError('Invalid revision');
  let request;
  if(action==='save'){
    const design=await validateDesign(db,input.design);
    request=db.prepare('UPDATE store_design SET draft=?,revision=revision+1 WHERE singleton=1 AND revision=? RETURNING revision')
      .bind(JSON.stringify(design),revision);
  } else if(action==='publish'){
    request=db.prepare('UPDATE store_design SET published=draft,release=release+1,revision=revision+1 WHERE singleton=1 AND revision=? RETURNING revision')
      .bind(revision);
  } else if(action==='rollback'){
    if(!Number.isSafeInteger(input.release)||input.release<0) throw new TypeError('Invalid release');
    request=db.prepare(`UPDATE store_design SET published=(SELECT document FROM store_design_history WHERE release=?),
       release=release+1,revision=revision+1 WHERE singleton=1 AND revision=?
       AND EXISTS(SELECT 1 FROM store_design_history WHERE release=?) RETURNING revision`).bind(input.release,revision,input.release);
  } else throw new TypeError('Invalid change');
  return (await request.first())!=null;
}

export function checkoutDesign(design={}){
  return {fee:design.shippingFee??60,freeFrom:design.freeShippingFrom??1000,coupon:design.coupon??null};
}

const paragraphs=text=>escape(text).split(/\n+/).map(line=>`<p>${line}</p>`).join('');
const pageLinks=design=>(design.pages??[]).map(page=>`<a href="/pages/${page.slug}">${escape(page.title)}</a>`).join(' · ');
function updateSocialLinks(html,design){
  return html.replace(/<a\b[^>]*href="https:\/\/[^"]+"[^>]*>[\s\S]*?<\/a>/g,anchor=>{
    const href=anchor.match(/href="([^"]+)"/)?.[1];
    if(!href) return anchor;
    const original=new URL(href);
    const network=Object.keys(socialHosts).find(key=>socialHosts[key].includes(original.hostname));
    if(!network||!design[network]) return anchor;
    const replacement=new URL(design[network]);
    const handle=replacement.pathname.split('/').filter(Boolean).at(-1);
    return anchor.replace(/href="[^"]+"/,()=>`href="${escape(replacement.href)}"`)
      .replace(/(<small\b[^>]*>)[^<]*(<\/small>)/,(_,start,end)=>start+escape(handle)+end);
  });
}
function theme(design){
  const rules=[];
  if(design.accent) rules.push(`:root{--action:${design.accent};--action-focus:${design.accent};--action-dark:${design.accent}}.topnav{background:${design.accent}!important}`);
  if(design.background) rules.push(`:root{--canvas:${design.background};--parchment:${design.background}}body{background:${design.background}}`);
  if(design.font) rules.push(`body,button,input,select,textarea{font-family:${fontChoices[design.font]}}`);
  return rules.length?`<style>${rules.join('')}</style>`:'';
}
const replaceTag=(html,pattern,value)=>value?html.replace(pattern,(_all,start,end)=>start+escape(value)+end):html;
export function renderStoreDesign(html,design,{home=false}={}){
  if(!Object.keys(design).length) return html;
  html=html.replace('</head>',()=>theme(design)+'</head>');
  if(design.logo) html=html.replace(/(<a [^>]*class="brand"[^>]*>)WOODELA(<\/a>)/i,
    (_,start,end)=>start+`<img src="${design.logo}" alt="WOODELA" width="120" height="32" style="object-fit:contain">`+end);
  const {fee,freeFrom,coupon}=checkoutDesign(design);
  if(fee!==60||freeFrom!==1000) {
    html=html.replace(/(الشحن[^<.]{0,70})(?:60)(?= جنيه)/g,(_m,start)=>start+fee)
      .replace(/((?:الشحن[^<.]{0,110}|مجاني من |يبلغ ))1000(?= جنيه)/g,(_m,start)=>start+freeFrom);
    html=html.replace(/(<div class="offer" id="shipping">)[\s\S]*?(<\/div>)/,(_,start,end)=>
      start+`الدفع عند الاستلام · الشحن <strong>${fee} جنيه</strong> ومجاني من <strong>${freeFrom} جنيه</strong>`+end);
  }
  if(!home) return html;
  if(fee!==60||freeFrom!==1000||coupon) {
    html=html.replace('const SHIPPING_FEE=60;',()=>`const SHIPPING_FEE=${fee};`)
      .replace('const FREE_SHIPPING_FROM=1000;',()=>`const FREE_SHIPPING_FROM=${freeFrom};`)
      .replace('const STORE_COUPON=null;',()=>`const STORE_COUPON=${JSON.stringify(coupon)};`);
  }
  html=replaceTag(html,/(<title>)[^<]*(<\/title>)/,design.seoTitle);
  html=replaceTag(html,/(<meta content=")[^"]*(" name="description"[^>]*>)/,design.seoDescription);
  html=replaceTag(html,/(<meta content=")[^"]*(" property="og:title"[^>]*>)/,design.seoTitle);
  html=replaceTag(html,/(<meta content=")[^"]*(" property="og:description"[^>]*>)/,design.seoDescription);
  html=replaceTag(html,/(<meta name="description" content=")[^"]*(")/,design.seoDescription);
  html=replaceTag(html,/(<meta property="og:title" content=")[^"]*(")/,design.seoTitle);
  html=replaceTag(html,/(<meta property="og:description" content=")[^"]*(")/,design.seoDescription);
  html=replaceTag(html,/(<h1\b[^>]*id="heroTitle"[^>]*>)[\s\S]*?(<\/h1>)/,design.headline);
  if(design.intro) html=html.replace(/(<h1\b[^>]*id="heroTitle"[^>]*>[\s\S]*?<\/h1>)/,
    (_,tag)=>tag+`<p class="featured-intro">${escape(design.intro)}</p>`);
  if(design.banner||design.bannerImage) {
    const image=design.bannerImage?`<img src="${design.bannerImage}" alt="" width="480" height="180" style="width:min(100%,480px);height:auto;vertical-align:middle">`:'';
    const note=design.banner?`<span>${escape(design.banner)}</span>`:'';
    html=html.replace(/(<div class="offer" id="shipping">)/,(_,tag)=>`<aside class="offer" aria-label="إعلان المتجر">${image}${note}</aside>`+tag);
  }
  if(design.sections) {
    if(!design.sections.includes('ideas')) html=html.replace('<section class="warm-life"','<section hidden class="warm-life"');
    if(!design.sections.includes('shipping')) html=html.replace(/<div class="offer" id="shipping">[\s\S]*?<\/div>/,match=>match.replace('<div ','<div hidden '));
  }
  html=updateSocialLinks(html,design);
  if(design.seoDescription||Object.keys(socialHosts).some(network=>design[network])){
    html=html.replace(/(<script type="application\/ld\+json">)([^<]+)(<\/script>)/,(_,start,raw,end)=>{
      const schema=JSON.parse(raw);
      if(schema['@type']!=='Store') return start+raw+end;
      if(design.seoDescription) schema.description=design.seoDescription;
      schema.sameAs=schema.sameAs?.map(link=>{
        const host=new URL(link).hostname;
        const network=Object.keys(socialHosts).find(key=>socialHosts[key].includes(host));
        return design[network]??link;
      });
      return start+JSON.stringify(schema).replaceAll('<','\\u003c')+end;
    });
  }
  const links=pageLinks(design);
  if(design.shippingPolicy||links) html=html.replace('</footer>',()=>`
    ${design.shippingPolicy?`<section><h2>سياسة الشحن</h2>${paragraphs(design.shippingPolicy)}</section>`:''}
    ${links?`<nav aria-label="روابط المتجر">${links}</nav>`:''}</footer>`);
  return html;
}
export function designPage(design,slug){
  const page=design.pages?.find(item=>item.slug===slug);
  if(!page) return null;
  return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1"><title>${escape(page.title)} | WOODELA</title>
  <link rel="canonical" href="${storefront}/pages/${page.slug}"><link rel="stylesheet" href="/assets/product.css">${theme(design)}</head>
  <body><main style="max-width:760px;margin:2rem auto;padding:1rem"><a href="/">WOODELA</a><h1>${escape(page.title)}</h1>
  ${paragraphs(page.body)}</main></body></html>`;
}
export function designSitemap(xml,design){
  if(!design.pages?.length) return xml;
  return xml.replace('</urlset>',()=>design.pages.map(page=>`<url><loc>${storefront}/pages/${page.slug}</loc></url>`).join('')+'</urlset>');
}

export function previewDocument(html,design,origin=storefront){
  const rendered=renderStoreDesign(html,design,{home:true}).replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,'')
    .replace(/(<a\b[^>]*?)\s+href=("[^"]*"|'[^']*')/gi,'$1');
  return rendered.replace(/<head>/i,`<head><base href="${origin}/"><meta name="robots" content="noindex, nofollow">`);
}
