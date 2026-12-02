import orders from './orders-qa.mjs';

const official = 'https://woodela.com';
const preview = 'https://woodela-production.fluff-peanut.workers.dev';

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (![official, preview].includes(url.origin)) return new Response(null, { status: 404 });
    if (url.pathname === '/robots.txt' && ['GET','HEAD'].includes(request.method) && url.origin === official) {
      return new Response(request.method === 'HEAD' ? null :
        'User-agent: *\nAllow: /\nDisallow: /qa-admin/\nSitemap: https://woodela.com/sitemap.xml\n',
        { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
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
