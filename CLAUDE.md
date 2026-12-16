# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Stack

- **Frontend:** React 18 + Vite (port 5173)
- **Backend:** Express 5 + `tsx` (port 3001)
- Both live in the same repo. Vite proxies `/api/*` → `localhost:3001`.

## Frontend/UX rules

**Any frontend/UI change must follow [`docs/design-system.md`](docs/design-system.md).** In short:
compose from `src/components/ui/*` and the documented patterns; use **token utilities only**
(`bg-primary`, `text-muted-foreground`, `border-border`) — never hardcode `#hex`/`slate-*`/`red-*`;
public surfaces are Hebrew-first RTL + i18n with logical properties, admin/internal tools are
English + `dir="ltr"`; give feedback via toasts (`useToast`), lists an empty state, and every widget
a keyboard/focus/`aria` baseline. Read the doc before building or reviewing UI.

## Commands

```bash
npm run dev              # both servers concurrently (Vite + tsx watch)
npm run dev:frontend     # Vite only on :5173
npm run dev:server       # Express only on :3001
npm run lint             # ESLint 9
npm run typecheck        # type-check server/ and scripts/ (src/ is type-checked by `npm run build`)
npm test                 # Vitest run (no servers needed)
npm run smoke            # boots the real server against DATABASE_URL, checks a few routes
npm run smoke:browser    # Playwright golden-path check — needs `npm run dev` already running
npm run build            # tsc -b && vite build
npm run db:generate      # generate a Drizzle migration after schema changes
npm run db:seed          # one-time JSON → DB seed (requires DATABASE_URL)
npm run db:import-mks    # import all current-Knesset MKs as letter_contacts (idempotent; --dry-run supported; requires DATABASE_URL)
npm run db:up            # start local Postgres (Docker)
npm run db:down          # stop local Postgres
npm run db:reset         # wipe volume and start fresh (ephemeral)
npm run -s loop:<name>  # loop tooling (gate, guard, branch, next, issue, sql): usage and exit codes are in each script's header (package.json maps the name to its file)
```

### Local database and integrations

**For local dev, never point `DATABASE_URL` at the Neon `production` branch**: it is the live
site's database, with real user emails and live session tokens, and nothing in code stops it
(approved prod one-offs are the one exception; see the Infrastructure map). The safe targets
(Neon `dev` branch, local Docker Postgres) and the `db:*` workflow: `docs/dev-setup.md` §4.
Which integrations are real, faked or absent under `npm run dev`: `docs/dev-setup.md` §8. Tests
use in-memory pglite and need no database.

Run a single test file:
```bash
npx vitest run tests/server/poller.test.ts
```

After backend changes, smoke-test the API:
```bash
curl http://localhost:3001/api/health
```

## Restarting

- **Backend (`server/`):** `tsx watch` auto-reloads when using `npm run dev:server`. If started manually, kill and restart.
- **Frontend (`src/`):** Vite hot-reloads automatically. Restart only when config files change (`vite.config.ts`, `tailwind.config.ts`, `index.css`).

When in doubt: `pkill -f "vite|tsx server" && npm run dev`

## Git & Deploy Workflow

Solo developer. Two lanes; full design in
`docs/superpowers/specs/2026-10-04-solo-dev-workflow-design.md`. **This section is the only git
rule for this repo** — there is no worktree or merge-at-session-end rule.

**Trunk lane — any session the developer is driving.** Work **directly on `master`**: no feature
branches, no PRs, no worktrees (a cloud session follows **Cloud sessions** below). Never run `superpowers:using-git-worktrees` or
`superpowers:finishing-a-development-branch` here, even when another skill hands off to them.

**Cloud sessions.** A cloud session starts on a branch the harness names (`claude/…`) and
pushes only there unless this file says otherwise; this rule says otherwise. Commit on that
branch as you work. When the change is done, finish it on `master` like any trunk-lane change:
`git fetch origin master`, then `git checkout -B master origin/master && git merge --no-ff
<session-branch>`, resolve any conflicts, run the gate on the merged result, and push `master`.
The tier's auto-push rule is unchanged: trivial/fix and feature changes merge and push without
asking; a risky change stops and asks first. The session branch stays on GitHub (a cloud session
cannot delete branches); name it in the report.

**PR lane — unattended work only** (the loop: `npm run loop:next` picks the next issue from the
backlog, `scripts/loop/PROMPT.md` is its instructions). It only ever opens a pull request or pushes to its
own PR branch, and never pushes to `master` or merges. Anything larger than `size:S` gets a plan
comment on the issue first, built only after the developer replies `Approved` (rules:
`docs/agents/backlog-rules.md`). The developer merges by hand. Four named
reviewers (`.claude/agents/*-reviewer.md`) comment on every PR and mark each finding
`Needs: agent` or `Needs: developer`.

