CREATE TABLE orders (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  rid TEXT NOT NULL UNIQUE,
  cart TEXT NOT NULL,
  delivery TEXT NOT NULL,
  order_day TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
