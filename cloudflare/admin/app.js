const $ = id => document.getElementById(id);
const labels = {new:'جديد',confirmed:'مؤكد',shipped:'تم الشحن',delivered:'تم التسليم',cancelled:'ملغي'};
const format = new Intl.NumberFormat('ar-EG',{maximumFractionDigits:2});
const currency = value => format.format(value) + ' ج.م';
const dateFormat = new Intl.DateTimeFormat('ar-EG',{timeZone:'Africa/Cairo',dateStyle:'medium',timeStyle:'short'});
const h = value => String(value ?? '').replace(/[&<>"']/g, symbol => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[symbol]));
const input = (label,name,value='',type='text',extra='') => `<label>${label}<input name="${name}" type="${type}" value="${h(value)}" ${extra}></label>`;
const check = (label,name,active) => `<label class="inline"><input type="checkbox" name="${name}" ${active?'checked':''}> ${label}</label>`;
const options = (values,current) => values.map(([value,label])=>`<option value="${h(value)}" ${String(value)===current?'selected':''}>${h(label)}</option>`).join('');
const select = (label,name,values,current='') => `<label>${label}<select name="${name}">${options(values,current)}</select></label>`;
const table = (headers,rows) => `<div class="table-wrap"><table><thead><tr>${headers.map(v=>`<th scope="col">${v}</th>`).join('')}</tr></thead><tbody>${rows.join('') || `<tr><td colspan="${headers.length}">لا توجد نتائج.</td></tr>`}</tbody></table></div>`;
const row = cells => `<tr>${cells.map(v=>`<td>${v}</td>`).join('')}</tr>`;
const heading = (title,copy) => `<h1>${title}</h1><p>${copy}</p>`;
const view = $('view');
let page='report', generation=0, toastTimer;
let orderFilters={q:'',status:'',type:''}, cursors=[null];
let reportFilters={period:'month',date:''};

function notify(message) {
  $('message').textContent=message;
  $('message').hidden=false;
  clearTimeout(toastTimer);
  toastTimer=setTimeout(()=>$('message').hidden=true,5000);
}
function signedIn(active) {
  $('login').hidden=active;
  $('dashboard').hidden=!active;
  $('logout').hidden=!active;
  if (!active && $('editor').open) $('editor').close();
}
async function api(route,data,downloadName) {
  const response=await fetch('/api/'+route,data===undefined?{}:{
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data),
  });
  if (!response.ok) {
    if (response.status===401 && route!=='login') signedIn(false);
    throw new Error((await response.json()).error || 'تعذر إكمال العملية.');
  }
  if (!downloadName) return response.json();
  const blob=URL.createObjectURL(await response.blob());
  const anchor=document.createElement('a');
  anchor.href=blob; anchor.download=downloadName; anchor.click();
  setTimeout(()=>URL.revokeObjectURL(blob),1000);
}
const run = work => Promise.resolve().then(work).catch(error=>notify(error.message));
const button = (id,work) => { $(id).onclick=()=>run(work); };
function submit(form,work) {
  form.onsubmit=event=>{
    event.preventDefault();
    const trigger=event.submitter;
    if (trigger) trigger.disabled=true;
    run(()=>work(new FormData(form))).finally(()=>{if (trigger) trigger.disabled=false;});
  };
}
function modal(title,fields,save) {
  $('fields').innerHTML=`<h2>${title}</h2>${fields}`;
  submit($('edit-form'),async data=>{
    await save(data);
    $('editor').close();
    notify('تم الحفظ.');
    await render();
  });
  $('editor').showModal();
}
async function upload(file,current) {
  if (!file?.size) return current;
  if (file.size>380000) throw new Error('اختر صورة أقل من 380 كيلوبايت.');
  const content=await new Promise((resolve,reject)=>{
    const reader=new FileReader();
    reader.onload=()=>resolve(reader.result.split(',')[1]);
    reader.onerror=reject;
    reader.readAsDataURL(file);
  });
  return (await api('media',{mime:file.type,data:content})).url;
}
const uploadField = (label,name) => input(label,name,'','file','accept="image/jpeg,image/png,image/webp"');
function productEditor(p,categories) {
  const fresh=!p;
  p ||= {id:'',name:'',category:categories[0] || '',description:'',price:0,discount:0,stock:null,hidden:false,image:''};
  modal(fresh?'إضافة منتج':'تعديل المنتج',`<div class="grid">
    ${input('رمز المنتج','id',p.id,'text',fresh?'required pattern="[a-z0-9][a-z0-9\\-]{0,63}" dir="ltr"':'readonly')}
    ${input('اسم المنتج','name',p.name,'text','required maxlength="120"')}
    ${select('التصنيف','category',categories.map(c=>[c,c]),p.category)}
    ${input('السعر بالجنيه','price',p.price,'number','required min="0" max="1000000"')}
    ${input('الخصم %','discount',p.discount,'number','required min="0" max="90"')}
    ${input('المخزون بالقطعة','stock',p.stock,'number','min="0" max="1000000" placeholder="غير محدد"')}
    <label class="wide">الوصف<textarea name="description" rows="3" maxlength="1200">${h(p.description)}</textarea></label>
    ${uploadField('صورة المنتج','image')}${check('إخفاء المنتج','hidden',p.hidden)}</div>`,async data=>{
    const fields=Object.fromEntries(data);
    await api('product',{...fields,create:fresh,price:Number(fields.price),discount:Number(fields.discount),
      stock:fields.stock===''?null:Number(fields.stock),hidden:data.has('hidden'),image:await upload(fields.image,p.image)});
  });
}
function catalogView({products,categories}) {
  view.innerHTML=heading('المنتجات والمخزون','إدارة الكتالوج والأسعار والخصومات والصور.')+
    `<div class="toolbar"><div class="actions"><button id="add-product" class="primary">إضافة منتج</button><button id="categories">إدارة التصنيفات</button></div><label>بحث في المنتجات<input id="products-search" type="search" placeholder="اسم المنتج أو الرمز"></label></div><section class="panel" id="product-list"></section>`;
  const fill = query=>{
    const matching=products.filter(p=>[p.name,p.id,p.category].some(value=>value.toLowerCase().includes(query.toLowerCase())));
    $('product-list').innerHTML=table(['المنتج','التصنيف','السعر','المخزون','الظهور','الإجراءات'],matching.map(p=>`<tr>
      <td class="product">${p.image?`<img src="${h(p.image)}" alt="" loading="lazy">`:''}<span>${h(p.name)}<br><small class="muted" dir="ltr">${h(p.id)}</small></span></td>
      <td>${h(p.category)}</td><td>${currency(p.price*(100-p.discount)/100)}${p.discount?`<br><small>خصم ${format.format(p.discount)}٪</small>`:''}</td>
      <td>${p.stock===null?'غير محدد':format.format(p.stock)}</td><td><span class="pill ${p.hidden?'':'good'}">${p.hidden?'مخفي':'ظاهر'}</span></td>
      <td><div class="actions"><button data-edit="${h(p.id)}">تعديل</button><button class="danger" data-delete="${h(p.id)}">حذف</button></div></td></tr>`));
    $('product-list').querySelectorAll('[data-edit]').forEach(el=>el.onclick=()=>productEditor(products.find(p=>p.id===el.dataset.edit),categories));
    $('product-list').querySelectorAll('[data-delete]').forEach(el=>el.onclick=()=>modal('حذف المنتج',`<p>تأكيد حذف ${h(products.find(p=>p.id===el.dataset.delete).name)} من كتالوج المعاينة.</p>`,()=>api('product',{id:el.dataset.delete,remove:true})));
  };
  fill('');
  $('products-search').oninput=event=>fill(event.target.value.trim());
  button('add-product',()=>productEditor(null,categories));
  button('categories',()=>modal('إدارة التصنيفات',`<div class="stack">
    ${select('الإجراء','mode',[['add','إضافة تصنيف'],['remove','حذف تصنيف']])}
    ${input('اسم التصنيف','name','','text','required maxlength="60" list="category-names"')}
    <datalist id="category-names">${options(categories.map(c=>[c,c]),'')}</datalist>
    <p>لتغيير تصنيف منتج، اختر التصنيف الجديد في شاشة تعديل المنتج.</p></div>`,data=>api('category',{name:data.get('name'),remove:data.get('mode')==='remove'})));
}
const orderParams = () => new URLSearchParams({...orderFilters,...(cursors.at(-1)?{before:cursors.at(-1)}:{})});
function orderEditor(order,products) {
  const lookup = new Map(products.map(p=>[p.id,p.name]));
  modal('الطلب '+h(order.number),`<div class="panel">
    <p><strong>${h(order.name)}</strong> · <bdi>${h(order.mobile)}</bdi></p>
    <p>${h([order.governorate,order.city,order.address].filter(Boolean).join('، '))}</p>
    ${order.notes?`<p>${h(order.notes)}</p>`:''}
    <ul>${Object.entries(order.items).map(([id,qty])=>`<li>${h(lookup.get(id)||id)} × ${format.format(qty)}</li>`).join('')}</ul>
    <p>المنتجات ${currency(order.subtotal)} · الشحن ${currency(order.shipping)} · الإجمالي ${currency(order.total)}</p>
    </div><div class="grid">${select('حالة الطلب','status',Object.entries(labels),order.status)}
    ${input('رقم التتبع أو اسم شركة الشحن','tracking',order.tracking,'text','maxlength="180"')}
    ${check('طلب تجريبي','isTest',order.isTest)}</div>`,data=>api('order',{
      seq:order.seq,status:data.get('status'),tracking:data.get('tracking'),isTest:data.has('isTest'),
    }));
}
function ordersView({orders,next},products) {
  view.innerHTML=heading('الطلبات والشحن','ابحث عن الطلبات وراجع بيانات التوصيل وحدّث حالة الشحن.')+
    `<div class="toolbar"><form id="order-filters">
    ${input('بحث','q',orderFilters.q,'search','placeholder="رقم الطلب أو اسم العميل"')}
    ${select('الحالة','status',[['','الكل'],...Object.entries(labels)],orderFilters.status)}
    ${select('نوع الطلب','type',[['','الكل'],['0','غير تجريبي'],['1','تجريبي']],orderFilters.type)}
    <button class="primary">تصفية</button></form><button id="export">تصدير CSV</button></div>
    <section class="panel">${table(['رقم الطلب','العميل','التاريخ','الحالة','النوع','الإجمالي',''],orders.map(o=>row([
      `<bdi>${h(o.number)}</bdi>`,h(o.name),dateFormat.format(new Date(o.created_at)),h(labels[o.status]),
      `<span class="pill ${o.isTest?'test':''}">${o.isTest?'تجريبي':'غير تجريبي'}</span>`,currency(o.total),
      `<button data-order="${o.seq}">التفاصيل</button>`,
    ])))}</section><div class="actions"><button id="prev" ${cursors.length===1?'disabled':''}>السابق</button><button id="next" ${next?'':'disabled'}>التالي</button></div>`;
  submit($('order-filters'),data=>{orderFilters=Object.fromEntries(data);cursors=[null];return render();});
  button('export',()=>api('orders.csv?'+new URLSearchParams(orderFilters),undefined,'woodela-orders.csv'));
  button('prev',()=>{cursors.pop();return render();});
  button('next',()=>{cursors.push(next);return render();});
  view.querySelectorAll('[data-order]').forEach(el=>el.onclick=()=>orderEditor(orders.find(o=>o.seq===Number(el.dataset.order)),products));
}
function reportView({date,summary,days,top},products) {
  reportFilters.date=date;
  const names=new Map(products.map(p=>[p.id,p.name]));
  view.innerHTML=heading('نظرة عامة','قيمة الطلبات باستبعاد الطلبات التجريبية والملغاة.')+
    `<div class="toolbar"><form id="report-filters">${select('الفترة','period',[['day','يومي'],['month','شهري']],reportFilters.period)}
    ${input('التاريخ','date',date,'date','required')}<button class="primary">عرض التقرير</button></form></div>
    <div class="metrics">${[['إجمالي المبيعات',currency(summary.total)],['عدد الطلبات',format.format(summary.count)],['متوسط قيمة الطلب',currency(summary.average)]].map(([key,value])=>`
    <section class="panel metric"><span class="muted">${key}</span><strong>${value}</strong></section>`).join('')}</div>
    <section class="panel"><h2>المنتجات الأكثر مبيعًا</h2><div class="bars">${top.map(p=>`<div class="bar"><span>${h(names.get(p.id)||p.id)}</span>
    <meter min="0" max="${top[0].qty}" value="${p.qty}" aria-label="عدد القطع"></meter><span>${format.format(p.qty)} قطعة</span></div>`).join('')||'<p>لا توجد مبيعات في هذه الفترة.</p>'}</div></section>
    <section class="panel"><h2>التقرير اليومي</h2>${table(['التاريخ','الطلبات','إجمالي المبيعات'],days.map(item=>row([
      `<bdi>20${item.day.slice(0,2)}-${item.day.slice(2,4)}-${item.day.slice(4)}</bdi>`,format.format(item.count),currency(item.total),
    ])))}</section>`;
  submit($('report-filters'),data=>{reportFilters=Object.fromEntries(data);return render();});
}
function settingsView(s) {
  view.innerHTML=heading('إعدادات المتجر','اضبط الشحن ومظهر المتجر وبيانات التواصل والعروض.')+
    `<form id="settings-form">
    <section class="panel"><h2>الشحن</h2><div class="grid">
    ${input('مصاريف الشحن بالجنيه','shipping',s.shipping,'number','required min="0" max="100000"')}
    ${input('الشحن المجاني يبدأ من','freeFrom',s.freeFrom,'number','required min="0" max="1000000"')}</div></section>
    <section class="panel"><h2>الهوية والتواصل</h2><div class="grid">
    ${input('اللون الأساسي','ink',s.ink,'color')}${input('اللون المميز','accent',s.accent,'color')}
    ${input('البريد الإلكتروني','email',s.email,'email','dir="ltr" maxlength="150"')}
    ${input('رقم التواصل','phone',s.phone,'tel','dir="ltr" maxlength="35"')}
    ${uploadField('رفع شعار','logo')}${s.logo?`<div><img src="${h(s.logo)}" width="72" alt="الشعار الحالي">${check('إزالة الشعار','removeLogo',false)}</div>`:''}</div></section>
    <section class="panel"><h2>العروض والبنرات</h2><div class="grid">
    ${input('نص العرض','offer',s.offer,'text','maxlength="240"')}${input('نص البنر','banner',s.banner,'text','maxlength="240"')}
    ${check('إظهار البنر','bannerEnabled',s.bannerEnabled)}</div></section><button class="primary">حفظ الإعدادات</button></form>`;
  submit($('settings-form'),async data=>{
    const fields=Object.fromEntries(data);
    await api('settings',{...fields,shipping:Number(fields.shipping),freeFrom:Number(fields.freeFrom),
      bannerEnabled:data.has('bannerEnabled'),logo:data.has('removeLogo')?'':await upload(fields.logo,s.logo)});
    notify('تم حفظ الإعدادات.');
    await render();
  });
}
function auditView(log) {
  view.innerHTML=heading('السجل والنسخ الاحتياطية','آخر ١٠٠ عملية إدارية وتصدير نسخة احتياطية.')+
    `<section class="panel"><div class="toolbar"><div><h2>نسخة احتياطية</h2><p>ملف JSON يشمل الكتالوج والطلبات والصور والإعدادات.</p></div><button id="backup" class="primary">تنزيل نسخة احتياطية</button></div></section>
    <section class="panel"><h2>سجل التعديلات</h2>${table(['الوقت','المستخدم','العملية','العنصر'],log.map(entry=>row([
      dateFormat.format(new Date(entry.at)),h(entry.actor),h(entry.action),h(entry.target),
    ])))}</section>`;
  button('backup',async()=>{await api('backup',{},'woodela-preview-backup.json');await render();});
}
async function render() {
  const current=++generation;
  const selected=page;
  for (const nav of document.querySelectorAll('nav button')) {
    if (nav.dataset.page===selected) nav.setAttribute('aria-current','page');
    else nav.removeAttribute('aria-current');
  }
  view.setAttribute('aria-busy','true');
  try {
    if (selected==='report') {
      const [report,catalog]=await Promise.all([api('report?'+new URLSearchParams(reportFilters)),api('catalog')]);
      if (current===generation) reportView(report,catalog.products);
    } else if (selected==='orders') {
      const [orders,catalog]=await Promise.all([api('orders?'+orderParams()),api('catalog')]);
      if (current===generation) ordersView(orders,catalog.products);
    } else {
      const data=await api(selected);
      if (current===generation) ({catalog:catalogView,settings:settingsView,audit:auditView}[selected])(data);
    }
  } finally {
    if (current===generation) view.removeAttribute('aria-busy');
  }
}
submit($('signin'),async data=>{
  await api('login',{key:data.get('key').trim()});
  $('signin').reset();
  signedIn(true);
  await render();
});
button('logout',async()=>{await api('logout',{});signedIn(false);});
button('close',()=>$('editor').close());
for (const nav of document.querySelectorAll('nav button')) nav.onclick=()=>run(async()=>{
  page=nav.dataset.page;
  await render();
  view.focus({preventScroll:true});
});
(async()=>{
  const response=await fetch('/api/settings');
  if (response.ok) {signedIn(true);await run(render);}
  else if (response.status!==401) notify('تعذر تحميل لوحة الإدارة.');
})().catch(error=>notify(error.message));
