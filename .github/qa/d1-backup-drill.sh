#!/usr/bin/env bash
set -euo pipefail
umask 077

wrangler="$1"
migrations="$2"
work="$(mktemp -d)"
trap 'rm -rf -- "$work"' EXIT
trap 'echo "QA backup drill failed at: ${stage:-setup}" >&2' ERR
cd "$work"
export WRANGLER_SEND_METRICS=false
unset CLOUDFLARE_API_TOKEN CLOUDFLARE_API_KEY CLOUDFLARE_EMAIL CLOUDFLARE_ACCOUNT_ID
database=woodela-backup-local-only
cp -r "$migrations" ./migrations
cat >wrangler.toml <<'TOML'
name = "woodela-offline-backup-drill"
compatibility_date = "2026-11-25"
[[d1_databases]]
binding = "QA_D1"
database_name = "woodela-backup-local-only"
database_id = "46e34a3a-4d67-4b6f-a36e-aca4ea66eb9a"
migrations_dir = "migrations"
TOML

stage=migrations
"$wrangler" d1 migrations apply "$database" --local > migrations.log 2>&1

stage=fixtures
cat >fixtures.sql <<'SQL'
INSERT INTO orders (rid,cart,delivery,order_day) VALUES('qa-backup-fixture','["qa","{\"melamine-ornate\":1}",420,60,480]','["QA only"]','261202');
INSERT INTO owner_push_devices(endpoint,subscription,subscribed_after) VALUES ('https://fixture.invalid','{}',0);
INSERT INTO owner_push_delivery VALUES ('https://fixture.invalid',1);
INSERT INTO storefront_catalog_images VALUES ('/assets/qa-fixture.webp','image/webp',x'52494646');
SQL
"$wrangler" d1 execute "$database" --local --file fixtures.sql > fixtures.log 2>&1

stage=export
"$wrangler" d1 export "$database" --local --output dump.sql > export.log 2>&1
test -s dump.sql

stage=encryption
# One-use test identity. This never uses or uploads a production key.
openssl req -x509 -newkey rsa:2048 -nodes -subj /CN=WOODELA-QA-DRILL -days 1 -keyout qa.key -out qa.crt > crypto.log 2>&1
openssl cms -encrypt -binary -outform DER -aes-256-gcm -in dump.sql -out dump.cms qa.crt 2>>crypto.log
openssl cms -decrypt -binary -inform DER -in dump.cms -recip qa.crt -inkey qa.key -out restored.sql 2>>crypto.log
cmp -s dump.sql restored.sql

stage=restore
"$wrangler" d1 execute "$database" --local --persist-to restored --file restored.sql > restore.log 2>&1
stage=integrity
python3 - <<'PYTHON'
from pathlib import Path
import sqlite3

def snapshot(directory):
    files = [p for p in Path(directory).rglob("*.sqlite") if len(p.stem) == 64]
    if len(files) != 1:
        raise SystemExit("Expected one local D1 database")
    with sqlite3.connect(files[0].resolve().as_uri() + "?mode=ro", uri=True) as db:
        if db.execute("PRAGMA integrity_check").fetchall() != [("ok",)] or db.execute("PRAGMA foreign_key_check").fetchall():
            raise SystemExit("Integrity or foreign keys failed")
        schema = db.execute("""
            SELECT type, name, sql FROM sqlite_schema
            WHERE sql IS NOT NULL AND substr(name,1,7) != 'sqlite_' AND substr(name,1,4) != '_cf_'
            ORDER BY type, name
        """).fetchall()
        rows = {}
        for kind, name, _ in schema:
            if kind == "table":
                identifier = '"' + name.replace('"', '""') + '"'
                rows[name] = sorted(map(repr, db.execute("SELECT * FROM " + identifier).fetchall()))
        return schema, rows

original = snapshot(".wrangler/state")
recovered = snapshot("restored")
if original != recovered or not original[1].get("orders"):
    raise SystemExit("QA schema or row comparison failed")
print(f"QA verified: {len(original[1])} tables. Schema, rows, encryption and foreign keys match.")
PYTHON
