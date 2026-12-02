CREATE TABLE storefront_catalog_revision (
 singleton INTEGER PRIMARY KEY CHECK(singleton=1), revision INTEGER NOT NULL
);
INSERT INTO storefront_catalog_revision VALUES(1,0);
CREATE TABLE storefront_catalog (
 sku TEXT PRIMARY KEY,
 position INTEGER NOT NULL UNIQUE,
 item TEXT NOT NULL CHECK(json_valid(item)),
 stock INTEGER CHECK(stock IS NULL OR stock>=0),
 hidden INTEGER NOT NULL DEFAULT 0 CHECK(hidden IN(0,1))
);
ALTER TABLE orders ADD COLUMN catalog_revision_at_checkout INTEGER;
CREATE TRIGGER storefront_reserve_stock BEFORE INSERT ON orders
WHEN NEW.catalog_revision_at_checkout IS NOT NULL
  AND NOT EXISTS(SELECT 1 FROM orders WHERE rid=NEW.rid)
BEGIN
  SELECT CASE
    WHEN NEW.catalog_revision_at_checkout != (SELECT revision FROM storefront_catalog_revision WHERE singleton=1)
    THEN RAISE(ABORT,'CATALOG_REVISION_CONFLICT')
  END;
  SELECT CASE WHEN EXISTS(
    SELECT 1 FROM json_each(json_extract(NEW.cart,'$[1]')) AS line
    LEFT JOIN storefront_catalog p ON p.sku=line.key
    WHERE p.sku IS NULL OR p.hidden=1 OR line.type!='integer' OR line.value<1 OR (p.stock IS NOT NULL AND p.stock<line.value)
  ) THEN RAISE(ABORT,'CATALOG_STOCK_CONFLICT') END;
  UPDATE storefront_catalog
     SET stock=stock-(SELECT value FROM json_each(json_extract(NEW.cart,'$[1]')) WHERE key=sku)
   WHERE stock IS NOT NULL AND sku IN(SELECT key FROM json_each(json_extract(NEW.cart,'$[1]')));
  UPDATE storefront_catalog_revision SET revision=revision+1 WHERE singleton=1;
END;
CREATE TABLE storefront_catalog_images (
 path TEXT PRIMARY KEY, mime TEXT NOT NULL, bytes BLOB NOT NULL
);
