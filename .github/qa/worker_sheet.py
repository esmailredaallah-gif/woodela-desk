"""Create and verify a fresh tab in the isolated WOODELA QA workbook."""
import json
import os
import re
import sys
from urllib.parse import quote
from urllib.request import Request, urlopen

BOOK = 'https://sheets.googleapis.com/v4/spreadsheets/14OzIxR6KLIR9CVuo_jv87xBODm8F7iW7lmEGeqS_-Ss'
TAB = os.environ['QA_SHEETS_TAB']


def sheets(path, method='GET', body=None):
    request = Request(BOOK + path, method=method,
                      data=None if body is None else json.dumps(body).encode(),
                      headers={'Authorization': 'Bearer ' + os.environ['WOODELA_QA_ACCESS_TOKEN'],
                               'Content-Type': 'application/json'})
    with urlopen(request, timeout=15) as result:
        return json.load(result)


if not re.fullmatch(r'Worker QA [0-9]+-[0-9]+', TAB):
    raise SystemExit('Invalid QA tab')
if sys.argv[1] == 'setup':
    sheets(':batchUpdate', 'POST', {'requests': [{'addSheet': {'properties': {'title': TAB}}}]})
    header = quote(f"'{TAB}'!A1:L1", safe='')
    sheets(f'/values/{header}?valueInputOption=RAW', 'PUT',
           {'values': [['order_number', 'request_id', 'items', 'subtotal', 'shipping', 'total', 'customer_name', 'mobile', 'governorate', 'city', 'address', 'notes']]})
elif sys.argv[1] == 'verify':
    area = quote(f"'{TAB}'!A2:L", safe='')
    rows = sheets(f'/values/{area}?valueRenderOption=UNFORMATTED_VALUE')['values']
    assert len(rows) == len({row[1] for row in rows}) == 2
    assert [row[3:6] for row in rows] == [[435, 60, 495], [1000, 0, 1000]]
    assert all(row[6:11] == ['اسم تجريبي', '01000000000', 'القاهرة', 'مدينة الاختبار',
                                'عنوان تجربة داخلي فقط'] for row in rows)
    assert all(row[11] == 'ملاحظات وهمية للاختبار' for row in rows)
    print('Google Sheets readback confirms exactly two distinct orders.')
else:
    raise SystemExit('Expected setup or verify')
