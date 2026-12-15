# Architecture

## Stack

| Layer | Technology |
|-------|------------|
| Frontend | React 18.3 + TypeScript 5.6 |
| Build/dev server | Vite 5.4 on `http://localhost:5173` |
| Styling | Tailwind CSS + shadcn-style UI primitives in `src/components/ui/` |
| Backend | Express 5 + `tsx`, running on `http://localhost:3001` |
| Data | Postgres via Neon/Docker — Drizzle ORM + `node-postgres`; pglite in tests. Tables grouped into 6 domain schemas — `parliament` / `auth` / `email` / `letters` / `analytics` / `config` (see `data-schema.md`). `src/data/*.json` for static content only |
| External data | oknesset.org REST API, Knesset OData API (bills/committees/MKs), Knesset website (MK activity), Calendly API (Meet Us booking), Resend (email), Anthropic API (committee summaries) |
| Tests | Vitest + Testing Library |
| Linting | ESLint 9 with react-hooks + react-refresh plugins |

## Runtime

Use the combined dev command:

```bash
npm run dev
```

This runs Vite and `tsx watch server/index.ts` concurrently. The Vite dev server proxies `/api/*` to `localhost:3001`.

Separate commands are also available:

```bash
npm run dev:frontend
npm run dev:server
```

Starting the backend also starts the poller. The poller updates Postgres via repositories.

## Folder Structure

```text
liberal-page/
├── src/
│   ├── App.tsx                  # Root: public page + ParliamentDrawer
│   ├── main.tsx
│   ├── index.css                # Tailwind, shadcn imports, theme tokens, fonts
│   ├── types.ts                 # Shared frontend/server TypeScript interfaces
│   ├── components/
│   │   ├── admin/               # AdminPanel (invites, users, templates, flags)
│   │   ├── layout/              # Header (+ AuthControl), Footer, ParliamentDrawer
│   │   ├── sections/            # Hero, ParliamentStrip, About, Gallery, FAQ, Join, MeetUs
│   │   ├── parliament/          # AddTrackingInput, Bill/Committee/MkCard, comboboxes, BillOverviewRow
│   │   └── ui/                  # shadcn-style primitives (button, card, sheet, tabs, accordion…)
│   ├── contexts/
│   │   ├── AuthContext.tsx      # Google sign-in state, token refresh, useAuth / useAuthOptional
│   │   ├── ToastContext.tsx     # ToastProvider: transient toast notifications
│   │   └── toast-context.ts     # toast context object + ToastType / ToastContextValue
│   ├── hooks/
│   │   ├── useToast.ts          # useToast / useToastOptional (toast access)
│   │   ├── useDirection.ts      # reads document.documentElement.dir → 'rtl' | 'ltr'
│   │   ├── useParliament.ts     # fetches /api/parliament/:type (tracked entities)
│   │   ├── useFeatureFlags.ts   # fetches /api/feature-flags
│   │   └── useBillsOverview.ts  # drives the three bills overview tabs
│   ├── lib/
│   │   └── api-client.ts        # typed wrappers around all /api routes
│   └── data/                    # Static JSON content only (about, faq, gallery, site; not tracking data)
├── server/
│   ├── index.ts                 # Express app, middleware, routes, poller startup, fetch-logger
│   ├── lib/
│   │   └── fetch-logger.ts      # globalThis.fetch interceptor → [api] outbound request logs
│   ├── middleware/
│   │   └── auth.ts              # requireAuth / requireAdmin / optionalAuth JWT middleware
│   ├── routes/                  # bills, committees, mks, tracking, parliament, auth, admin, analytics, meetings, knesset
│   ├── services/                # knesset-bills, knesset-committees, poller, email, calendly, summarizer, odata, url-parser, …
│   ├── repositories/            # one class per domain (Bills, Committees, Mks, Tracked*, Users, FeatureFlags, …)
│   └── db/
│       ├── client.ts            # driver-selecting factory (pglite in tests, node-postgres in prod)
│       ├── migrate.ts           # Drizzle migration runner on server startup
│       └── schema/              # per-domain Drizzle schema files
├── scripts/
│   └── seed-data/               # curated baseline JSON loaded by db:seed
├── tests/
├── docs/
├── render.yaml                  # Render deployment config
└── vite.config.ts               # alias + /api proxy
```

## Frontend Flow

`App.tsx` renders a single scrolling Hebrew homepage:

```text
Header (includes AuthControl — Google sign-in / user menu / admin link)
main
  HeroSection
  ParliamentStrip
  AboutSection
  GallerySection
  FaqSection
  JoinSection
  MeetUsSection (anonymous visitors only; hidden when meetUs flag off)
Footer
ParliamentDrawer
```

