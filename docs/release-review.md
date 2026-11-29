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

1. Complete HTTP staging checkout with a development-only storefront copy. Use the owner-only Apps Script deployment and the dedicated test spreadsheet. Confirm server totals for paid and free shipping, the duplicate and network recovery cases, and the WhatsApp message. Verify the staging identifier is absent from the storefront diff and run Store checks.
2. Record the current production commit and verify it matches the live Pages deployment. Review PR #5 and obtain explicit owner approval. Merge the approved PR and monitor GitHub Pages. Keep the production Apps Script deployment and sheet configuration in place.
3. After Pages reports success, verify the public HTTPS homepage, representative product details, cart math and policies. Check the production service's read-only health response. Avoid submitting synthetic orders or sending WhatsApp messages from production.
4. If the release breaks buying or deployment, revert the PR's merge through GitHub and let Pages rebuild from the previously verified source. Recheck the live URLs and read-only service health. Preserve all order rows and review any pending order by its request identifier before retrying.

## GitHub OIDC live checkout verification

GitHub Actions run 46295345358 completed successfully on develop. Its browser loaded the storefront through a runner-local QA server, which authenticated to the Google Sheets API via GitHub OIDC and the QA service account. The short-lived OAuth access token was supplied only to the runner. No service account key, paid hosting, or change to the production Apps Script or spreadsheet was required.

The test spreadsheet tab `Checkout API QA 46295345358-1` contained exactly two rows after both requests were replayed. The server wrote and read back WD-261129-1001 (EGP 435 subtotal, 60 shipping, 495 total) and WD-261129-1002 (EGP 1000 subtotal, 0 shipping, 1000 total). Chromium recovered from an interrupted status response, rendered each verified number, and checked the WhatsApp destination and prefilled text without opening or sending it. The QA server rejected a client-supplied total inconsistent with its catalogue prices.

This verifies checkout over HTTP through the isolated Sheets API adapter. The production Apps Script remained in place and was not sent a synthetic order. Production merge and deployment still require owner approval. The OIDC job checks the exact repository and develop ref before requesting credentials. Successful authentication proves that this identity is permitted by Google but does not independently audit the provider's rejection of other identities.
