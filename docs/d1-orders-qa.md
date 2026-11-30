# WOODELA D1 checkout QA

The `qa/d1-orders` branch runs the existing storefront against a disposable local D1 instance in GitHub Actions. The all-zero database ID is for the local run only. The existing Sheets workflow, credentials, and storage path stay available. The D1 checkout neither obtains a Google token nor sends orders to Google.

## Hosted QA and release checks

1. Create an empty D1 database named `woodela-orders-d1-qa` on Workers Free. Bind it as `QA_D1` to the QA Worker and apply `cloudflare/d1-qa-migrations/0001_orders.sql` to that database alone. Use its actual database ID in a hosted QA configuration. Take note of the previous Worker deployment before publishing QA.
2. Use the exact QA hostname for `QA_ORIGIN` and the existing QA widget's public key for `QA_TURNSTILE_SITE_KEY`. Set `QA_TURNSTILE_SECRET` and a high-entropy `QA_ORDERS_ADMIN_TOKEN` in Worker secrets. Keep the administrative token with authorized operators. Test only synthetic details on the QA host.
3. Verify normal checkout, expired or missing challenge, concurrent submissions, lost confirmation, changed payload under an existing request ID, and recovery from the public status response. Verify the delivery record once in the authenticated JSON and CSV output. Verify access is rejected without credentials and that neither status nor logs include delivery data.
4. Verify a Time Travel recovery point and test restoring the QA database with synthetic data. Time Travel covers seven days on Free. The CSV download is an operational extract. Use an encrypted, access-controlled location for any backup containing customer data.

## Administration and rollback

`GET /qa-admin/orders` and `GET /qa-admin/orders.csv` accept the administrative token via the Authorization Bearer header. Use an authenticated API client on a trusted device. Keep the token out of URLs, shell history and shared exports. Results are paginated by sequence. The JSON response includes `next`. The CSV response includes `X-Next-Cursor` if another page exists. Request the next page with `?after=<cursor>`. CSV fields that could start a spreadsheet formula are neutralized.

For a QA regression, revert the Worker deployment and retain the D1 database. For a later production rollout, record the previous domain destination and Worker version before cutover. If checkout breaks, restore the previous working destination or Worker version as appropriate. Preserve orders written during the cutover and reconcile by request ID before any replay. Restore a database recovery point only for a data incident, after preserving and accounting for later orders. Any production deployment and DNS cutover require separate explicit approval.

## Resume checkpoint

The implementation and local D1 workflow are on `qa/d1-orders`. No hosted D1 database ID or hosted checkout verification has been recorded. The existing Cloudflare deployment workflow on `develop` uses `WOODELA_QA_CLOUDFLARE_TOKEN` and `WOODELA_QA_CLOUDFLARE_ACCOUNT_ID` to deploy the existing QA Worker. The scope of that secret for D1 has not been verified.

Resume with one QA-only GitHub Actions authorization check using those existing credentials. Read the existing local D1 workflow result before rerunning it. Reuse the exact QA database if it already exists. Provision or migrate only that database if the existing token is authorized. Stop on authorization failure and record the exact failing operation. Before deploying, prevent the legacy preview workflow from overwriting the same QA Worker. Then verify hosted checkout and real Turnstile with synthetic data. Production, DNS, mail and billing are outside this run.
