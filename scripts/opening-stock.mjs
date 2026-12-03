// Apply only after reconciling physical stock and orders. No network or CLI entry point.
export const openingStock = Object.freeze({
  'metal-duo': 12,
  'snack-four': 12,
  'leaf-duo': 12,
  'woodgrain-duo': 12,
  'melamine-ornate': 12,
  'rope-handle': 12,
  'steel-pattern': 12,
  'breakfast-mosaic': 12,
  'breakfast-metal': 12,
  'snack-small': 12,
  tissues: 12,
});

export async function setOpeningStock(db, expectedRevision) {
  if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0) throw new TypeError('Catalog revision required');
  const entries = Object.entries(openingStock);
  const list = JSON.stringify(openingStock);
  const [stocks, revision] = await db.batch([
    db.prepare(`
      UPDATE storefront_catalog
      SET stock = (SELECT value FROM json_each(?) WHERE key = sku)
      WHERE (SELECT revision FROM storefront_catalog_revision WHERE singleton=1)=?
        AND (SELECT COUNT(*) FROM storefront_catalog)=?
        AND NOT EXISTS (
          SELECT 1 FROM storefront_catalog
          WHERE stock IS NOT NULL OR hidden<>0 OR sku NOT IN (SELECT key FROM json_each(?))
        )
    `).bind(list, expectedRevision, entries.length, list),
    db.prepare('UPDATE storefront_catalog_revision SET revision=revision+1 WHERE singleton=1 AND changes()=?')
      .bind(entries.length),
  ]);
  return stocks.meta.changes === entries.length && revision.meta.changes === 1;
}
