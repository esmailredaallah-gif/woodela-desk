import orders,{QaOrders} from './orders-qa.mjs';
import {storefrontFor} from './orders-production.mjs';
import reader,{authorized} from './owner-orders-reader.mjs';

const origin='https://woodela-qa.fluff-peanut.workers.dev';
const catalogStorefront=storefrontFor(null,origin);
const temporaryPublicKey='MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAziJjrWJVpdrru6YHTOnYryRlTkWH9yqSAFDexV6R11ewbrpqYI1a/XGs2NqIWCrZEPPXJK+BCwpSZSt1NM2RoDsPPgKHoAmW0nNMbBFbBR89c2+s1jsjJtuT4oTgliG0ghXpvQ7F8yB/MHQwrAYVp0gYcajNZSv7yJm5UUbM9frLao8s57RYxaLYGgGjvfbO3+3d5+w0w3Jqb8ghHqBpsOoo4Vsqs2v7RYQ1FeFJo1eoZ/eC7eMSo8gOKz3Mu/rb5ZSk5cVSrG1VPIZrXUyLEiSUQ0krhnDv7l8asyRBjVBkJjIvPabvHyujlEUc1ke/csxd26XyKOAyiYHaZEL+LwIDAQAB';
const temporaryKeyExpires=1796195924;


export default {
  async fetch(request,env) {
    const url=new URL(request.url);
    if(url.origin!==origin) {
      if(url.origin==='http://127.0.0.1:4181') return orders.fetch(request,env);
      return new Response(null,{status:404});
    }
    const key=Date.now()/1000<temporaryKeyExpires?temporaryPublicKey:undefined;
    if(url.pathname==='/catalog-quote') {
      const headers={'Cache-Control':'no-store','X-Robots-Tag':'noindex'};
      if(request.method!=='GET'||!await authorized(request,url,{OWNER_READER_PUBLIC_KEY:key}))
        return new Response(null,{status:403,headers});
      try {
        const data=new URLSearchParams({items:JSON.stringify({lines:[{
          sku:url.searchParams.get('sku'),qty:Number(url.searchParams.get('qty')),
        }]}),expected_total:url.searchParams.get('total')??''});
        const checkout=new QaOrders(null,{QA_SHARED_CATALOG:true,QA_D1:env.QA_D1});
        const {quote}=await checkout.quote(data);
        return Response.json({subtotal:quote[1],shipping:quote[2],total:quote[3]},{headers});
      } catch {return new Response(null,{status:422,headers});}
    }
    if(['/catalog','/catalog-product','/catalog-image'].includes(url.pathname)) {
      return reader.fetch(request,{
        PRODUCTION_ORDERS:env.QA_D1,WOODELA_CATALOG_ADMIN:'enabled',
        OWNER_READER_PUBLIC_KEY:key,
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