**Answer every comment you act on — both lanes.** When a change is pushed in response to a
comment on a pull request or an issue (a reviewer's finding, or the developer's own comment), a
reply is posted in the same place, in the same sitting. This holds for the loop's review pass and
for any developer session that pushes to a PR branch or fixes something an issue comment asked
for. A fix without its reply is not done. The reply covers each comment acted on:

- which comment it answers, as a link to it;
- **Fixed**, **Fixed in part** or **Not changed**, with the short SHA of the commit;
- what was changed, in a sentence or two;
- for anything left: what remains, why, and where it is tracked.

A comment that was not acted on gets no "fixed" reply. A reply posted from a developer session
under the developer's account says so in its last line. GitHub has no threaded replies on PR and
issue comments, so the reply is one new comment that links to each comment it answers; an inline
review comment is answered in its own thread.

**Link every pull request and its issue both ways — both lanes, every PR.** A hard rule:
- the PR body names its issue: `Closes #<n>`, or `Refs #<n>` when it does only part of it (a PR
  with no issue says so in its body);
- when the PR opens, a comment is posted on the issue that links the PR, in the same sitting (a
  developer session may also add the link to the issue body; the loop never edits issue bodies);
- a PR that replaces another (closed, reopened under a new number) gets the same comment, so the
  issue always points at the live PR;
- reporting the work as done in a session means giving the PR link, not only the issue's.

A PR without both links is not done.

**Classify every change before starting, and say which tier it is:**

| Tier | Covers | Paperwork | Before push |
|---|---|---|---|
| Trivial / fix | Small changes, bug fixes | None | Gate |
| Feature | New behaviour | One spec, **no plan file** | Gate + independent review + real-app check |
| Risky | DB migrations · auth and access control · prod data scripts (seed/backfill/one-off against prod) · deploy and CI config (`.github/`, `render.yaml`, env vars) | Spec **and** plan | As feature, then **stop and confirm with the developer before pushing** |

A change that touches a risky area is risky whatever its size. A change to a **steering file**
(`CLAUDE.md`, `scripts/loop/PROMPT.md`, `docs/agents/*`) gets the independent review whatever its
tier: the reviewer reads the whole file, not only the diff, and flags any rule the change
contradicts or repeats. For the feature tier, skip the
plan file even when `superpowers:brainstorming` hands off to `superpowers:writing-plans` — plan
in the session instead.

**Gate (every push):** `npm test`, `npm run typecheck`, `npm run lint`, `npm run build`.

**Independent review (feature, risky, and steering files):** one general reviewer, run as a fresh agent that sees
the diff and the spec (if there is one) but not the authoring conversation (`superpowers:requesting-code-review`).
**Fix every finding before the push** — nothing is deferred to an issue. This is not the four
named PR reviewers; those belong to the PR lane.

**Real-app check:** a change to a user-visible flow is driven in a browser against `npm run dev`
before it counts as done; a backend-only change gets a `curl` of the affected route on the running
server; a loop script that writes to GitHub gets one live call from a cloud session (a
`--dry-run` proves nothing about permissions), and its throwaway branches are left for the
developer to delete, since a cloud session cannot. Report what was actually observed. If the check could not be run, say so and why — never
report a skipped check as passed.

**Auto-push.** Trivial/fix and feature changes: once the steps above pass, **push to `master`
without asking**. Risky changes: confirm first.

Pushing `master` **deploys**: GitHub Pages (frontend) via the CI-gated `deploy.yml`, and the Render
backend. So "done" means committed, verified, and pushed. Render deploys **only after the
commit's CI checks pass** (set 2026-10-05), so a commit that fails CI does not reach the backend or
run its migrations. **PR previews are off on Render and must stay off** (set 2026-10-05): a preview
copies every production secret and the production database connection. The health check path is
`/api/health` (set 2026-10-05), so a build that does not answer never replaces the running one.

### The backlog: GitHub issues

The backlog is this repository's GitHub issues. **All rules for issues live in one file,
[`docs/agents/backlog-rules.md`](docs/agents/backlog-rules.md)**: where the backlog lives, how an
issue is written (agile sections), labels, triage, creating issues only after the developer
approves, and what the loop does with issues. The loop, the agent skills and developer sessions
all follow that file, so read it before creating, labelling or picking up an issue.

### The loop's read-only database window (`loop_read`)

Production has a schema `loop_read` of 25 views and a role `loop_reader` that can read those
views and nothing else (created 2026-10-06). It exists so the unattended loop can look at the
shape and size of real data without seeing personal data: the views name their columns one by
one and leave out every email address, phone number, user record, token, draft letter and
free-text body. Definitions: `scripts/loop-read-views.sql` (risky tier; only the developer edits
or runs it). The role was made with plain SQL on purpose: a role created in the Neon console
joins `neon_superuser` and could read everything.

