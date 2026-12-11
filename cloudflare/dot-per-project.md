# Per Project Managed Bid Desk
This additive Bids workflow uses the same authenticated customer identity as the customer account portal, but does not rely on a monthly customer or professional membership. It does not create an invoice, mark a payment received, accept payment, submit a bid or decide that a bid was awarded. The stored amounts are estimates based on the stated project value. Existing payment code is out of scope.

## Worker wiring
Add the exported `dotPerProjectApi` to the existing Worker using the existing `lookupDotCustomer` adapter and original owner gate as `{customerIdentity: lookupDotCustomer, ownerAuthorized: sessionAuthorized}` behind the disabled-by-default Per Project flag. Place it before the generic /api fallback and preserve surrounding routes. The adapter takes the request and environment and returns a verified customer with an ID (or `null`); it must not treat caller-provided IDs as verified identity. The route does not read or return the customer key. The owner queue reuses the existing HttpOnly owner session; its same-origin writes supply the existing `x-spc2-session: 1` header.

- `GET /api/bids/per-project`: authenticated customer's most recent 100 requests.
- `POST /api/bids/per-project`: same-origin JSON. Requires a UUID `submissionId`, `title`, `location`, `scope`, and positive integer `projectValueCents`. `bidDueDate` is optional YYYY-MM-DD; this is planning information, not an official bid deadline. An identical retry is idempotent; changed data with the same reference returns 409.
- `GET /api/bids/per-project/:id`: authenticated customer's request only.
- `POST /api/bids/per-project/:id/withdraw`: same-origin and own request only; never issues payment or refund.
- `/dot-per-project.html`: public fee calculator and protected project request form. The current tab's existing account key works; manual private-key access also works. The estimate is 1% upfront and 1% only if awarded. The success fee estimate assumes an award at the value entered; the final fee would use the awarded value.

- `GET /api/owner/bids/per-project` and `GET /api/owner/bids/per-project/:id`: authenticated owner queue and private detail with verification history and separately tracked upfront/contingent estimates.
- `POST /api/owner/bids/per-project/:id`: same-origin, authenticated owner only. Confirm `verified: true` and enter a `verificationReference` to move from requested to in progress or from in progress to awarded/not awarded. The award decision additionally requires actual integer `awardedValueCents`; the 1% success calculation uses that value. An exact repeated decision is idempotent. Arbitrary state changes and client-provided fees are rejected.
- `/dot-per-project-owner.html`: owner queue. It does not implement its own authentication or request an owner token. Make the asset Worker-first and enforce the existing owner session for this shell if it must not render signed-out. No protected data is bundled in the HTML.
- Customer can withdraw before work is in progress. Outcome state appears in their private list without the owner's verification notes. Database triggers tie immutable history and fee-state changes to the primary update; no award leaves the original upfront calculation but clears the contingent fee. No state or amount confirms actual money moved.

Use `dot-customer.sql` before `dot-per-project-schema.sql` in isolated staging. Smoke test direct access and a cross-customer access denial. Verify intake, owner review and delivery before advertising this as an operational service.

No production migration, deployment, or payment-related change is part of this draft.
