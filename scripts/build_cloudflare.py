"""Build an isolated Cloudflare preview containing only storefront assets."""

from pathlib import Path
import re
import shutil
import tempfile

from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / 'dist' / 'cloudflare'
PAGES = ('index.html', 'wooden-trays.html', 'wooden-snack-boxes.html')
SUPPORT = ('robots.txt', 'sitemap.xml', 'woodela-og.jpg')
IMAGE = re.compile(r'<img\b[^>]*\bsrc="([^"]+)"[^>]*>')
PRODUCT_PHOTO = '<div class="product-photo">'


def optimize_photo(page, product_id, build):
    text = page.read_text(encoding='utf-8')
    start = text.index(PRODUCT_PHOTO)
    match = IMAGE.search(text, start)
    if match is None:
        raise ValueError(f'No main image in {page.name}')
    original_url = match[1]
    original = build / original_url.lstrip('/')
    with Image.open(original) as source:
        if source.width <= 768:
            return
        width = source.width
        source.thumbnail((768, 1024), Image.Resampling.LANCZOS)
        variant = build / 'assets' / 'detail' / f'{product_id}.webp'
        variant.parent.mkdir(exist_ok=True)
        source.save(variant, 'WEBP', quality=85, method=6)
        srcset = f'/assets/detail/{variant.name} {source.width}w, {original_url} {width}w'
    responsive = (
        f' srcset="{srcset}" sizes="(max-width: 640px) calc(100vw - 28px), '
        f'(max-width: 1200px) 54vw, 650px"'
    )
    text = text[:match.end()-1] + responsive + text[match.end()-1:]
    page.write_text(text, encoding='utf-8')


def build_preview(build):
    shutil.copytree(ROOT / 'assets', build / 'assets')
    (build / 'products').mkdir()
    for filename in (*PAGES, *SUPPORT):
        shutil.copy2(ROOT / filename, build / filename)
    for page in sorted((ROOT / 'products').glob('*.html')):
        output = build / 'products' / page.name
        shutil.copy2(page, output)
        optimize_photo(output, page.stem, build)
    (build / '_headers').write_text(
        '/*\n  X-Robots-Tag: noindex, nofollow\n'
        '  X-Content-Type-Options: nosniff\n'
        '  Referrer-Policy: strict-origin-when-cross-origin\n',
        encoding='utf-8',
    )
    (build / 'robots.txt').write_text('User-agent: *\nDisallow: /\n', encoding='utf-8')
    home = build / 'index.html'
    text = home.read_text(encoding='utf-8')
    text, count = re.subn(
        r'const GOOGLE_SHEETS_WEBAPP_URL="[^"]+";',
        'const GOOGLE_SHEETS_WEBAPP_URL="";',
        text,
        count=1,
    )
    if count != 1:
        raise ValueError('Cannot locate checkout endpoint in storefront')
    home.write_text(text, encoding='utf-8')


if __name__ == '__main__':
    OUTPUT.parent.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(dir=OUTPUT.parent) as staging:
        build = Path(staging) / 'public'
        build.mkdir()
        build_preview(build)
        if OUTPUT.exists():
            shutil.rmtree(OUTPUT)
        build.rename(OUTPUT)
    print(f'Cloudflare preview built at {OUTPUT.relative_to(ROOT)}')
