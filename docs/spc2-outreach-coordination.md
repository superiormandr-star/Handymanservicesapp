# Shared recruitment and outreach register
All Chat, Dot and Manager outreach must use one authoritative register before sending. Until shared access and enforcement are installed, do not independently send recruitment messages.
- Permanent prospect ID, UTC creation/update timestamps, normalized verified contact identifiers, division, source, assigned recruiter, consent and contact restrictions.
- Deduplicate across divisions and agents by normalized email/phone and reviewed business identity. Never bypass suppression by creating another record.
- Append contact attempts, channel, timestamp, campaign ID, actor, outcome and approved next follow-up.
- Global do-not-contact overrides campaigns and all channels; honor opt-outs immediately.
- Require owner-approved campaign and an atomic server-side send reservation to prevent concurrent duplicate outreach. Ambiguous send outcomes require reconciliation, not automatic retries.
- No unsolicited repeated follow-ups; proposed default at most one follow-up after seven days without response, only when lawful and owner-approved. No follow-up after refusal.
- Master Records Center indexes prospect and outreach records; restrict contact details to authorized operators.
- No automatic sending until shared access, consent checks, suppression and concurrency tests pass.
