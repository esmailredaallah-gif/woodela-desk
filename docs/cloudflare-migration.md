# WOODELA Cloudflare migration and QA

## Hosting choice

Use Workers Free with Static Assets for this storefront. Pages Free is suitable for most static stores, but its default HTML normalization changes the established .html URLs. Workers can serve those exact paths with `html_handling = "none"`. The only Worker code in this preview maps the root URL to index.html. Static assets are unmetered. Worker execution is subject to 100,000 requests per day and 10 ms CPU per request. Pages Free publishes 500 builds per month and supports 20,000 assets. Cloudflare advertises a no-card route for Workers Free. Confirm that the actual account remains on Free before any deployment. The Self-Serve Agreement bars collection of card information on Free properties. WOODELA uses cash on delivery. No new paid service is required by this plan.

GitHub remains the source for branch development and CI. The preview package contains 14 public pages with unchanged paths and canonical tags. It excludes legacy QA pages and the live checkout endpoint, and sets preview noindex headers. Its primary product display images are responsive. Product zoom, structured metadata and sharing still use the originals. Build with `python scripts/build_cloudflare.py` using Pillow 13.0.0. Preview using `wrangler dev --config cloudflare/wrangler.toml`. After Cloudflare account authentication, this configuration can be deployed to a separate QA workers.dev hostname without a custom domain. Leave the paid plan and automatic production deployment disabled.

## Cutover and rollback

The claimed preview served extensionless paths after redirecting the original
`.html` URLs. Deploy the checked-in Wrangler configuration to the claimed
Worker and verify it externally before using it as a cutover candidate.
`html_handling = "none"` keeps the original public URLs. The Worker redirects
known extensionless links to their existing `.html` pages with a 301 and
preserves query parameters. Unknown product paths return 404. The root page
remains canonical at `/`. The preview workflow verifies the full URL set,
redirects and sitemap.

- Review the exact approved build on a workers.dev hostname. Keep preview noindex and the QA link away from search indexes. Production packaging must use live robots directives and an independently approved production checkout configuration.
- Export the registrar DNS zone, TTLs, DNSSEC/DS state and the Dynadot email configuration. Public read-only checks show Dynadot nameservers, MX `0 webhost.dynadot.com.`, Dynadot SPF, a DMARC record, and a GitHub Pages www CNAME. Verify DKIM selectors and any forwarding, domain verification or mail subdomains in the current provider. Preserve all mail and other non-web records. Leave mail records DNS-only.
- After approval, stage Cloudflare DNS with an exact copy of mail/non-web records and arrange an approved nameserver change for a Workers Custom Domain at woodela.com. Keep www on the intended canonical redirect. Verify HTTPS, all existing /products/*.html URLs, sitemap, robots, Search Console TXT and actual inbound/outbound email delivery. No DNS or mail changes are included in this branch.
- Record the previous release, Worker version, DNS records, expiry/TTL and checkout deployment. For a regression, roll back the Worker to the previous compatible version, verify both storefront and mail again, and preserve order rows. Use DNS rollback only as an owner-approved migration recovery. No routine deployment should redeploy or rewrite the production sheet.

Use two checkpoints for the initial migration. First move only DNS authority
after approval, retaining the existing web origin and validating mail. After
that stabilizes, replace only the web records with the approved Custom Domain.
If the first Worker release fails, detach its Custom Domain and restore the
recorded web records in the active zone. If the DNS migration itself fails,
restore the registrar's previous nameservers and the matching DS state, while
keeping both zones available during propagation. For a later release rollback,
select the previous tested Worker version. Keep real checkout writes disabled
on every review hostname.

## Orders, privacy and anti-automation

The isolated Sheets test verifies genuine writes, server pricing, duplicate handling and recovery. The production endpoint previously answered a read-only health request. This does not attest to the exact production version, spreadsheet ACL, retention or live abuse limits. Before launch, use the Google Sheet sharing and Apps Script deployment settings to verify Restricted access, the named minimum editors and deployment linkage. Confirm an owner-approved retention period and deletion process, including backups, warranty and accounting constraints. Do not enumerate or change customer rows for this audit.

The candidate `scripts/apps-script/turnstile.gs` adds server-side validation with managed-mode Turnstile Free. It checks success, exact hostname and checkout action, rejects missing/oversized tokens and fails closed on provider/network errors. Test the whole integration with Cloudflare dummy keys and a separate spreadsheet. The current storefront never enables this candidate on production. Before activating it, put the secret in Apps Script Script Properties, render the managed widget on checkout with action `checkout`, send the token in the POST body, and invoke verification at the existing write path itself. For idempotent retries, match an already verified request ID and request fingerprint first, and validate a fresh token before the first write only. Confirmation/status stays read-only. Enforce this at the existing public Apps Script entry point so the browser and alternate entry points share the same check. Existing validation of catalogue prices, shipping and order limits remains authoritative. A separate edge rate limit is useful only for traffic traversing that edge and does not replace server validation. Review quota load and false positives before a live rollout.

References: [Workers asset pricing and limits](https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/), [Workers limits](https://developers.cloudflare.com/workers/platform/limits/), [Pages limits](https://developers.cloudflare.com/pages/platform/limits/), [Cloudflare terms](https://www.cloudflare.com/terms/), [Workers HTML routes](https://developers.cloudflare.com/workers/static-assets/routing/advanced/html-handling/), [Turnstile validation](https://developers.cloudflare.com/turnstile/get-started/server-side-validation/), [Cloudflare DNS migration](https://developers.cloudflare.com/dns/zone-setups/full-setup/setup/).

## Turnstile release sequence

The checkout widget is activated by a public site key. The QA server injects
Cloudflare's public dummy site key and checks Siteverify before reserving any
new order ID. It retains the existing fingerprint-based retry and reads back
from the isolated spreadsheet. Do not put a real Turnstile secret in the
storefront, repository, or build output.

Before production activation, create a managed Free widget restricted to the
official checkout hostname and configure its secret in Apps Script properties.
Stage the same guard in a new Apps Script version and test on an isolated
spreadsheet first. Require server validation before any new write and check
the hostname and checkout action. An existing request ID may return the
same order only if the canonical payload matches, without redeeming its
token again. Keep the pricing and spreadsheet lock in force. Reserve a new
order number only after security and price checks pass.

Review the current production web app and storefront as a pair before
publishing. Publish the matched versions in a coordinated window, keeping the
previous storefront and Apps Script deployment version 3 available for rollback.
Treat the Worker for woodela-qa as a review site with checkout disabled.
Retain Dynadot mail, including default._domainkey CNAME to
clients._domainkey.webhost.dynadot.com., and recheck mail after DNS changes.
