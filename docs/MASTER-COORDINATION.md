# Superior ProConnect — Master Coordination Register
Shared authoritative coordination document: branch spc2-master-records, docs/MASTER-COORDINATION.md.
Read latest revision before work; update after each verified change using current file SHA. On conflict reread and reconcile. Do not overwrite another actor's entries. Keep credentials, private customer details and contact identifiers out of this file.
## Ownership and release
Chat: payment integration, Master Records authority, combined integration, Cloudflare release and live verification.
Dot: Manager duties, recruitment research and approved draft preparation; coordinate changes with Chat.
Oscar: exact outreach approvals, financial exceptions and owner decisions.
Official production: superior-proconnect-2-workers-production; https://superior-proconnect-2.superiormandr.workers.dev/
Dot tested baseline: 1812ad351ff436704bbaf47cca2ab1bd6e345995; 140 tests reported by Dot, not independently rerun.
## Work register
| ID | Owner | Work | Status |
|---|---|---|---|
| PAY-01 | Chat | Verified payment lifecycle, entitlement writers, receipts, 14 packages | Incomplete |
| MGR-01 | Chat | Version-pinned private Manager bridge and daily report trigger | Staged by Dot; not live verified |
| EST-01 | Chat | Site B feedback integration; Site A and Automotive feedback | Site B staged; other divisions incomplete |
| REC-01 | Chat | Master Records outreach authority and atomic deduplication | Incomplete; sending blocked |
| REC-02 | Dot | Prospect research and drafts | No sending without exact owner approval and verified authority |
| REL-01 | Chat | Reconcile branches, checkpoint, combined tests, rollout and rollback | Pending |
| MSG-01 | Chat | Owner email/SMS delivery | Unverified; no purchases |
## Update protocol
Append dated UTC entries with actor, work ID, source commit, actual change, tests executed/results, deployment version if any, blockers and next owner. Distinguish proposed, implemented, tested and live verified. No duplicate outreach or automatic follow-up. No paid tools. Preserve existing login, Personal AI, voice and data. Never infer deployment from tests.
## History
- Initial register created by Chat; source handoffs reviewed, no production deployment in this update.
- 2026-12-10 05:55 UTC — Dot — HANDOFF-01 (MGR-01, EST-01, REL-01). Source: [Dot branch commit `1812ad3`](https://github.com/superiormandr-star/Handymanservicesapp/commit/1812ad351ff436704bbaf47cca2ab1bd6e345995). Implemented screening-backed routing and owner publication, Site B feedback and private complaints, versioned acceptance and an explicit fourth-estimate rule, daily in-app snapshots, and a fail-closed Master Records outreach check. Dot ran 140 automated tests and local three-Worker/mobile checks at 360/390/430 px. Synthetic data only; no production deployment. [Per-duty handoff](https://github.com/superiormandr-star/Handymanservicesapp/blob/dot/proconnect-membership-workflows/docs/dot-manager-operational-duties-2026-12-10.md). Next: Chat reconciles and rolls out the private Manager bridge, daily trigger, and remaining Site A/Automotive feedback and routing after combined tests and checkpoint.
- 2026-12-10 05:55 UTC — Dot — PAY-01 / MSG-01. No payment or messaging changes made. Five recurring package mappings, verified billing data, and final integration remain Chat’s ownership. An existing Outlook connector self-test is not proof that the live Manager can send; the Manager email path and direct owner SMS delivery remain unverified. Next: Chat verifies the owner delivery channel(s) without changing forwarding or buying service without authorization.
- 2026-12-10 05:55 UTC — Dot — REC-01 / REC-02. Ten prospects researched and an initial draft packet delivered privately; no prior contact, approvals or sends claimed. Dot’s read-only check does not authorize outreach. Next: Chat supplies the authoritative Master Records history/opt-out/approval and deduplication service; Dot checks the shared record and waits for Oscar’s exact recipient/message approval before outreach. No external sends, automatic follow-ups or paid tools.

- Owner directive — MSG-01: prioritize private Manager outbound owner notifications via connected Outlook to superiormandr@gmail.com. SMS deferred pending TextNow. Scope is owner alerts and daily reports, not external outreach. Existing Outlook connector self-test does not establish live Manager delivery; implement scoped authenticated sender, deduplication and verify actual delivery before activation. No paid services or forwarding changes.

- Chat — PAY-01 / REL-01: release commit `7a728ff96ad4c4db49cda98278de8db6b5c6c2b4` wires lifecycle and projection behind SPC2_BILLING_LIFECYCLE. Gate remains off; binding writer, expiry enforcement, concurrency and refund ordering tests remain required. No production deployment or charges. Vercel isolation assigned separately; Chat did not change Vercel.

- 2026-12-10 06:25 UTC — Dot — REL-VERCEL-01 (owner-authorized Vercel isolation). Vercel's `superior-proconnect` project was disconnected from `superiormandr-star/Handymanservicesapp`; the Git settings then reported the project was not connected and could not set up deploy hooks. There were no deploy hooks and the project-scoped webhook list returned zero. Submitted a project pause and preview-build disable, and verified its Vercel Authentication setting was enabled. Checked four recent unauthenticated previews: each redirected to Vercel authentication. Revoked one existing per-preview public sharing grant; left the project automation bypass credential unchanged under the owner’s no-credential-deletion instruction, so do not claim complete coverage for holders of that key. GitHub-side app access was not changed; only repository-specific access should be removed after verifying GitHub administration, never the whole installation. Cloudflare health returned HTTP 200 with D1 connected; Cloudflare Workers Builds still points to the same GitHub repository and official `superior-proconnect-2-workers-production` branch. No changes to Chat’s release branch, Cloudflare, or payment settings; no deletion of repositories, branches, deployments, databases, or credentials. Watch this register commit and normal GitHub activity for any unexpected Vercel preview.
