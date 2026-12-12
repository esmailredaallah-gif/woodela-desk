# Storefront SEO QA, 2026-12-12

The QA baseline is f1cc1ece619aba27dcba537dd5f27d21269b7191. Do not publish this tree wholesale. The live storefront has newer tracking and homepage changes. Port the offer and font changes onto verified active source.

GitHub Actions run 48643488105 verified storefront version a44f325e-f327-4285-b4ba-1af28a586025 on December 10. Run 48904194742 received HTTP 401 reading Cloudflare deployments. The historical ID is unverified for rollback. Before deploying, archive the current deployment traffic split, exact modules, asset references and binding configuration privately and verify restoration. Restore the saved version split immediately on a material regression and check the live pages and active deployment again.

Local Chromium used a public HTML snapshot with proposed metadata and font preloads applied, local assets, synthetic consent and blocked external requests. Font and image responses had 350 and 120 ms delays. Values below sum unexpected layout shifts during initial load. One sample per page and viewport, no field data. Pixel queue checks covered PageView, ViewContent, AddToCart, InitiateCheckout and one synthetic Purchase with duplicate and mismatched total rejection.

| Page | 390 before | 390 after | 1366 before | 1366 after |
|---|---:|---:|---:|---:|
| index.html | 0.002791 | 0.000000 | 0.003551 | 0.000000 |
| products/breakfast-metal.html | 0.005853 | 0.005853 | 0.002547 | 0.002547 |
| products/breakfast-mosaic.html | 0.005554 | 0.005554 | 0.002570 | 0.002570 |
| products/leaf-duo.html | 0.004933 | 0.004933 | 0.002557 | 0.002557 |
| products/melamine-ornate.html | 0.004879 | 0.004879 | 0.002544 | 0.002544 |
| products/metal-duo.html | 0.004901 | 0.004901 | 0.002549 | 0.002549 |
| products/rope-handle.html | 0.005351 | 0.005351 | 0.002529 | 0.002529 |
| products/snack-four.html | 0.005447 | 0.005447 | 0.002542 | 0.002542 |
| products/snack-small.html | 0.005435 | 0.005435 | 0.002539 | 0.002539 |
| products/steel-pattern.html | 0.004847 | 0.004847 | 0.002535 | 0.002535 |
| products/tissues.html | 0.006782 | 0.006782 | 0.002737 | 0.002737 |
| products/woodgrain-duo.html | 0.004868 | 0.004868 | 0.002540 | 0.002540 |
