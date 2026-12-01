CREATE TABLE admin_products (
  id TEXT PRIMARY KEY,
  payload TEXT NOT NULL CHECK(json_valid(payload)),
  stock INTEGER CHECK(stock >= 0),
  hidden INTEGER NOT NULL DEFAULT 0 CHECK(hidden IN (0,1)),
  deleted INTEGER NOT NULL DEFAULT 0 CHECK(deleted IN (0,1))
);
CREATE TABLE admin_categories (name TEXT PRIMARY KEY);
CREATE TABLE admin_media (id TEXT PRIMARY KEY, mime TEXT NOT NULL, data TEXT NOT NULL);
CREATE TABLE admin_preferences (id INTEGER PRIMARY KEY CHECK(id = 1), payload TEXT NOT NULL CHECK(json_valid(payload)));
CREATE TABLE admin_order_state (
  seq INTEGER PRIMARY KEY REFERENCES orders(seq),
  status TEXT NOT NULL DEFAULT 'new' CHECK(status IN ('new','confirmed','shipped','delivered','cancelled')),
  tracking TEXT NOT NULL DEFAULT '',
  is_test INTEGER NOT NULL DEFAULT 0 CHECK(is_test IN (0,1))
);
CREATE TABLE admin_audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  target TEXT NOT NULL
);
CREATE TABLE admin_sessions (hash TEXT PRIMARY KEY, expires INTEGER NOT NULL);
