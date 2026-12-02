import orders from './orders-qa.mjs';
import {catalogImage,managedImage,readSharedCatalog,renderSharedCatalog,renderCatalogDetail,renderCatalogCollection,renderCatalogSitemap} from './shared-catalog.mjs';

import {readStoreDesign,renderStoreDesign,designPage,designSitemap} from './store-design.mjs';

const official = 'https://woodela.com';
const preview = 'https://woodela-production.fluff-peanut.workers.dev';

export function storefrontFor(official,preview) {
return {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (![official, preview].includes(url.origin)) return new Response(null, { status: 404 });
    if (url.pathname === '/robots.txt' && ['GET','HEAD'].includes(request.method) && url.origin === official) {
      return new Response(request.method === 'HEAD' ? null :
        'User-agent: *\nAllow: /\nDisallow: /qa-admin/\nSitemap: https://woodela.com/sitemap.xml\n',
        { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
    }
    const designEnabled=env.WOODELA_STORE_DESIGN==='enabled' && ['GET','HEAD'].includes(request.method);
    if(designEnabled&&url.pathname==='/__design-base'&&request.method==='GET'){
      const source=await env.ASSETS.fetch(new Request(url.origin+'/index.html'));
      if(!source.ok) return new Response(null,{status:503});
      let html=await source.text();
      if(env.WOODELA_SHARED_CATALOG==='enabled') html=renderSharedCatalog(html,(await readSharedCatalog(env.PRODUCTION_ORDERS)).products);
      return new Response(html,{headers:{'Content-Type':'text/plain; charset=utf-8','X-Content-Type-Options':'nosniff',
        'X-Robots-Tag':'noindex, nofollow','Cache-Control':'no-store'}});
    }
    const customPage=/^\/pages\/([a-z0-9][a-z0-9-]{0,39})$/.exec(url.pathname);
    if(designEnabled&&customPage){
      const document=designPage(await readStoreDesign(env.PRODUCTION_ORDERS),customPage[1]);
      return new Response(request.method==='HEAD'?null:document,{status:document?200:404,headers:{
        'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store',
        ...(url.origin===preview?{'X-Robots-Tag':'noindex, nofollow'}:{})}});
    }
    if(env.WOODELA_SHARED_CATALOG==='enabled' && ['GET','HEAD'].includes(request.method)) {
      if(managedImage.test(url.pathname)) return catalogImage(env.PRODUCTION_ORDERS,url.pathname,request.method==='HEAD');
      const match=/^\/products\/([a-z0-9-]+)\.html$/.exec(url.pathname);
      const category={'/wooden-trays.html':'صواني','/wooden-snack-boxes.html':'تسالي'}[url.pathname];
      const sitemap=url.pathname==='/sitemap.xml';
      if(match||category||sitemap) {
        const [{products},source]=await Promise.all([readSharedCatalog(env.PRODUCTION_ORDERS),
          env.ASSETS.fetch(new Request(url,{method:'GET'}))]);
        if(!source.ok&&(!match||source.status!==404)) return new Response(null,{status:503});
        const raw=source.ok?await source.text():null;
        const item=match?products.find(product=>product.id===match[1]):null;
        if(match&&!item) return new Response(null,{status:404,headers:{'Cache-Control':'no-store'}});
        let document=match?renderCatalogDetail(raw,item):sitemap?renderCatalogSitemap(raw,products):renderCatalogCollection(raw,products,category);
        if(designEnabled){
          const design=await readStoreDesign(env.PRODUCTION_ORDERS);
          document=sitemap?designSitemap(document,design):renderStoreDesign(document,design);
        }
        return new Response(request.method==='HEAD'?null:document,{headers:{
          'Content-Type':(sitemap?'application/xml':'text/html')+'; charset=utf-8',
          'Cache-Control':'no-store',...(url.origin===preview?{'X-Robots-Tag':'noindex, nofollow'}:{})}});
      }
    }
    const internal = {
      ASSETS: env.ASSETS,
      QA_D1: env.PRODUCTION_ORDERS,
      QA_SHARED_CATALOG: env.WOODELA_SHARED_CATALOG==='enabled',
      QA_ORDER_SNAPSHOTS:env.WOODELA_ORDER_SNAPSHOTS==='enabled',
      QA_STORE_DESIGN:env.WOODELA_STORE_DESIGN==='enabled'&&env.WOODELA_SHARED_CATALOG==='enabled',
      QA_ORIGIN: url.origin,
      QA_TURNSTILE_SITE_KEY: env.PRODUCTION_TURNSTILE_SITE_KEY,
      QA_TURNSTILE_SECRET: env.PRODUCTION_TURNSTILE_SECRET,
      QA_ORDERS_ADMIN_TOKEN: env.PRODUCTION_ORDERS_ADMIN_TOKEN,
    };
    let response = await orders.fetch(request, internal);
    const service = url.pathname === '/qa-orders' || url.pathname.startsWith('/qa-admin/');
    if (response.status === 404 && !service && ['GET','HEAD'].includes(request.method)) {
      response = await env.ASSETS.fetch(request);
    }
    if(designEnabled && url.pathname==='/' && request.method==='GET' && response.ok){
      const design=await readStoreDesign(env.PRODUCTION_ORDERS);
      if(Object.keys(design).length){
        const body=renderStoreDesign(await response.text(),design,{home:true});
        const headers=new Headers(response.headers);
        headers.delete('Content-Length');
        headers.delete('ETag');
        headers.set('Cache-Control','no-store');
        response=new Response(body,{status:response.status,headers});
      }
    }
    if (url.origin === official && !service && response.ok) {
      const live = new Response(response.body, response);
      live.headers.delete('X-Robots-Tag');
      return live;
    }
    if (url.origin === preview) {
      const unindexed = new Response(response.body, response);
      unindexed.headers.set('X-Robots-Tag', 'noindex, nofollow');
      return unindexed;
    }
    return response;
  },
};
}
export default storefrontFor(official,preview);
