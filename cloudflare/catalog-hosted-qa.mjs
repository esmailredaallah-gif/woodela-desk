import {previewDocument} from './store-design.mjs';
import orders,{QaOrders} from './orders-qa.mjs';
import {storefrontFor} from './orders-production.mjs';
import reader,{authorized} from './owner-orders-reader.mjs';

const origin='https://woodela-qa.fluff-peanut.workers.dev';
const catalogStorefront=storefrontFor(null,origin);
const temporaryPublicKey='MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEA3hAxHM7e4LBSpMxtxd/PTOND46WUxhqsHtPXsXGnH8DLS341X9MIBhx13Re39mLrf4xbxTuB4gM6086wAOrSwFwzY2fOKTOrFqMbRzbGud40uaTGeq3D3gA8VKVfeJYMGcY43hgb2h3A2shUX8FyyJvD3+GCLd4PqaKGxyC9D+O0G0kAWoCLATGQA+8TWgxP7BWSfMt3iqWBBbl/ivmHhAOhML2IoNzsR/micJh+LXghDT0C7sTyOW377FyxXsbVrKNEc+QRG0bj9IofbMAm3SwKcGHYLaQ7pdvwL8WXC7b1dJuwQ6/l651LomcnowGbwVEjB667roMPaWCo1oZZBQIDAQAB';
const temporaryKeyExpires=1796200766;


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
        }]}),expected_total:url.searchParams.get('total')??'',coupon_code:url.searchParams.get('coupon')??''});
        const checkout=new QaOrders(null,{QA_SHARED_CATALOG:true,QA_STORE_DESIGN:true,QA_D1:env.QA_D1});
        const {quote}=await checkout.quote(data);
        return Response.json({subtotal:quote[1],shipping:quote[2],total:quote[3]},{headers});
      } catch {return new Response(null,{status:422,headers});}
    }
    const storefrontEnv={
      ASSETS:env.ASSETS,PRODUCTION_ORDERS:env.QA_D1,WOODELA_SHARED_CATALOG:'enabled',WOODELA_STORE_DESIGN:'enabled',
      PRODUCTION_TURNSTILE_SITE_KEY:env.QA_TURNSTILE_SITE_KEY,
      PRODUCTION_TURNSTILE_SECRET:env.QA_TURNSTILE_SECRET,
      PRODUCTION_ORDERS_ADMIN_TOKEN:env.QA_ORDERS_ADMIN_TOKEN,
    };
    if(url.pathname==='/__design-demo'&&request.method==='GET'){
      const source=await catalogStorefront.fetch(new Request(origin+'/__design-base'),storefrontEnv);
      if(!source.ok) return source;
      const example={headline:'اختيارات خشبية لبيتك من WOODELA',intro:'مثال لمعاينة العنوان والألوان قبل النشر.',
        banner:'معاينة تجريبية · التسوق من الموقع الرسمي',accent:'#634333',background:'#fff8ed',
        shippingPolicy:'يمكن عرض سياسة الشحن أسفل صفحة المتجر.'};
      return new Response(previewDocument(await source.text(),example,origin),{headers:{
        'Content-Type':'text/html; charset=utf-8','X-Robots-Tag':'noindex, nofollow','Cache-Control':'no-store',
        'Content-Security-Policy':"default-src 'none'; style-src 'self' 'unsafe-inline'; img-src 'self'; font-src 'self'; form-action 'none'; base-uri 'self'; frame-ancestors 'none'"}});
    }
    if(/^\/design(?:-(?:save|publish|rollback|preview))?$/.test(url.pathname)||
       ['/catalog','/catalog-product','/catalog-image'].includes(url.pathname)) {
      return reader.fetch(request,{
        PRODUCTION_ORDERS:env.QA_D1,WOODELA_CATALOG_ADMIN:'enabled',WOODELA_DESIGN_ADMIN:'enabled',
        OWNER_READER_PUBLIC_KEY:key,DESIGN_PREVIEW_ORIGIN:origin,
        DESIGN_PREVIEW_SOURCE:()=>catalogStorefront.fetch(new Request(origin+'/__design-base'),storefrontEnv),
      });
    }
    return catalogStorefront.fetch(request,storefrontEnv);
  },
};
