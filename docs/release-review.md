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

## Release gate

Ready for owner review in PR #5. The repository has the production Apps Script endpoint but supplies neither the source nor a staging endpoint paired with a test spreadsheet. A real isolated Google Apps Script and Sheets test must verify one row per request ID, server-side totals, status lookup and repeat submissions against the test spreadsheet before publishing. Production merge and deployment require owner approval.
