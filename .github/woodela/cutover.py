import os,sys,hashlib,base64,urllib.request as u,urllib.error,json,subprocess,uuid,time,csv,io,re,secrets,signal
from pathlib import Path
S='woodela-production'
C='woodela-control'
old={S:'645fd6f9-f7cb-426d-a75e-423daf03ea2c',C:'d0fc3c2c-a232-4eec-ae19-5a81eef88b82'}
new={}; touched=[]; stage='start'
token=os.environ.pop('TOKEN').strip()
def need(cond):
 if not cond:raise ValueError('guard')
class Block(u.HTTPRedirectHandler):
 def redirect_request(self,*args):return None
def read(url,h,data=None):
 h['User-Agent']='WOODELA-Storefront-Check/1.0 (+https://woodela.com/)'
 with u.build_opener(Block).open(u.Request(url,data=data,headers=h),timeout=20) as r:
  need(r.status in (200,201) and not r.headers.get('cf-mitigated'))
  return r.read()
def cf(name,op,body=None,mime='application/json'):
 need(name in old and (body is None or op in ['deployments','versions?bindings_inherit=strict']))
 p=('workers/' if op.startswith('versions/') or not op else 'scripts/')+name+('/'+op if op else '')
 r=json.loads(read('https://api.cloudflare.com/client/v4/accounts/3933fe1ee8011f69a4c52e28d0398002/workers/'+p,{'Authorization':'Bearer '+token,'Content-Type':mime},body))
 need(r['success']);return r['result']
def version(n,v):return cf(n,'versions/'+str(uuid.UUID(v))+'?include=modules')
def live(n):return {v['version_id']:v['percentage'] for v in cf(n,'deployments')['deployments'][0]['versions']}
def modules(v):
 d={}
 for m in v['modules']:
  k=m['name'];need(re.fullmatch('[a-zA-Z0-9_./-]+',k) and '..' not in k)
  val=m['content_type'],base64.b64decode(m['content_base64'],validate=True)
  need(k not in d or d[k]==val);d[k]=val
 return d
def normalized(v):
 ignore={'id','number','author_email','author_id','created_on','modified_on','modules','urls','annotations','startup_time_ms'}
 d={k:x for k,x in v.items() if k not in ignore}
 d['bindings']=sorted(d['bindings'],key=lambda b:b['name'])
 return d
def upload(n,v,mods):
 meta={k:v[k] for k in ('main_module','compatibility_date','compatibility_flags','usage_model','limits','placement','assets','observability') if k in v}
 meta['bindings']=[b if b['type']=='assets' else {'type':'inherit','name':b['name']} for b in v['bindings']]
 if 'assets' in v:meta['keep_assets']=True
 meta['annotations']={'workers/message':'Approved CONTROL studio release a3b95af'}
 sep=secrets.token_hex(18)
 buf=bytearray()
 for k,(typ,data) in [('metadata',('application/json',json.dumps(meta).encode())),*mods.items()]:
  buf.extend(f'--{sep}\r\nContent-Disposition: form-data; name="{k}"; filename="{k}"\r\nContent-Type: {typ}\r\n\r\n'.encode()+data+b'\r\n')
 buf.extend(f'--{sep}--\r\n'.encode())
 return cf(n,'versions?bindings_inherit=strict',bytes(buf),'multipart/form-data; boundary='+sep)['id']
def deploy(n,weights):
 body=dict(strategy='percentage',versions=[dict(version_id=k,percentage=v) for k,v in weights.items()])
 cf(n,'deployments',json.dumps(body).encode())
 for _ in range(5):
  if live(n)==weights:return
  time.sleep(2)
 raise ValueError()
def public(n,path,override=False):
 h={'Cache-Control':'no-cache'}
 if override:h['Cloudflare-Workers-Version-Overrides']=n+'="'+new[n]+'"'
 return read(('https://woodela.com' if n==S else 'https://woodela-control.fluff-peanut.workers.dev')+path,h).decode()
def screen(override=False):
 home=public(S,'/',override)
 items=json.loads(re.search(r'const PRODUCTS=(\[[^\n]*?\]);',home)[1])
 need(len(items)==11 and all('unitCostMinor' not in p and 'cost' not in p for p in items))
 for key in ('woodela_approved_review_cart_v3','woodela_final_review_pending','meta-full-tracker-c7ea6b08a88f.js'):need(key in home)
 feed=public(S,'/meta-catalog.csv',override)
 rows=list(csv.DictReader(io.StringIO(feed)))
 need(len(rows)==11 and {p['id'] for p in items}=={r['id'] for r in rows})
 need(all(r['image_link'].startswith('https://woodela.com/') for r in rows))
 login=public(C,'/owner-login',override)
 need('action="/owner-login"' in login and 'name="key"' in login)
 return feed,[(p['id'],p['price'],p.get('stock'),p['image']) for p in items],[x for x in re.findall(r'<script\b[^>]*>.*?</script>',home,re.S) if 'static.cloudflareinsights.com' not in x]
