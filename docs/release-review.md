# Release review

- GitHub Actions Store checks: two successful runs (46286982501 and 46286979990).
- Approved catalogue and shipping rules preserved.
- Preview checkout guarded by official HTTPS hostname.
- Before merging: verify mobile and desktop rendering, Lighthouse, and checkout using an isolated backend. Never submit test orders to production.
- Obtain owner approval before merging PR #5.

## Develop verification on 2026-11-29

- Preserved all 11 catalogue entries and original product files, verified against main. Added smaller display derivatives while retaining the originals for full-size viewing.
- Fixed the layout shift caused by switching from the large-card carousel to the grid after first paint. Also fixed the overlap between the purchase button and bottom navigation on mobile product pages.
- Added a WhatsApp confirmation link after verified checkout. The prefilled message contains the order number. Customers still pay on delivery.
- Static checks passed. All 14 sitemap pages have matching canonical URLs and descriptions. All 11 Product offers match catalogue names, prices and EGP currency. Sitemap image targets exist and robots.txt references the sitemap. Legacy review pages retain their noindex tags.
- Browser tests passed at 360, 390 and 1440 CSS pixels. Tested product detail links, quantities, totals, the EGP 60 shipping fee, free shipping at exactly EGP 1000, and required fields. Checked for page JavaScript exceptions and horizontal overflow at these widths.
- Browser tests replaced Apps Script POST and status requests with an in-memory fixture. Tested verified success, rejection, a mismatched total and a successful status retry without another POST. The preview hostname issued zero checkout requests. No production Sheets writes or WhatsApp messages were sent.

| Page | Profile | Lighthouse performance before | After | LCP before | After | CLS before | After |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Home | Mobile | 53 | 90 | 6.7 s | 3.5 s | 0.784 | 0.003 |
| Home | Desktop | 71 | 100 | 1.6 s | 0.7 s | 0.675 | 0.003 |
| Breakfast mosaic | Mobile | — | 84 | — | 4.6 s | — | 0.005 |
| Breakfast mosaic | Desktop | — | 99 | — | 0.8 s | — | 0.003 |

Lighthouse 13.6.0 lab runs against the static build. Accessibility, best practices and SEO scored 100 on both pages and device profiles in the final runs. Mobile load time remains the main performance opportunity, especially on product detail pages.

## Isolated Google test and follow-up

- A copy of the existing Apps Script order logic ran inside a private test spreadsheet with access scoped to that file. The spreadsheet recorded a PASS and exactly two new order rows. The recorded subtotal, shipping and total were EGP 435/60/495 and EGP 1000/0/1000. Repeating the first request returned the same order number without a third write. The status response recovered the order after its cache entry was cleared. An incorrect total was rejected.
- Re-ran the isolated browser suite at 360, 390 and 1440 CSS pixels. The WhatsApp link had the expected business destination and the exact prefilled message with the verified order number. The test inspected the link without opening WhatsApp or sending anything.
- Reduced startup layout work by using the hero intersection observer and skipping carousel measurements in grid view. In a matched Lighthouse comparison with gzip enabled, home mobile LCP was 2.9 s versus 3.0 s before the change and the performance score moved from 90 to 95. Home desktop performance was 100. Mobile product-page LCP was 4.3 s. The 2.5 s mobile target remains open. Design and image assets were preserved.
- The release storefront references the production service only and continues to block order transmission on preview hosts. No test links or sheet settings were added to the storefront files.

## Release gate

Ready for owner review in PR #5. The editor-trigger test verified real Google Sheets writes and status retrieval. It did not request the web app over HTTP. The private editor-bound script cannot access its active spreadsheet when served as a web app. The later GitHub OIDC verification below completed HTTP end-to-end checkout against isolated storage. Review that result before publishing. Production merge and deployment require owner approval.

## Publishing and rollback

1. Before approving deployment, select a host that allows ecommerce. Keep GitHub for source and CI. The current custom domain serves via GitHub Pages and its usage policy disallows this use.
2. On the selected host, prepare a private preview from the exact approved commit and ensure the published file list excludes legacy QA and snapshot pages. Record the current DNS values, DNS TTL, TLS status, production storefront revision and Apps Script deployment before any cutover.
3. After owner approval, cut over the domain to the reviewed host. Verify HTTPS, canonical pages, cart calculations, read-only Apps Script health, and the purchase experience. Use isolated QA for synthetic writes.
4. On regression, redeploy the last verified build on the approved host. Revert candidate code through a reviewed Git revision if needed. Use the recorded DNS values for migration incident recovery only with the owner's coordinated decision, keeping the ecommerce hosting policy in view. Preserve all live order rows and verify pending requests before retrying.

