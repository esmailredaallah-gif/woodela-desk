import orders from './orders-qa.mjs';
import {storefrontFor} from './orders-production.mjs';
import reader from './owner-orders-reader.mjs';

const origin='https://woodela-qa.fluff-peanut.workers.dev';
const catalogStorefront=storefrontFor(null,origin);

export default {
  async fetch(request,env) {
    const url=new URL(request.url);
    if(url.origin!==origin) {
      if(url.origin==='http://127.0.0.1:4181') return orders.fetch(request,env);
      return new Response(null,{status:404});
    }
    if(['/catalog','/catalog-product','/catalog-image'].includes(url.pathname)) {
      return reader.fetch(request,{
        PRODUCTION_ORDERS:env.QA_D1,WOODELA_CATALOG_ADMIN:'enabled',
        OWNER_READER_PUBLIC_KEY:env.QA_CATALOG_PUBLIC_KEY,
      });
    }
    return catalogStorefront.fetch(request,{
      ASSETS:env.ASSETS,PRODUCTION_ORDERS:env.QA_D1,WOODELA_SHARED_CATALOG:'enabled',
      PRODUCTION_TURNSTILE_SITE_KEY:env.QA_TURNSTILE_SITE_KEY,
      PRODUCTION_TURNSTILE_SECRET:env.QA_TURNSTILE_SECRET,
      PRODUCTION_ORDERS_ADMIN_TOKEN:env.QA_ORDERS_ADMIN_TOKEN,
    });
  },
};