The parliamentary drawer opens from the header and parliament strip. It has three tabs: bills, committees, and MKs. The drawer is populated by `useParliament()`, which initialises with empty state and immediately refreshes from the Express API on mount (no static JSON imports for tracked data).

## Backend API

| Method   | Path                          | Notes |
|----------|-------------------------------|-------|
| `GET`    | `/api/health`                 | health check |
| `GET`    | `/api/parliament/:type`       | reads tracked entities from DB, returns data |
| `POST`   | `/api/tracking/add`           | parse URL → fetch metadata → upsert entity + tracking row in DB |
| `DELETE` | `/api/tracking/:type/:id`     | remove tracking row from DB by entity `id` |
| `POST`   | `/api/summarize`              | **requireAuth + per-IP rate limit.** SSRF-guarded download (host allowlist + IP check) → Claude (relevance-gated) → cache in DB (summaries_cache) |
| `GET`    | `/api/bills/search`           | search Knesset OData API |
| `POST`   | `/api/bills/track`            | add bill by Knesset bill ID |
| `GET`    | `/api/bills/recent`           | Bills Overview Recent tab (ordered by BillID desc or progress date) |
| `GET`    | `/api/bills/trending`         | Bills Overview Trending tab (curated list hydrated from OData) |
| `GET`    | `/api/bills/policy-aligned`   | Bills Overview Policy tab (keyword filter; hidden when flag off) |
| `GET`    | `/api/committees/list`        | list committees from Knesset API |
| `POST`   | `/api/committees/track`       | add committee by Knesset committee ID |
| `GET`    | `/api/committees/info/:id`    | fetch committee detail from Knesset OData |
| `GET`    | `/api/mks/list`               | list all Knesset members (cached 6 h) |
| `GET`    | `/api/mks/activity`           | fetch MK activity by `siteId` |
| `GET`    | `/api/feature-flags`          | all feature flags for the frontend |
| `POST`   | `/api/analytics/join`         | fire-and-forget join click-through event |
| `POST`   | `/api/auth/:provider`         | exchange a provider ID token (`google`) for access + refresh tokens, gated by the invite allowlist (`loginWithIdentity`). `loginWithIdentity` requires a **provider-verified email** (nOAuth mitigation) — Google via `email_verified === true`, magic-link via delivery; unverified → 403. Unknown/unsupported provider → 400. **Microsoft is intentionally disabled** (not registered): safe support needs the Entra app registration to emit the `xms_edov` optional claim, which we don't maintain — so `/api/auth/microsoft` → 400. The verified-ownership adapter (`auth-providers/microsoft.ts`) is kept dormant + tested as the blueprint for re-enabling. |
| `POST`   | `/api/auth/magic-link/request` | **Public.** Neutral (always `200`); emails a single-use 15-min sign-in link if the email is invited/known. Rate-limited per (IP, email). |
| `POST`   | `/api/auth/magic-link/verify` | exchange a magic-link token (single-use) for access + refresh tokens |
| `POST`   | `/api/auth/refresh`           | refresh access token |
| `POST`   | `/api/auth/logout`            | revoke refresh token |
| `GET`    | `/api/auth/me`                | current user profile (requireAuth) |
| `PATCH`  | `/api/auth/me`                | update display name or `emailAlerts` preference (requireAuth) |
| `POST`   | `/api/meetings/booking-link`  | **Public.** Verify Google identity, check Calendly for active booking, return single-use link. Rate-limited 10/min/IP + 5/min/email; `409` with the existing meeting on repeat, `409 not_configured` without Calendly |
| `POST`   | `/api/knesset/transition`     | trigger Knesset transition (bump current number, re-stamp MK terms) |
| `GET`    | `/api/admin/invites`          | list allowlist emails (admin) |
| `POST`   | `/api/admin/invites`          | add allowlist email + send invitation (admin) |
| `DELETE` | `/api/admin/invites/:email`   | remove allowlist email (admin) |
| `GET`    | `/api/admin/users`            | list all users (admin) |
| `PATCH`  | `/api/admin/users/:id/role`   | update user role (admin) |
| `GET`    | `/api/admin/email-templates`  | list email templates (admin) |
| `PUT`    | `/api/admin/email-templates/:name` | update email template (admin) |
| `PUT`    | `/api/admin/feature-flags/:name`   | update feature flag enabled/value (admin) |
| `GET`    | `/api/admin/analytics/join`        | join click-through summary: lifetime + daily rows (admin) |
| `POST`   | `/api/admin/letters/beautify`      | AI clean+improve letter body HTML (admin; gated by `lettersBeautifyEnabled` flag → 404 when off; rate limited per caller, once every 2 minutes → 429 `rate_limited`; an empty body or an unconfigured AI service does not use up the slot). Output is sanitized. |
| `POST`   | `/api/admin/letters/regenerate-shares` | rebuild the R2 public share page for every published letter (admin; per-letter no-op when R2 unconfigured or `publicSharePages` off). Returns `{ regenerated }`. Used to roll share-page changes onto existing letters without editing them. |
| `GET`    | `/api/admin/letters/media`         | list R2-hosted letter image assets (admin; 503 when R2 unconfigured) |
| `POST`   | `/api/admin/letters/media`         | upload raster image to R2 (admin; byte-sniff raster-only + 5 MB; 503 when R2 unconfigured) |
| `DELETE` | `/api/admin/letters/media/:id`     | delete image from R2 + DB (admin; 503 when R2 unconfigured) |
| `GET`    | `/api/letters/contacts`            | **requireAuth + `lettersEnabled`.** Read-only address book for the recipient picker (optional `?q=` search, optional `?channel=email\|sms\|whatsapp` to return only contacts reachable on that channel; unknown channel → 400). Returns widened contacts (email/phone/hasWhatsapp/photoUrl/mkSiteId). |
| `POST`   | `/api/public/letters/:id/send` | **Public, no-auth.** Fire-and-forget send counter for the public share/send pages, and the member detail page for SMS/WhatsApp. **Query params:** `?action=mailto\|gmail\|copy\|sms\|whatsapp` (+ optional `&contactId=N`); returns **204**. Records the `public_*` bucket **and** rolls into the `lifetime` bucket; for sms/whatsapp with a `contactId`, also records a per-recipient breakdown. Gated by `lettersEnabled` + letter published. When `publicSendTurnstile` is on, verifies a Cloudflare Turnstile token (sent as the beacon's `text/plain` request body) via `siteverify`; fails open when `TURNSTILE_SECRET_KEY` is unset. |

`type` is one of `bill`, `committee`, or `mk`.

### Letters: channels, share links, sanitizing

**Multi-channel letters (Email / SMS / WhatsApp).** A Letter goes out over one or more Channels
via **compose-assist deep links — there is no backend sender**; each Sender (see `GLOSSARY.md`)
sends from their own mail/SMS/WhatsApp app. The compose-URL builders live in `src/lib/letter-urls.ts`
(pure, no deps): `buildMailtoUrl`/`buildGmailComposeUrl` for email, `buildWhatsappUrl` (`wa.me`) and
`buildSmsUrl` (`sms:<phone>?&body=` — the `?&` form works on both iOS and Android) for the deep-link
channels. `server/services/letter-utils.ts` re-exports them, and `server/services/channel-send.ts`
`buildChannelSends()` resolves a letter's channels into one mailto/Gmail link for email plus a
**per-recipient** `sms:`/`wa.me` link list (skipping recipients not reachable on that channel).
Email `bodyText` (the mailto/Gmail body) is derived server-side as `stripHtml(bodyHtml)` in
`replaceForLetter`; `renderedHtml` is `bodyHtml` injected into the selected template's `{{CONTENT}}`.
Recipients are stored as **`contact_id[]` and resolved live** from `letter_contacts` — fixing a
contact's phone/email updates every letter (draft or published). Member client-side recipient
editing was removed. The letters admin UI follows the admin rule (English, LTR, no i18n
keys); letter content itself is always Hebrew RTL — see `docs/design-system.md` §5.

**Share links.** Every published letter gets a public, no-login R2 page at
`{R2_PUBLIC_BASE_URL}/letter/{id}.html` (written by `share-publisher.ts`). The API attaches a
`shareUrl` to each letter — on the admin list *and* the member list/detail — via the single
resolver `server/services/share-url.ts` `makeShareUrlResolver()`, which returns a URL only when R2
is configured **and** the `publicSharePages` flag is on **and** the letter is published (otherwise
`null`, so the UI never offers a link to a 404). `src/components/letters/CopyShareLink.tsx` renders
the copy button wherever `shareUrl` is non-null (admin table, letters list, letter detail).

Letter & template HTML written via the letter/template admin routes is sanitized
server-side (`server/services/html-sanitizer.ts`, strict allowlist) before storage,
since it is later opened in a scriptable context (Blob "open in new tab", rich clipboard).

## Auth & multi-user

Closed, invite-only accounts, reachable via multiple **front doors** that all funnel through
one gate: `loginWithIdentity(identity)` (`server/services/auth-service.ts`) checks the
`allowed_emails` allowlist (or an already-existing user, i.e. "grandfathered" access), then
upserts the user by email and records the `(provider, provider_sub)` pair in `user_identities`
for auditability — email is the account key, so an invited person signing in with a different
provider links to the same account.

Front doors: **Google** (GIS ID token) dispatches through `POST /api/auth/:provider`, verified
server-side by its adapter in `server/services/auth-providers/` (`google-auth-library`).
**Microsoft is disabled** (not registered, so `/api/auth/microsoft` → 400): safe support needs the
Entra app to emit the `xms_edov` optional claim, which is not maintained. Its adapter
(`microsoft.ts`, via the shared `oidc.ts` helper — `jose`: signature against the provider's live
JWKS + `iss` + `aud` + `exp`) is kept dormant and tested as the blueprint for re-enabling.
An **email magic-link** (`POST /api/auth/magic-link/request` + `/verify`) authenticates the
email directly (no provider identity) via a hashed, single-use, 15-minute token emailed
through Resend. Each provider is independently optional: unset config → 503 from the route,
button hidden on the frontend.

Sessions are **bearer JWTs**: a short-lived access token (`Authorization: Bearer`) plus a
rotating refresh token whose sha256 hash is stored in `refresh_tokens` (invalidation = row
deletion; reuse of a rotated token revokes all of a user's sessions). Roles: `admin`, `member`,
and an internal `group` account that owns the public list. Middleware: `requireAuth` /
`requireAdmin` / `optionalAuth`.

Auth and admin API routes are listed in the Backend API table above.

**Tracking scopes.** `GET /api/parliament/:type` returns the public **group** list by default;
`?scope=personal` returns the caller's list. Writes (`/tracking/add`, `DELETE`,
`/bills/track`, `/committees/track`) default to the caller's personal list; `?scope=group`
edits the public list and requires admin.

Supported URL parsing currently includes:

- `oknesset.org/bill/<id>`
- `oknesset.org/member/<id>`
- `oknesset.org/committee/<id>`
- Knesset committee URLs with `CommitteeId=<id>`
- Knesset bill URLs with `BillId=<id>`
- Knesset MK URLs under `/mk/Apps/mk/mk-positions/<siteId>` and `/mk/mk-detail/<siteId>`

The UI mentions `gov.il`, but general `gov.il` parsing is not implemented in the current parser.

## External Data Sources

- **oknesset.org REST API** — bill status, committee sessions (used by the poller and the tracking routes).
- **Knesset OData API** (`knesset.gov.il/Odata/ParliamentInfo.svc`) — member identity, bill and committee lookup for the comboboxes. URLs use `SiteId`, the OData layer uses the internal `KnsID`; `KNS_MkSiteCode` is the join table between them.
- **Knesset website API** (`GetParlamentayActivity`) — the MK activity feed, keyed by `knesset_site_id` (an integer, e.g. `1116`).
- **Main knesset.gov.il site** — bot-protected; scraped only for specific activity endpoints.

Every server-side document fetch in the summarizer goes through the SSRF guard
(`server/services/url-guard.ts`; limits under **Limits and safeguards**). To allow a legitimate
document host outside `knesset.gov.il`, extend `ALLOWED_DOC_HOST_SUFFIXES` there.

## OData Access

All Knesset OData calls go through `server/services/odata.ts` — `odataGet` (single page)
and `odataGetAllPages` (follows `odata.nextLink`). It is the single owner of the OData
base URL, default headers, error handling, and response parsing; no other module
references the base URL. Route handlers never call OData directly — they delegate to
services (e.g. `knesset-bills.searchBills`, `knesset-committees.fetchCommitteeDetail`),
keeping handlers to validation + presentation.

## Data Flow

```text
src/data/*.json
  └─ static content only (about, faq, gallery, site, committee-url-mapping, trending-bills)
     — NOT imported for tracked parliament data

scripts/seed-data/*.json
  └─ curated baseline loaded via `npm run db:seed` (one-time setup)

letter_contacts defaults (ministries + baseline MKs)
  └─ seeded by migration 0020_seed_letter_contacts.sql, which runs automatically on
     startup (runMigrations) — NOT by `npm run db:seed`. Idempotent (ON CONFLICT on the
     UNIQUE email), so the address book is populated on a from-scratch boot and never
     duplicated or clobbered. Ministry mailboxes are verified gov.il spokesperson role
     addresses (provenance in the migration header).

frontend actions
  └─ /api/* through Vite proxy
      └─ server routes read/write Postgres via repositories and return typed data
```

All tracked parliament data, feature flags, knesset config, and summaries cache live in Postgres. The poller updates Postgres directly via repositories. There is no runtime JSON datastore.

## Poller

`server/index.ts` starts `startPoller()` when the Express server begins listening. The interval is controlled by `POLL_INTERVAL_MS` and defaults to 6 hours. A cycle fails only when the bill, committee and MK polls all fail; then the next one comes sooner: after 1 minute, doubling up to 10 minutes, until a cycle succeeds (`BACKOFF_INITIAL_MS` / `BACKOFF_MAX_MS` in `server/services/poller.ts`). The committee-list refresh, storage reclaiming and delivery-status polling never count toward success or failure.

The poller:

- Checks bills through oknesset and marks changed status with `hasNewData`.
- Checks committee sessions (`committee-session-enricher`) and summarizes protocol files when available.
- Checks MK activity through the Knesset website API (`GetParlamentayActivity`), which returns private bills, plenary votes, and parliamentary questions in the same order the Knesset website displays them. Uses `knesset_site_id` (e.g. 1116) as the MK identifier.
- Updates `lastPolledAt`.
- Sends **bill-status alert digests** (`sendBillAlerts`): bills whose status changed this cycle
  are grouped per member into one email per member (personal trackers only, `email_alerts` on),
  sent throttled via `sendEmailsThrottled`. Isolated in try/catch so email never affects poll
  success. See **Email** below.
- Reclaims storage via `relieveStoragePressureIfNeeded` (`server/services/storage-manager.ts`):
  when `pg_database_size` exceeds `limit − slack`, runs a **reclaimer pipeline** cheapest-first,
  re-measuring between reclaimers and stopping once back under budget. Reclaimer 1 trims the
  oldest `SENT_EMAIL_PURGE_BATCH` (default 500) `sent_emails` ledger rows; Reclaimer 2 deletes up
  to `ORPHAN_PURGE_BATCH` (default 5) of the **stalest orphan entities** — bills/committees/MKs
  that no user tracks (anti-join on the tracking tables, multi-user safe) — plus their children
  and an orphaned committee's session summary. Config is the **`storagePressure` feature flag**
  (DB-seeded, **on by default**): value `"limitMb:slackMb"` (e.g. `"450:2"`); value `"-1"`
  disables; when the flag row is absent the default `"450:2"` keeps it on. (Note: `untrack`
  only removes the tracking row, so entities become orphans that this step later reclaims.)
- Pulls **email delivery status** (`pollDeliveryStatus`) for in-flight `sent_emails` rows — see **Email** below. Isolated; best-effort.
- All writes go through `BillsRepository`, `CommitteesRepository`, and `MksRepository` (Postgres). There is no JSON file writing.

The header badge is derived from `hasNewData` values. The current implementation does not clear those flags when the drawer opens.

## Email (Resend)

Transactional email over [Resend](https://resend.com). Server-side only; a no-op without `RESEND_API_KEY` so dev/test never send.

- **`server/services/email.ts`** — lazy `getResend()` client; `sendEmail({ to, template, params, raw? })` renders the template, sends, and records a minimal `sent_emails` ledger row (`sent`/`failed`); never throws. `sendEmailsThrottled` spaces sends (~2/s). Every log line redacts the address (`redactEmail`, local part only) and carries the Resend message id.
- **Templates** live in the DB (`email_templates`, rows `_layout`/`invite`/`bill_digest`/`bill_digest_item`), edited by admins via `GET/PUT /api/admin/email-templates`. `email-render.ts` exposes `renderTemplate` (wraps the body in `_layout`) and `renderFragment` (body only, for digest items) with `{{placeholder}}` substitution; values are HTML-escaped except those marked `raw`.
- **Use cases:** invitation emails send from `POST /api/admin/invites` **atomically** — `sendEmail` returns `sent`/`skipped`/`failed`; the route sends first and only writes the allowlist entry when the send did not fail (a `failed` send → `502`, no invite recorded; `skipped` = email unconfigured, treated as success). Bill-status alert digests are built by the poller (`sendBillAlerts`) for personal trackers with `users.email_alerts` on (toggle in `AuthControl`), and remain fire-and-forget relative to the poll cycle.
- **Delivery status (pull)** — `email-delivery-poll.ts` runs each poll cycle: it fetches Resend's `last_event` for non-terminal `sent_emails` rows (status not in `delivered/bounced/failed/suppressed/canceled/complained`, sent within the 30-day retention window, oldest-first, capped at `EMAIL_STATUS_POLL_CAP`=100 — exceeding the cap logs an over-sampling warning). On a change it advances `sent_emails.status` + `last_status_at` and logs `event/redacted-recipient/msgId`. Best-effort, isolated in the poller. (A near-real-time **webhook** alternative was reverted because Resend gates webhooks behind a paid plan — see issue #27.)
- **Env:** `RESEND_API_KEY`, `EMAIL_FROM`, `PUBLIC_SITE_URL`, optional `EMAIL_STATUS_POLL_CAP` (default 100) and `SENT_EMAIL_PURGE_BATCH`. Domain verification (SPF/DKIM/DMARC) is a one-time manual operator step. Design: `docs/superpowers/specs/2026-06-04-email-resend-design.md`.

## Meet Us (Calendly)

Outreach booking for **external visitors** (e.g. politicians) — they verify a Google identity but are never members. Fully stateless: **no lock table, no webhooks, no DB rows**; Calendly is the single source of truth.

- **`server/services/calendly.ts`** — lazy client (`CALENDLY_API_TOKEN` unset ⇒ unconfigured, no-op): `findActiveMeeting(email)` live-queries scheduled events (the one-active-booking gate; fail-closed on Calendly errors), `createSingleUseLink()` issues a `max_event_count: 1` scheduling link for the configured event type.
- **`server/routes/meetings.ts`** — public `POST /booking-link`: rate limit (`SlidingWindowLimiter`, 10/min/IP + 5/min/email) → `verifyGoogleIdToken` (no allowlist; identity used once, discarded) → gate → single-use link, or `409` with the existing meeting (start time + Calendly cancel/reschedule URLs, surfaced transiently).
- **`MeetUsSection`** — homepage, **anonymous visitors only** (signed-in members are the hosts; hidden for them and when the `meetUs` flag is off). Google button → booking link → Calendly popup embed prefilled with the verified name/email; confirmation on the embed's `event_scheduled` message.
- **Config:** the Calendly **event-type URI** lives in the `meetUs` feature flag value (admin panel, live — switching 1-on-1 / round-robin / panel is a config edit); only the API token is an env var.

## R2 Media (Letter Images)

Admins can upload raster images (PNG/JPEG/GIF/WebP, ≤ 5 MB) to a Cloudflare R2 bucket for use in letter body HTML. These images are served publicly; they appear in copy-rich / preview paths only — **not** in the plain-text mailto / Gmail one-click sends.

- **`server/services/r2-client.ts`** — S3-compatible client constructed per call from `R2_ENDPOINT`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, and `R2_BUCKET`. When any env var is unset, `isConfigured()` returns false and routes return `503 R2 not configured`; the client itself throws `R2NotConfiguredError` if called while unconfigured (there is no null singleton).
- **`letter_media_assets` table** — stores `id`, `key`, `filename`, `content_type`, `size_bytes`, `uploaded_by`, and `created_at`. The **public URL is derived on read** (`R2_PUBLIC_BASE_URL + '/' + key`) and never stored in the DB, so updating the public origin requires no data migration.
- **Byte-sniff validation** — uploads are validated by magic-byte inspection (not Content-Type) before being forwarded to R2. Non-raster types and files over 5 MB are rejected at the route layer.
- **Operator prerequisite** — the R2 bucket must have **public read** enabled and `R2_PUBLIC_BASE_URL` must point to the real public origin (`https://pub-<hash>.r2.dev` or a custom domain). Setting `R2_PUBLIC_BASE_URL` to the Cloudflare dashboard URL produces broken image links.
- **API:** `GET /api/admin/letters/media` (list), `POST /api/admin/letters/media` (upload), `DELETE /api/admin/letters/media/:id` (delete from R2 + DB). All three are admin-only and return `503` when R2 is unconfigured.

## Public Share Pages

Published letters get a standalone, no-login R2-hosted page for sharing and one-click sending, gated by the `publicSharePages` feature flag (dark-merged off; on in prod).

- **`server/services/share-renderer.ts`** — `renderShareHtml(view, opts)` builds a standalone RTL HTML document (Open Graph + Twitter Card meta, sanitized body, mailto/Gmail send links, a copy-to-clipboard control) for `letter/{id}.html`. `buildOgCardNode(view)` builds a 1200x630 branded card (wordmark + title + CTA) rendered to PNG via `satori` + `@resvg/resvg-js` (both lazy-imported so a native-binding failure can't take down server boot) for `letter/{id}.png`. Since satori has no bidi support, Hebrew strings are pre-reordered to visual order with `server/services/bidi.ts` (`bidi-js`) before being handed to satori. When `TURNSTILE_SITE_KEY` is configured, the page renders as an **interstitial**: the letter (`#letter-content`) is hidden until a Cloudflare Turnstile *Managed* widget passes (client-side reveal via the `tsSolved` callback; `tsError` unhides a fallback link to the main-site letter page). The live token is then read (`turnstile.getResponse()`) and sent as each beacon's body for server-side verification.
- **`server/services/share-publisher.ts`** — publishes/removes the per-letter `.html` + `.png` pair in the same R2 bucket as letter media images; called fire-and-forget from `admin-letters` on letter create/update/delete/publish-status change. Never throws (failures are logged, not surfaced) so a share-publish hiccup can't block the admin letter save.
- **The send page itself is a public surface**: no login, no member-only gating — anyone with the link gets mailto/Gmail one-click send buttons and a copy-body control against the letter's `to`/`cc`/`bcc` addresses, built with the same `src/lib/letter-urls.ts` builders used by the authenticated member flow.
- **Tracking:** the send page's buttons call `navigator.sendBeacon` to `POST /api/public/letters/:id/send?action=mailto|gmail|copy` (`server/routes/public-letters.ts`). No auth; mounted with a permissive `cors()` *before* the app's allowlisted CORS middleware so cross-origin beacons from the R2-served page aren't blocked. Fire-and-forget: always responds `204`, records only when `lettersEnabled` is on and the letter is `published`, and is throttled per `(ip, letter, action)` for 10s to absorb double-fires. Writes go to dedicated `public_mailto` / `public_gmail` / `public_copy` analytics buckets (`server/repositories/letter-analytics-repository.ts`), kept separate from the authenticated member `mailto`/`copy` buckets so public reach and member engagement don't conflate. The admin letters dashboard (`src/pages/AdminLettersPage.tsx`, `src/lib/letter-sends.ts`) shows the public vs. member split per letter. When the `publicSendTurnstile` flag is on, a send is recorded only after the beacon's Cloudflare Turnstile token (carried in the request body as text/plain) verifies server-side via `server/services/turnstile.ts` (`verifyTurnstile` → Cloudflare `siteverify`): `rejected` tokens are dropped, while a missing `TURNSTILE_SECRET_KEY` fails open (`skip` → still counted) so a misconfig can't silently zero the metric. Flag off = no verification (current behavior).
- **Config:** `APP_PUBLIC_URL` (site origin for the page's "join & send" CTA link) and `API_PUBLIC_URL` (backend origin the tracking beacon targets) are both optional env vars with production defaults (GitHub Pages URL / `https://liberal-page.onrender.com`) — see `.env.example`.
- **Multi-channel:** since the 2026-07-15 channels feature, the share page sources its content from the letter's `letter_channels` (via `attachChannels` + `buildChannelSends` in `share-publisher.ts`), not the legacy flat columns. It renders the email block (subject/body/mailto/Gmail as before) **plus** a per-recipient link list for each SMS/WhatsApp channel — `sms:`/`wa.me` deep links (WhatsApp links open in a new tab) each firing a `?action=sms|whatsapp&contactId=N` beacon (new `public_sms`/`public_whatsapp` buckets, also rolled into `lifetime`). See `data-schema.md#multi-channel-letters-letter_channels`.

## DB Module (`server/db/`)

Phase 2 of the JSON → Postgres migration is complete. All routes, poller, and services read/write Postgres.

- **`client.ts`** — driver-selecting factory. Under `NODE_ENV=test` it loads `@electric-sql/pglite` via `createRequire` (so the dev-only dep is never bundled) and returns a `drizzle-orm/pglite` instance. In all other environments it creates a `node-postgres` (`pg`) `Pool` from `DATABASE_URL` and returns a `drizzle-orm/node-postgres` instance — one driver for both local Docker Postgres and Neon (SSL is controlled by the connection string, not the driver).
- **`migrate.ts`** — runs Drizzle migrations from `server/db/migrations/` on server startup. Idempotent (Drizzle tracks applied migrations in `__drizzle_migrations`). Uses the matching migrator for the active driver (pglite or node-postgres).
- **`schema/`** — per-domain schema files re-exported from `schema/index.ts`: `config.ts`, `bills.ts`, `committees.ts`, `mks.ts`, `caches.ts`, `annotations.ts`, `tracking.ts`, `auth.ts`, `analytics.ts`, `email.ts`.
- **`server/repositories/`** — one class per domain. Each repository owns insert, upsert, and read. Reads reassemble normalized rows into typed aggregates (e.g. `MksRepository.getById` joins `mks` + `mk_knesset_terms` + `mk_roles` + `mk_activity` + `mk_votes` and derives `party` and `inactive`). The repositories (all Postgres, no JSON files):
  - `BillsRepository`, `CommitteesRepository`, `MksRepository` — entity tables
  - `TrackedBillsRepository`, `TrackedCommitteesRepository`, `TrackedMksRepository` — per-user tracking join tables
  - `UsersRepository` — users (the shared account is id 1)
  - `MkListRepository` — `knesset_members_cache`, refreshed on stale reads
  - `CommitteeListRepository` — `knesset_committees_cache`
  - `MkAnnotationsRepository` — `mk_annotations` (liberal/supporter flags)
  - `SummariesRepository` — `summaries_cache` (document summaries keyed by MD5)
  - `FeatureFlagsRepository` — `feature_flags` (flat global flag registry)
  - `KnessetConfigRepository` — `knesset_config` (current Knesset number)

The migration design spec is in `docs/superpowers/specs/`.

## Directionality

The site is Hebrew-first. Direction-sensitive components use `useDirection()`, which reads `document.documentElement.dir` and returns `rtl` or `ltr`. The drawer side and selected icon mirroring follow that value.

Server-side, letter content keeps its Hebrew right-to-left direction outside the app too:

- Public share pages are standalone `lang="he" dir="rtl"` documents (`share-renderer.ts`).
- Rich HTML a member copies (letter detail page, share page) is wrapped in
  `<div dir="rtl" style="text-align:right">` so it stays right-aligned when pasted into Gmail.
- Hebrew in generated images (the share card PNG) is reordered to visual order with
  `server/services/bidi.ts`, because `satori` has no bidi support.

## Limits and safeguards

The values behind `docs/nfr.md`. Change a value here when the code changes.

**Rate limits** — the in-memory `SlidingWindowLimiter` (`server/services/rate-limit.ts`). It
resets on restart and is per instance, which is accepted for the single Render instance.

| Endpoint | Limit |
|---|---|
| `POST /api/meetings/booking-link` | 10/min per IP and 5/min per verified email |
| `POST /api/summarize` | 10/min per IP (and `requireAuth`) |
| `POST /api/auth/magic-link/request` | 5 per 15 min per (IP, email) |
| `POST /api/admin/letters/beautify` | 1 per 2 min per caller; an empty body or an unconfigured AI service does not use the slot |
| `POST /api/public/letters/:id/send` | 10 s throttle per (IP, letter, action) |

Other public endpoints (for example `POST /api/analytics/join`, `GET /api/feature-flags`,
`GET /api/parliament/:type`) have no rate limit.

**Outbound fetches** — `server/services/url-guard.ts`: host allowlist (`*.knesset.gov.il`,
`ALLOWED_DOC_HOST_SUFFIXES`), every resolved address must be public, at most 3 redirects, each
re-checked, a 15 s timeout and a 15 MB cap.

**Tokens** — access JWT 15 min (`ACCESS_TOKEN_TTL`, default 900 s); refresh tokens rotate and
only their sha256 hash is stored; reuse of a rotated token revokes all of that user's sessions;
magic-link tokens are 32 random bytes, stored hashed, single-use, 15-minute expiry.

**Uploads** — letter images: PNG, JPEG, GIF or WebP, at most 5 MB, checked by magic bytes (see
R2 Media).

**Caches** — MK list 6 h (`knesset_members_cache`); committee list (`knesset_committees_cache`);
document summaries keyed by the MD5 of the document's bytes (`summaries_cache`), so a document
is summarised once. The summariser is relevance-gated: an irrelevant document stores nothing.

**Email** — sends spaced at about 2 per second (`sendEmailsThrottled`); delivery polling capped
at 100 rows per cycle (`EMAIL_STATUS_POLL_CAP`), oldest first.

**Failure modes** — Calendly errors fail closed (no booking link); the public send counter's
Turnstile check fails open without `TURNSTILE_SECRET_KEY` (sends still counted, so a
misconfiguration cannot zero the metric); each integration without its env vars degrades as
listed in `CLAUDE.md` (Local full-stack dev — what's real vs. faked).

**Signals recorded today** — `/api/health`; the server's console logs on Render; join
click-throughs (`GET /api/admin/analytics/join`); letter sends per channel and source (admin
letters dashboard); email delivery status (`sent_emails.status`).
