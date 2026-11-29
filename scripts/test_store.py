import unittest, re, json
from pathlib import Path
from urllib.parse import urlsplit
import xml.etree.ElementTree as ET

ROOT = Path(__file__).resolve().parents[1]
HOME = (ROOT / "index.html").read_text(encoding="utf-8")

class StoreChecks(unittest.TestCase):
    def test_catalogue(self):
        products = json.loads(re.search(r"const PRODUCTS=(\[[^\n]*?\]);", HOME).group(1))
        self.assertEqual(len(products), 11)
        self.assertEqual(len({p["id"] for p in products}), len(products))
        for p in products:
            self.assertGreater(p["price"], 0)
            self.assertTrue((ROOT / p["image"].lstrip("/")).is_file())
            self.assertTrue((ROOT / "products" / (p["id"] + ".html")).is_file())
    def test_shipping(self):
        self.assertRegex(HOME, r"const SHIPPING_FEE=60\b")
        self.assertRegex(HOME, r"const FREE_SHIPPING_FROM=1000\b")
    def test_sitemap(self):
        tree = ET.parse(ROOT / "sitemap.xml")
        for element in tree.iter():
            if element.tag.endswith("}loc"):
                url = urlsplit(element.text)
                self.assertEqual(url.hostname, "woodela.com")
                self.assertTrue((ROOT / (url.path.lstrip("/") or "index.html")).is_file(), element.text)
    def test_structured_data(self):
        for path in [ROOT / "index.html", *sorted((ROOT / "products").glob("*.html"))]:
            for raw in re.findall(r'<script[^>]*type="application/ld\+json"[^>]*>(.*?)</script>', path.read_text(encoding="utf-8"), re.S):
                self.assertIn("@type", json.loads(raw))
    def test_preview_guard(self):
        self.assertIn("const LIVE_CHECKOUT_ENABLED=location.protocol==='https:'", HOME)
        self.assertIn("['woodela.com','www.woodela.com'].includes(location.hostname)", HOME)

if __name__ == "__main__":
    unittest.main()
