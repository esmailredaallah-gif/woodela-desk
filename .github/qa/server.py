"""Local-only WOODELA checkout test harness. Requires a short-lived Google OAuth token."""
from datetime import datetime
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import hashlib
import json
import os
from pathlib import Path
import re
import sqlite3
import threading
from urllib.parse import parse_qs, quote, urlencode, urlsplit
from urllib.request import Request, urlopen
from zoneinfo import ZoneInfo

ROOT = Path(__file__).resolve().parents[2]
PUBLIC = ROOT
SHEET = '14OzIxR6KLIR9CVuo_jv87xBODm8F7iW7lmEGeqS_-Ss'
TAB = 'Checkout API QA ' + os.environ['GITHUB_RUN_ID'] + '-' + os.environ['GITHUB_RUN_ATTEMPT']
SOURCE = 'woodela-order-backend'
RID = re.compile(r'[A-Za-z0-9-]{10,100}')
CALLBACK = re.compile(r'woodelaStatus_[A-Za-z0-9_]{10,130}')
LOCK = threading.Lock()
HOME = (ROOT / 'index.html').read_text()
PRODUCTS = json.loads(re.search(r'const PRODUCTS=(\[[^\n]*?\]);', HOME)[1])
PRICES = {item['id']: item['price'] for item in PRODUCTS}
HEADERS = ['order_number', 'request_id', 'items', 'subtotal', 'shipping', 'total']

def google(path='', method='GET', body=None):
    token = os.environ['WOODELA_QA_ACCESS_TOKEN']
    if not token:
        raise RuntimeError('Missing Google OAuth token')
    request = Request(
        f'https://sheets.googleapis.com/v4/spreadsheets/{SHEET}{path}',
        data=json.dumps(body).encode() if body is not None else None,
        headers={'Authorization': f'Bearer {token}', 'Content-Type': 'application/json'},
        method=method,
    )
    with urlopen(request, timeout=10) as response:
        return json.load(response)

def write_readback(row_number, values):
    address = quote(f"'{TAB}'!A{row_number}:F{row_number}", safe='')
    endpoint = f'/values/{address}'
    google(endpoint + '?valueInputOption=RAW', 'PUT', {'values': [values]})
    actual = google(endpoint + '?valueRenderOption=UNFORMATTED_VALUE').get('values')
    if actual != [values]:
        raise RuntimeError('Sheet readback mismatch')

def quote_order(fields):
    lines = json.loads(fields['items'])['lines']
    if not isinstance(lines, list) or not 1 <= len(lines) <= len(PRICES):
        raise ValueError('السلة غير صالحة')
    quantities = {}
    for line in lines:
        sku, quantity = line['sku'], line['qty']
        if sku not in PRICES or sku in quantities or type(quantity) is not int or not 1 <= quantity <= 25:
            raise ValueError('المنتج أو الكمية غير صالحة')
        quantities[sku] = quantity
    if sum(quantities.values()) > 50:
        raise ValueError('الكمية أكبر من الحد المسموح')
    subtotal = sum(PRICES[sku] * quantity for sku, quantity in quantities.items())
    shipping = 0 if subtotal >= 1000 else 60
    total = subtotal + shipping
    if float(fields['expected_total']) != total:
        raise ValueError('إجمالي السلة لا يطابق التسعير على الخادم')
    return json.dumps(quantities, sort_keys=True), subtotal, shipping, total

def verify_turnstile(token):
    if not token or len(token) > 2048:
        raise ValueError('Missing or invalid Turnstile token')
    request = Request(
        'https://challenges.cloudflare.com/turnstile/v0/siteverify',
        data=urlencode({'secret': os.environ['WOODELA_QA_TURNSTILE_TEST_SECRET'],
                        'response': token}).encode(),
    )
    with urlopen(request, timeout=8) as response:
        result = json.load(response)
    if result.get('success') is not True:
        raise ValueError('Turnstile verification failed')


