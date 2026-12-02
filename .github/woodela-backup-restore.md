# WOODELA production D1 backup

GitHub Actions → WOODELA D1 production backup → Run workflow. Preflight is the default
and reads the database binding, Time Travel bookmark and order-table health. It does
not write any backup. Do not place secrets in workflow inputs.

For a separately approved 30-minute window, the owner selects export, enters the exact
approval phrase shown in the UI, and enters the approved UTC start. The export job can
only start within the first five minutes and never on a re-run. The export and download
stop after five minutes. D1 cancellation is provider-managed once polling stops.

Before export, configure WOODELA_BACKUP_PRIVATE_PUT_URL as an Actions repository secret.
Use a short-lived signed HTTPS PUT URL for one new .cms object in a private bucket
that the owner already controls, with no public access. The signed upload must permit
Content-Type application/octet-stream. Create a fresh unique URL for every backup.
Do not put the URL in an issue, workflow input or chat. Use no paid destination unless
separately approved. Verify owner download rights before approving a production run.
Only the encrypted CMS is sent, without redirects. No GitHub backup artifacts are used.

After upload, download the CMS through the private storage account. Compare its SHA-256
with the run summary. In a protected temporary local directory, use the existing
WOODELA certificate and corresponding offline private key:

```bash
umask 077
openssl cms -decrypt -binary -inform DER -in backup.cms \
  -recip recipient.pem -inkey /secure/path/recovery-key.pem -out backup.tar.gz
tar -xzf backup.tar.gz database.sql recovery.json
wrangler d1 execute QA_RESTORE --local --config /path/to/local-only-wrangler.toml \
  --persist-to ./isolated-restore --file database.sql
```

Inspect the restored schema and row counts and run integrity and foreign-key checks.
Review the encrypted recovery metadata for the database and bookmarks. Use a new local
database for each restore. Keep the recovery key outside GitHub and storage.