## GitHub OIDC live checkout verification

GitHub Actions run 46295345358 completed successfully on develop. Its browser loaded the storefront through a runner-local QA server, which authenticated to the Google Sheets API via GitHub OIDC and the QA service account. The short-lived OAuth access token was supplied only to the runner. No service account key, paid hosting, or change to the production Apps Script or spreadsheet was required.

The test spreadsheet tab `Checkout API QA 46295345358-1` contained exactly two rows after both requests were replayed. The server wrote and read back WD-261129-1001 (EGP 435 subtotal, 60 shipping, 495 total) and WD-261129-1002 (EGP 1000 subtotal, 0 shipping, 1000 total). Chromium recovered from an interrupted status response, rendered each verified number, and checked the WhatsApp destination and prefilled text without opening or sending it. The QA server rejected a client-supplied total inconsistent with its catalogue prices.

This verifies checkout over HTTP through the isolated Sheets API adapter. The production Apps Script remained in place and was not sent a synthetic order. Production merge and deployment still require owner approval. The OIDC job checks the exact repository and develop ref before requesting credentials. Successful authentication proves that this identity is permitted by Google but does not independently audit the provider's rejection of other identities.


## Final pre-publication review

| Area | Result |
| --- | --- |
| Catalogue and layout | Homepage, both collections and all 11 product pages passed browser checks at 320, 390 and 1440 CSS pixels. No horizontal overflow, eager image errors or page exceptions. All 11 product purchase links use the matching catalogue SKU. |
| SEO | All 14 pages have one H1 and a matching canonical. Product names, prices and currency agree with the catalogue and structured data. Sitemap and robots checks passed. This is a technical review of the candidate, with Search Console indexing outside this check. |
| Lighthouse | Home mobile 95 performance / 2.9 s LCP. Desktop 100 / 0.6 s. Breakfast mosaic mobile 86 / 4.3 s and desktop 100 / 0.8 s. Accessibility, SEO and best practices scored 100 in all four lab runs. Mobile LCP remains above the 2.5 s target. |
| Checkout | Follow-up run 46295857641 wrote and read back exactly two unique orders in its private tab. Paid and free shipping, server-side expected total validation, recovery from an interrupted status response, duplicate submissions and the WhatsApp link all passed. No WhatsApp messages sent. |
| WIF | Pinned the Google auth action to its v3.0.0 commit. Push from develop authenticated successfully. Google explicitly rejected the PR merge ref via the provider attribute condition in run 46295862523. Another repository was not used to mint a live credential or independently tested. Review the provider and service-account binding with a Google Cloud IAM read-only view before claiming full denial coverage. |
| Production order service | The production endpoint returned its read-only health response with HTTP 200. The Apps Script implementation previously reviewed recalculates the catalogue total, validates inputs, uses a request ID and a lock, and excludes customer details from status output. The exact immutable version served at the deployment URL, production spreadsheet permissions and retention were not independently verified. No production POST was sent. |
| Abuse protection | Server-side price checking and duplicate-order handling are distinct from anti-abuse. The reviewed production source has a honeypot and temporary phone-based throttling. Effective protection against sustained automated submissions was not verified. Treat stronger server-side rate limits or a verified anti-abuse control as a production gate. |
| Privacy and store policies | Clarified what the checkout collects, that orders are stored in Google Sheets, that the prefilled WhatsApp text carries the order number, and how to request a correction. Shipping, COD and return terms are visible. The Egyptian Consumer Protection Agency guidance confirms the stated 14-day and 30-day periods with exceptions. |
| Contact | WhatsApp resolved to its send page without sending. Instagram and TikTok URLs returned HTTP 200. Facebook redirected an anonymous check to login. Ownership, inbox delivery and social profile contents were not independently confirmed. |
| Running costs and hosting | The QA run used a standard GitHub-hosted runner for a public repository and the Google Sheets API. Both offer no-charge usage for this configuration. Apps Script and Sheets impose quotas. No new paid instance was provisioned. Ecommerce hosting that permits this use remains a release gate. |

Official references: [GitHub Pages usage policy](https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits), [GitHub Actions billing](https://docs.github.com/en/actions/concepts/billing-and-usage), [Sheets API quotas and pricing](https://developers.google.com/workspace/sheets/api/limits), [Apps Script quotas](https://developers.google.com/apps-script/guides/services/quotas), [Google federation controls](https://docs.cloud.google.com/iam/docs/workload-identity-federation-with-deployment-pipelines), and [Egyptian Consumer Protection Agency returns guidance](https://cpa.gov.eg/ar-eg/بيانات-اعلامية/ArtMID/654/ArticleID/6790).
