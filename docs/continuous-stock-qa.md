# WOODELA continuous selling
Owner decision supersedes the draft opening stock of 132. Do not apply the
opening-stock routine to production. Keep products in the shared catalog with
NULL stock where availability is supplied on demand. Existing per-request quantity
validation and authoritative pricing stay in force. Orders still record SKU
quantities and use the same retry identifier to prevent duplicate recording.
This test does not change prices, availability, notification routing, or
historical orders in production. Never ship WD-261202-1005. Its test classification
and deployment of the owner notification retry remain separate approvals.
