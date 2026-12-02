# WOODELA production D1 backup

GitHub Actions → WOODELA D1 production backup → Run workflow. Preflight is the default
and reads the database binding, Time Travel bookmark and order-table health. It does
not write any backup. Do not place secrets in workflow inputs.

For a separately approved 30-minute window, the owner selects export, enters the exact
approval phrase shown in the UI, and enters the approved UTC start. The export job can
only start within the first five minutes and never on a re-run. The export and download
stop after five minutes. D1 cancellation is provider-managed once polling stops.

One-time storage setup:
1. Create and initialize the private repository `esmailredaallah-gif/woodela-backups`
   with a README. Do not add collaborators or change it to public.
2. Create a fine-grained GitHub token for only that repository with Contents
   read/write. Give it an expiry and renew it before expiration.
3. Save the token as the Actions repository secret `WOODELA_BACKUP_GITHUB_TOKEN`
   in `woodela-desk`. Never put it in workflow inputs, commits, issues or chat.
4. Run preflight. It checks the destination's private visibility and write
   access. The export refuses a public destination and checks again before upload
   and publication. Only the encrypted CMS is stored in private Releases.
   Do not make this repository public: changing visibility can expose old backups.

After upload, open Releases in the private repository and download the CMS.
Compare its SHA-256 with the run summary. In a protected temporary local directory, use the existing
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