def submit(fields):
    if fields.get('website', '').strip():
        raise ValueError('Invalid order')
    rid = fields['request_id']
    if not RID.fullmatch(rid):
        raise ValueError('Invalid request ID')
    quoted = quote_order(fields)
    buyer = [fields.get(key, '') for key in ('customer_name', 'mobile', 'governorate', 'city', 'address', 'notes')]
    fingerprint = hashlib.sha256(json.dumps([quoted, buyer]).encode()).hexdigest()
    with LOCK, sqlite3.connect(Path(os.environ['RUNNER_TEMP']) / 'woodela-orders.sqlite3') as db:
        db.execute('CREATE TABLE IF NOT EXISTS orders (seq INTEGER PRIMARY KEY, rid TEXT UNIQUE, fingerprint TEXT, number TEXT, total INTEGER, confirmed INTEGER DEFAULT 0)')
        existing = db.execute('SELECT seq, fingerprint, number, confirmed FROM orders WHERE rid=?', (rid,)).fetchone()
        if existing:
            seq, stored, order_number, confirmed = existing
            if fingerprint != stored:
                raise ValueError('رقم المحاولة مرتبط بسلة مختلفة')
            if confirmed:
                return
        else:
            verify_turnstile(fields.get('turnstile_token', ''))
            seq = db.execute('SELECT COALESCE(MAX(seq),0)+1 FROM orders').fetchone()[0]
            day = datetime.now(ZoneInfo('Africa/Cairo')).strftime('%y%m%d')
            order_number = f'WD-{day}-{1000 + seq}'
            db.execute('INSERT INTO orders VALUES (?,?,?,?,?,0)', (seq, rid, fingerprint, order_number, quoted[-1]))
            db.commit()
        write_readback(seq + 1, [order_number, rid, *quoted])
        db.execute('UPDATE orders SET confirmed=1 WHERE rid=?', (rid,))

class Handler(SimpleHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def reply(self, status, data, mime='application/json'):
        self.send_response(status)
        self.send_header('Content-Type', f'{mime}; charset=utf-8')
        self.send_header('Cache-Control', 'no-store')
        self.end_headers()
        self.wfile.write(data.encode())

    def do_POST(self):
        if self.path != '/qa-orders':
            return self.reply(404, '{}')
        if self.headers.get('Origin') != f'http://{self.headers.get("Host")}':
            return self.reply(403, '{}')
        try:
            size = int(self.headers.get('Content-Length', '0'))
            if not 1 <= size <= 12000:
                return self.reply(400, '{}')
            raw = self.rfile.read(size).decode()
            fields = {name: values[0] for name, values in parse_qs(raw).items()}
            submit(fields)
        except (KeyError, ValueError, TypeError):
            return self.reply(400, '{}')
        except Exception:
            return self.reply(503, '{}')
        self.reply(200, '{}')

    def do_GET(self):
        url = urlsplit(self.path)
        if url.path != '/qa-orders':
            if url.path == '/':
                page = re.sub(r'const GOOGLE_SHEETS_WEBAPP_URL="[^"]+";', 'const GOOGLE_SHEETS_WEBAPP_URL="/qa-orders";', HOME)
                page = re.sub(r'const LIVE_CHECKOUT_ENABLED=[^;]+;', 'const LIVE_CHECKOUT_ENABLED=true;', page)
                page = re.sub(r'const configured=.*?;\n', 'const configured=true;\n', page)
                page = page.replace('const TURNSTILE_SITE_KEY="";', 'const TURNSTILE_SITE_KEY="1x00000000000000000000AA";')
                return self.reply(200, page, 'text/html')
            if url.path.startswith(('/assets/', '/products/')) and all(not part.startswith('.') for part in url.path.split('/') if part):
                return super().do_GET()
            return self.reply(404, '{}')
        query = parse_qs(url.query)
        rid = query.get('request_id', [''])[0]
        callback = query.get('callback', [''])[0]
        if query.get('action') != ['status'] or not RID.fullmatch(rid) or not CALLBACK.fullmatch(callback):
            return self.reply(400, '{}')
        with LOCK, sqlite3.connect(Path(os.environ['RUNNER_TEMP']) / 'woodela-orders.sqlite3') as db:
            try:
                row = db.execute('SELECT number, total FROM orders WHERE rid=? AND confirmed=1', (rid,)).fetchone()
            except sqlite3.OperationalError:
                row = None
        result = {'source': SOURCE, 'request_id': rid, 'ok': bool(row) if row else None, 'pending': not row}
        if row:
            result.update(order_number=row[0], total=row[1])
        self.reply(200, f'{callback}({json.dumps(result)});', 'application/javascript')

if __name__ == '__main__':
    metadata = google('?fields=properties(title),sheets(properties(title))')
    if metadata['properties']['title'] != 'WOODELA Orders — QA':
        raise SystemExit('Wrong spreadsheet title')
    if TAB not in [sheet['properties']['title'] for sheet in metadata['sheets']]:
        google(':batchUpdate', 'POST', {'requests': [{'addSheet': {'properties': {'title': TAB}}}]})
    write_readback(1, HEADERS)
    ThreadingHTTPServer(('127.0.0.1', 4181), partial(Handler, directory=PUBLIC)).serve_forever()