def probe(override):
 for _ in range(8):
  html=public(S,'/__design-base?product=tissues',override)
  if '/products/tissues.html' in html and 'const PRODUCTS=' not in html:return
  time.sleep(3)
 raise ValueError()
staged={S:'8d0e9462-ef2d-4d2b-bf29-9c11ee69a699'}
def get_settings(n):
 cfg=cf(n,'settings')
 cfg['bindings']=sorted(cfg['bindings'],key=lambda b:b['name'])
 return cfg
def main():
 global stage
 stage='active references'
 versions={};settings={};source=Path('source');source.mkdir()
 for n in old:
  need(live(n)=={old[n]:100} and cf(n,'versions')['items'][0]['id']==staged.get(n,old[n]))
  need(cf(n,'')['subdomain']['previews_enabled'] is False)
  settings[n]=get_settings(n);versions[n]=version(n,old[n])
  for key,(_,data) in modules(versions[n]).items():
   if key in ['woodela-control.mjs','design-bridge.mjs','shared-catalog.mjs','store-design.mjs','orders-production.js']:
    need(not (source/key).exists());(source/key).write_bytes(data)
 stage='live D1 and services'
 b={n:{v['name']:v for v in versions[n]['bindings']} for n in old}
 for x,y in [('STORE_DESIGN_D1','CONTROL_DESIGN_DB'),('PRODUCTION_ORDERS','CONTROL_V20_CATALOG_DB')]:
  need(b[S][x]['id']==b[C][y]['id'])
 need(b[C]['CONTROL_DESIGN_PREVIEW']['service']==S and b[C]['OWNER_READER_SERVICE']['service']=='woodela-owner-orders-reader')
 stage='baseline customer cart and owner login'
 before=screen()
 stage='approved release manifest'
 for args in [['build.py','source','out'],['manifest.py','out']]:
  subprocess.run(['python3',*args],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,check=True)
 manifest=json.loads(Path('release.json').read_text())
 print('PASS base, DB relationships, session entry and manifest',flush=True)
 for n in old:
  stage='stage '+n
  v=versions[n];mods=modules(v)
  for k in manifest[n]:
   mods[k]=(mods.get(k,('application/javascript+module',))[0],(Path('out')/k).read_bytes())
  need(live(n)=={old[n]:100} and get_settings(n)==settings[n] and cf(n,'versions')['items'][0]['id']==staged.get(n,old[n]))
  new[n]=staged[n] if n in staged else upload(n,v,mods)
  print('CHECK staged',n,new[n],flush=True)
  stage='readback '+n
  candidate=version(n,new[n])
  stage='module equality '+n
  need(modules(candidate)==mods)
  stage='configuration parity '+n
  a,b2=normalized(v),normalized(candidate)
  print('CHECK configuration keys changed',[k for k in set(a)|set(b2) if a.get(k)!=b2.get(k)])
  need(a==b2)
  stage='startup '+n
  print('CHECK startup ms',v['startup_time_ms'],candidate['startup_time_ms'])
  need(candidate['startup_time_ms']<1000 and candidate['startup_time_ms']<=v['startup_time_ms']+5)
  stage='active settings '+n
  cfg=get_settings(n)
  print('CHECK settings delta',[k for k in set(cfg)|set(settings[n]) if cfg.get(k)!=settings[n].get(k)])
  need(cfg==settings[n] and live(n)=={old[n]:100})
  print('PASS exact modules, bindings and startup',n,flush=True)
 for n in old:
  stage='zero '+n
  need(live(n)=={old[n]:100})
  touched.append(n)
  deploy(n,{old[n]:100,new[n]:0})
 stage='zero proof'
 probe(True)
 need(screen(True)==before)
 print('PASS targeted zero traffic, cart scripts, login and feed',flush=True)
 for n in old:
  stage='activate '+n
  need(live(n)=={old[n]:100,new[n]:0} and get_settings(n)==settings[n])
  deploy(n,{new[n]:100})
  stage='verify '+n
  if n==S:probe(False)
  need(screen()==before)
  print('PASS active',n,new[n],flush=True)
 for n in old:need(live(n)=={new[n]:100})
 print('PASS cutover complete',flush=True)
def interrupt(*a):raise InterruptedError()
signal.signal(signal.SIGTERM,interrupt)
try:main()
except BaseException as e:
 print('STOP',stage,type(e).__name__,getattr(e,'code',0),flush=True)
 if isinstance(e,urllib.error.HTTPError):
  try:
   for x in json.loads(e.read(8192)).get('errors',[]):
    if type(x.get('code')) is int:print('CF code',x['code'])
  except Exception:pass
 for n in reversed(touched):
  for attempt in range(3):
   try:
    current=live(n)
    need(set(current)<={old[n],new[n]})
    if current!={old[n]:100}:deploy(n,{old[n]:100})
    print('PASS restored',n,flush=True);break
   except Exception:time.sleep(1)
  else:print('FAIL rollback check',n,flush=True)
 sys.exit(1)