- **New tables and columns are invisible to the loop** until added to a view in that file. If the
  loop needs one, it asks in its PR (`needs-info` label); it never changes the views.
- **Migration hazard:** Postgres refuses to drop or retype a column, or drop a table, that a view
  uses. A migration that does so must start with `DROP SCHEMA loop_read CASCADE;`, and the SQL
  file must be updated and re-run afterwards. Migrations apply on boot, so forgetting this fails
  the deploy (the health check keeps the previous version serving).
- **How the loop queries it:** `npm run -s loop:sql -- "<one select>"` (`scripts/loop/sql.ts`).
  It talks to Neon's SQL-over-HTTPS endpoint, because the loop's cloud environment cannot open a
  normal Postgres connection (its outbound proxy carries web traffic only). The command sends one
  read statement, caps output at 200 rows and never prints the connection string; the role, not
  the command, is what enforces read-only.
- The connection string lives only in the routine's environment as `LOOP_DATABASE_URL`, never in
  the repo.

## Infrastructure & Tooling Map

Don't rediscover this — it's fixed. Prod values (no secrets here; pull credentials/connection strings on demand via the MCPs below).

| Piece | Where | How to reach it |
|---|---|---|
| **Frontend (prod)** | GitHub Pages, repo `DerLegatLabienus/liberal-page`, base path `/liberal-page/` | Live: `https://derlegatlabienus.github.io/liberal-page/`. Deploys via GH Actions on push (`gh run list`/`gh run watch` to check CI). |
| **Backend (prod)** | Render web service | Live: `https://liberal-page.onrender.com` (health: `/api/health`). Redeploys on push to `master` once CI checks pass; **migrations auto-apply on boot**. |
| **Database (prod)** | **Neon** (NOT Render Postgres — Render's PG list is empty) | Neon project **`Liberal-page`** = `empty-hill-56029538`, db `neondb`, org `Aviv` (`org-mute-cherry-43196213`), region `eu-central-1`, pg18. |

**MCP servers wired in:**
- **Neon** (`mcp__neon__*`, write mode) — the prod DB. `run_sql` for read/verify queries against project `empty-hill-56029538`; `get_connection_string` to get a `DATABASE_URL` for running scripts (e.g. `npm run db:backfill-channels`). Never run destructive SQL (DROP/DELETE/TRUNCATE/UPDATE-without-WHERE) without asking.
- **Render** (`mcp__render__*`) — deploy/service status. Single workspace **`My Workspace`** (`tea-d85nhm6gvqtc73e12060`), auto-selected. Use `list_deploys`/`get_deploy` for backend deploy state. (The DB is not here — see above.)
- Others available but rarely relevant to this repo: Trello, Gmail, Google Calendar/Drive, browser automation. Ignore unless a task calls for them.

**Prod one-offs** (e.g. seed/backfill scripts) run locally with the prod `DATABASE_URL` from Neon's `get_connection_string`: `DATABASE_URL='<neon uri>' npm run db:<script>`.

## Key Ports

| Service  | Port | URL                    |
|----------|------|------------------------|
| Frontend | 5173 | http://localhost:5173  |
| Backend  | 3001 | http://localhost:3001  |

Frontend is accessible from Windows at `http://localhost:5173` (via `host: '0.0.0.0'` in vite.config.ts).

## Architecture

### Data model

`src/data/*.json` is **static content + read-only config only** (about, faq, gallery, site, primaries, protocols, representatives, updates, committee-url-mapping, trending-bills). No tracked parliament data lives here.

The curated parliament baseline (bills, committees, MKs, feature flags, annotations) lives in `scripts/seed-data/` and is loaded via `npm run db:seed`.

All tracking (bills, committees, MKs) is per-user against a single shared account (`users.id = 1`). Routes and the poller read/write Postgres exclusively via `server/repositories/`. The `server/db/` module uses `node-postgres` as the single driver for local Docker and Neon targets, and applies startup migrations automatically.

`DATABASE_URL` must be set to run the server with Postgres or to seed the database (local Docker default: `postgresql://postgres:postgres@localhost:5432/liberal_dev`).

**Deploy ordering:** the backend requires a provisioned Postgres DB. Migrations apply automatically on boot. Run `npm run db:seed` once against the target `DATABASE_URL` BEFORE serving traffic. Serving an unseeded DB results in empty tracked data and all MK liberal/supporter flags defaulting to false.

The single source of truth for all TypeScript shapes is `src/types.ts` — shared by both frontend and `server/`.

### Frontend flow

`App.tsx` owns `useParliament()` state and passes it down. `useParliament` initialises with empty state, then immediately refreshes from the API on mount (no static JSON imports for tracked data).

The site is **Hebrew-first**. Language is detected via `?lang=` query param or `localStorage`, then stored in `document.documentElement.lang/dir`. The parliamentary tracker and several sections only render when `i18n.language === 'he'`. Direction-sensitive components use `useDirection()`, which reads `document.documentElement.dir`.

### Backend API and letters

Every route, its auth and its flags, plus how multi-channel letters, share links and HTML
sanitizing work: `docs/architecture.md` § Backend API. Read it before adding or changing a route.

### External data sources

The Knesset APIs (oknesset, OData, the website feed), their ID mapping (`SiteId` vs `KnsID`) and
the SSRF guard on document fetches: `docs/architecture.md` § External Data Sources. Read it before
fetching from a new endpoint or host.

### Poller

What each cycle does, its interval and its failure backoff: `docs/architecture.md` § Poller.

### Repositories and caches

All data access goes through `server/repositories/`, one class per table or cache; the list is in
`docs/architecture.md` § DB Module.

### Tests

Top level is split by test type (this is what `vitest.config.ts`'s `environmentMatchGlobs`
and CI's `--shard` file discovery key on): `tests/components/` (happy-dom, `react-i18next`
auto-mocked via `src/__mocks__/react-i18next.ts`), `tests/server/` (node environment),
`tests/unit/` (pure logic, happy-dom — also holds the one hook test, folded in from a
now-removed `tests/hooks/`). Within each, tests are nested one level deeper by **feature**:
`letters/`, `knesset/`, `auth/`, plus `admin/` and `shared/` for cross-cutting
routes/repositories (`tests/components/` only uses `letters/knesset/auth`). A few
features (Calendly/meetings) and generic site/static components aren't scattered enough
to need a folder and stay flat. New test files should land in the matching feature
folder, not flat in the type directory. Add tests for a module to its existing test file; start a
new file only for a module with none, or when the tests need different `vi.mock`s (mocks apply to
the whole file).

`tests/support/test-app.ts` (`createTestApp(basePath, router)`) and `tests/support/fixtures.ts`
hold shared route-test bootstrap and repeated object fixtures — reuse them for new route
tests instead of hand-rolling `express(); app.use(express.json()); app.use(path, router)`.

Most `tests/server/*-route.test.ts` files are already real integration tests — a real
Express router + supertest + a real (in-memory pglite) Postgres via Drizzle repositories,
only external I/O (fetch, Turnstile, email) mocked. `npm run smoke` / `npm run smoke:browser`
cover the layer those can't: booting the actual server process and a real browser page load.

## Project Skills

- `/portfolio-review` (`.claude/skills/portfolio-review/SKILL.md`) — regenerates
  `docs/portfolio-review.md`, a portfolio-ready review of the architecture, stack, solved
  technical issues, and a concepts-in-context technical glossary, mined from the repo docs,
  git history, and the GitHub issues.

## Visual Companion (Brainstorming)

On WSL2, start the brainstorm server with `--foreground` and `run_in_background: true`, or it dies
within seconds: `docs/dev-setup.md` §9 has the command.

## Documentation Files

| What changed | File to update |
|---|---|
| Dev workflow, scripts, ports | `CLAUDE.md` |
| Architecture, data flow, API | `docs/architecture.md` |
| Frontend/UX rules — tokens, components, RTL, feedback, a11y | `docs/design-system.md` |
| Non-functional requirements — security, privacy, logging, performance, a11y, RTL, cost, availability | `docs/nfr.md` |
| Setting up a new machine — tools, `.env`, database, Claude Code pieces, sandbox | `docs/dev-setup.md` |
| UI components — props, responsibilities | `docs/components.md` |
| Data shapes, JSON schema | `docs/data-schema.md` |
| Feature design / requirements — feature and risky tiers | `docs/superpowers/specs/YYYY-MM-DD-<feature>-design.md` |
| Implementation plan steps — **risky tier only** | `docs/superpowers/plans/YYYY-MM-DD-<feature>.md` |
| Backlog items | A GitHub issue, created only after the developer approves its title, body and labels (see "The backlog: GitHub issues") |

## graphify

Local machines only: a knowledge graph in `graphify-out/` (gitignored), kept fresh by per-machine
hooks. Cloud sessions have neither; search the code directly. Setup: `graphify hook install`.

## Agent skills

### Issue tracker

Issues live in this repo's GitHub Issues, created only after the developer approves them. See `docs/agents/issue-tracker.md`.

### Triage labels

The five triage roles map onto this repo's labels (moving to the canonical names). See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: `GLOSSARY.md` is the glossary, ADRs go in `docs/adr/`. See `docs/agents/domain.md`.
