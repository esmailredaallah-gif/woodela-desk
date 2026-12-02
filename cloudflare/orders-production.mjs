import orders from './orders-qa.mjs';
import {catalogImage,managedImage,readSharedCatalog,renderCatalogDetail,renderCatalogCollection,renderCatalogSitemap} from './shared-catalog.mjs';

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
        const document=match?renderCatalogDetail(raw,item):sitemap?renderCatalogSitemap(raw,products):renderCatalogCollection(raw,products,category);
        return new Response(request.method==='HEAD'?null:document,{headers:{
          'Content-Type':(sitemap?'application/xml':'text/html')+'; charset=utf-8',
          'Cache-Control':'no-store',...(url.origin===preview?{'X-Robots-Tag':'noindex, nofollow'}:{})}});
      }
    }
    const internal = {
      ASSETS: env.ASSETS,
      QA_D1: env.PRODUCTION_ORDERS,
      QA_SHARED_CATALOG: env.WOODELA_SHARED_CATALOG==='enabled',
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
