# Superior AI Business Manager

One Cloudflare Worker serves Command Center, ProConnect One, ProConnect Two and the standalone owner panel. The Worker stores chat, business memory, reminders, call intake and approval decisions in namespaced D1 tables. The model can help prepare documents, schedules and correspondence using the available context. Owner review records the decision and leaves any sending, payment, publication or deletion to the owner.

## Deployment

Apply `schema.sql` to the manager D1 database. Bind it as `DB`, the existing Command Center D1 database as `COMMAND_DB`, and ProConnect Two's D1 database as `PROCONNECT_TWO_DB`. Bind Workers AI as `AI`, set `AI_MODEL`, and keep `MANAGER_PROXY_SECRET` in secret storage. Enable an hourly Cron Trigger if scheduled operational checks are wanted. Only status aggregates are shared across apps. Null means the source does not supply the record type.

On Vercel, set `MANAGER_ENDPOINT` to the Manager Worker origin and `MANAGER_PROXY_SECRET` to the corresponding encrypted secret. The owner consoles authorize the owner through the existing admin token. The manager can read the aggregate endpoint from the configured `PROCONNECT_ONE_URL` after the integration branch is deployed there.

The two Cloudflare owner consoles use `host-adapter.mjs`. Supply the native owner-session validator and the script in `public/business-manager.js`. Bind `BUSINESS_MANAGER` to the Manager Worker and store the proxy secret. `integrate-worker.mjs` prepares a wrapped module from an existing bundled Worker. Review the current production version and test in a version preview with the original assets and bindings before promotion. ProConnect Two serves the existing Opportunity Engine and embedded assistant together at `/opportunity/manager`. Its original `/opportunity` asset is still available. The Command Center target is `/owner`.

The standalone mobile path is `/owner`. Protect the standalone origin with a Cloudflare Access owner policy and set `MANAGER_ACCESS_TEAM`, `MANAGER_ACCESS_AUD`, `MANAGER_ACCESS_EMAIL` and bundle `public/business-manager.js` into the Worker entry module as `PANEL_SCRIPT`. The standalone Worker validates the signed Access assertion and owner email. Protect the widget's script, manifest and panel API on the same origin. Keep the Vercel proxy and provider webhooks reachable over their service origin, outside the Access policy.

## Provider setup

| Capability | Required setup |
| --- | --- |
| Superior M&R Gmail search, message reads, labels and drafts | `MANAGER_GMAIL_CLIENT_ID`, `MANAGER_GMAIL_CLIENT_SECRET`, `MANAGER_GMAIL_REFRESH_TOKEN`. Use authorization for the intended mailbox and Gmail modify permission. |
| ProConnect Outlook inbox, message reads, categories and drafts | `MANAGER_OUTLOOK_CLIENT_ID`, `MANAGER_OUTLOOK_CLIENT_SECRET`, `MANAGER_OUTLOOK_REFRESH_TOKEN` and optional `MANAGER_OUTLOOK_TENANT`. Request delegated Microsoft Graph Mail.ReadWrite and offline_access for the intended mailbox. |
| Superior M&R Calendar | `MANAGER_GOOGLE_CALENDAR_CLIENT_ID`, `MANAGER_GOOGLE_CALENDAR_CLIENT_SECRET`, and `MANAGER_GOOGLE_CALENDAR_REFRESH_TOKEN` with read-only access. |
| Active federal solicitations | `SAM_API_KEY`. Returns active solicitations with a future response deadline and links to the original notices. |
| Parts and materials | Existing `GOOGLE_SEARCH_API_KEY` and `GOOGLE_SEARCH_ENGINE_ID`, or `BRAVE_SEARCH_TOKEN`. The browser opens source links. |
| Phone answering and intake | `TWILIO_AUTH_TOKEN` and `TWILIO_ACCOUNT_SID`. Point a Twilio Voice number's incoming webhook to `POST /phone/answer` on the Workers service origin. Configure `PHONE_FORWARD_TO` only with a verified destination that will not loop back to the incoming number. `TWILIO_VOICE` controls the TwiML voice. A signed callback records a single message per call and shows it in the owner panel. |

Provider secrets belong in deployment secret storage. Verify the actual accounts and run owner-approved provider tests before relying on results. The phone flow uses a scripted greeting and speech-to-text intake. Conversational phone AI, SMS delivery and device push require further integration. Until an outbound notification channel is verified, reminders and phone intake are visible inside the owner panel.

Run `npm test` against the ProConnect checkout. The manager test file uses the Node SQLite module, so use Node 22.13 or newer for the suite.
