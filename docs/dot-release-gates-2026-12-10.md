# Superior ProConnect release gates (December 10, 2026)

Baseline: release eaf1833810d3226497f12dc5c9528b37d7f08c43; Cloudflare-connected production source a70394a29e7ce10cc47b7208fd8b3b2bf54f8ea3. No production change is implied by this document.

## Rollback checkpoints
- ProConnect 2: c71add3f-6ba3-4136-ace4-a8f5c590108e.
- Private Manager: 26717e9d-f5bb-4cb2-bf36-0d2b308273d8.
- Command Center: ea3412e8-b1d6-4320-8a67-5ef29f82821e.
- Reconfirm active versions, trigger and schema before each rollout. Use an additive D1 schema only. Do not overwrite tables, import old credentials, or restore D1 over live customer data as part of code rollback. Pause feature flags, redeploy the prior version, and revert the triggering change on the release source; use the recorded baseline only if it still preserves all legitimate live changes. Verify owner sign-in, Personal separation, homepage, health and existing customer paths after rollback. No real transactions in smoke tests.

## Promotion checks
- Cloudflare Builds runs npm test on the exact official production branch before its deploy command. Publishing to the release branch is not a Cloudflare deployment.
- The combined release needs additive migrations before feature gates can be enabled. Specifically the isolated SQL suites exercise the customer posting, screening, Site B, membership center, feedback, policy, owner report and billing cursor tables. The production schema inventory showed core tables plus existing customer accounts, not these new workflow tables. Never treat table existence as verified runtime entitlement data.
- The private Manager/Command Center overlays require exact pinned Worker sources and service bindings. An isolated three-Worker Workerd run exercised the owner entry, private service hop, sanitized report and screening queue at 360/390/430 px; it used synthetic credentials, model output and an in-memory database. It is not a physical Samsung validation or a production sign-in.
- Recurring provider plan shape was tested with fixtures for all 14 catalog entries. Live terms, membership coverage for all identities, receipts and verified customer/Site B entitlements are not inferred from catalog validation. Keep the new billing lifecycle off until these are wired, tested and verified. Do not silently shift existing checkout URLs or enrollment behavior while billing is unverified.
- Master Records indexing is not recruitment sending authority. Unbound authority fails closed. Owner-only Gmail/Outlook notifications, recipient approvals, provider account verification, and live authorization must be verified independently. No fallback sends, real charges, SMS or telephony changes.
- Keep Site A and Automotive public bidding disabled until their verified bid writers, exact approved credits and package eligibility are available. Feedback flags require verified estimates and a private authenticated participant. Do not let this release create generic subscriptions or expose customer contacts.
