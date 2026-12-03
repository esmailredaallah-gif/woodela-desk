from urllib.parse import quote

from server import TAB, google

address = quote(f"'{TAB}'!A2:F", safe='')
rows = google(f'/values/{address}?valueRenderOption=UNFORMATTED_VALUE')['values']
assert len(rows) == 2, 'Expected exactly two order rows after repeating both submissions'
assert len({row[0] for row in rows}) == 2
assert len({row[1] for row in rows}) == 2
assert [row[3:] for row in rows] == [[435, 60, 495], [1000, 0, 1000]]
print(f'Real Sheets readback: {TAB}, two unique orders, shipping and totals correct.')
