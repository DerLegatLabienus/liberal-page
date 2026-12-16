# Setting up a new device

From a fresh machine to a passing `npm run -s loop:gate`. Commands, ports and day-to-day workflow
are in `CLAUDE.md`; this page is only what a new machine needs once.

The developer works in **WSL2 (Ubuntu-20.04) on Windows**. On Windows, the repo is reached at
`\\wsl.localhost\Ubuntu-20.04\home\<user>\claude-projects\liberal-page`. Everything below runs
inside WSL.

## 1. Tools

| Tool | Why | Check |
|---|---|---|
| **Node 22.23.4+** (`package.json` `engines`, `.nvmrc`, and what CI and Render pin) | Everything | `node --version` → `v22.23.4` or later 22.x |
| **git** | — | `git --version` |
| **GitHub CLI**, signed in (`gh auth login`) | The backlog is GitHub issues; the loop scripts, `gh run watch` for CI | `gh auth status` |
| **Docker** (Docker Desktop with WSL integration, or Docker in WSL) | Only for the offline local database and the optional MinIO | `docker compose version` |
| **Python 3.10+** | Only for graphify (step 6) | `python3 --version` |

## 2. Clone and install

```bash
git clone https://github.com/DerLegatLabienus/liberal-page.git
cd liberal-page
npm install
npx playwright install chromium   # only for npm run smoke:browser
```

## 3. Environment (`.env`)

```bash
cp .env.example .env
```

`.env.example` explains every variable. A local machine needs only these:

| Variable | Set it to |
|---|---|
| `DATABASE_URL` | A safe database: see step 4. **Never the Neon `production` branch.** |
| `JWT_SECRET` | Any long random string (`openssl rand -hex 32`). Without it, every sign-in fails. |
| `ALLOW_DEV_LOGIN` | `true`, to get the "Dev Sign In (admin)" / "(member)" buttons instead of a real Google account. It can never take effect on the deployed backend (`server/services/auth-providers/dev.ts`). |

Everything else (Resend, Anthropic, Calendly, Turnstile, R2) can stay unset. Each integration
degrades without crashing (step 8).

## 4. Database

Pick one; switching later is a one-line `DATABASE_URL` edit in `.env` (step 3). Tests need
neither: they use in-memory pglite. Never `production` (step 7); why that line exists: the
incident note in `docs/superpowers/specs/2026-07-24-local-database-environment-design.md`.

- **Neon `dev` branch (default).** Project `Liberal-page`, branch `dev`: a schema-only branch
  (Beta) forked from `production`, with zero real rows copied, ever, at the storage level. Its
  schema was then rebuilt by running every migration file (`runMigrations()`, the same code path
  as a fresh local Postgres) rather than trusting the clone's structure: Drizzle's migrator
  tracks which migrations have run in its own journal table, and a structural clone alone would
  desync from that. Copy its connection string from the Neon console.
- **Local Docker Postgres (offline).** Set `DATABASE_URL` to the commented Docker line in
  `.env.example`. Then:
  - `npm run db:up` start it; `npm run db:down` stop it;
  - `npm run db:reset` wipe the volume and start fresh;
  - `npm run db:seed` load the JSON baseline as test data.

  Ephemeral run: `npm run db:reset` → `npm run dev` (empty database).
  Preloaded run: `npm run db:up` → `npm run dev` → `npm run db:seed` (persists until reset).

Migrations apply when the server starts.

## 5. Check it works

```bash
npm run -s loop:gate   # tests, typecheck, lint, build — all four must pass
npm run dev            # http://localhost:5173 (frontend), http://localhost:3001 (API)
curl http://localhost:3001/api/health
```

Sign in with a Dev Sign In button to see the member and admin pages.

## 6. Claude Code on this machine

None of this is in the repo; each machine sets it up once.

- **MCP servers.** Neon (the production database; read and verify only) and Render (deploy
  status). Add them with `claude mcp add`, signed in to the developer's accounts. `CLAUDE.md`
  ("Infrastructure & Tooling Map") lists the project and workspace IDs.
- **graphify** (the code knowledge graph in `graphify-out/`, gitignored):
  1. `pip install --user graphifyy` (two y's), so `graphify` is on your `PATH`.
  2. `graphify hook install` in the repo, for the git hooks that rebuild the code layer.
  3. Copy the three hook scripts `graphify-guard.sh`, `graphify-post-merge.sh` and
     `graphify-stale-docs.sh` into `~/.claude/hooks/` from an existing machine, and add their
     entries to `.claude/settings.local.json` (`PreToolUse` for the guard, `SessionStart` for
     stale docs). They are per-machine and not in the repo.
  4. Build the graph once with `/graphify` in a Claude session. The docs layer needs an LLM, so
     it is only refreshed on request (`/graphify --update`).
- **Bash sandbox (`/sandbox`).** With the sandbox on, `tsx` cannot open its IPC pipe, so every
  `npm run loop:*` script, the gate and the dev server fail with `listen EPERM`. Linux cannot
  allow a single socket path, so choose one in `.claude/settings.local.json`:
  - **Safer (recommended):** run those commands outside the sandbox and keep sockets blocked:
    `"sandbox": { "excludedCommands": ["npm run *", "npx tsx *", "npx vitest *"] }`.
  - **⚠ Security risk:** `"sandbox": { "network": { "allowAllUnixSockets": true } }`. Every
    sandboxed command can then reach any local socket, **including the Docker socket, which is
    root on the host**. The developer's main machine uses this, as an accepted risk; do not
    copy it to a new machine without deciding that again.

## 7. Never on a development machine

- A `DATABASE_URL` pointing at Neon `production`. It holds real emails and live session tokens,
  and nothing in code stops it.
- Production secrets in `.env`. Production one-off scripts take the production URL on the
  command line only, from Neon's `get_connection_string`, and only with the developer's go-ahead
  (`CLAUDE.md`).

## 8. Local stack: what's real and what's faked

`npm run dev` runs the full frontend+backend+DB stack locally, but the external
integrations beyond Postgres are **not** stood up locally. Every one of them fails
closed or no-ops on a missing var rather than crashing the server, so it's safe to
run without any of this configured — you just won't exercise the real behavior:

- **Real locally:** Postgres — Neon `dev` or Docker for `npm run dev` (step 4), in-memory pglite
  (zero setup) for `npm test`. Sign-in — `ALLOW_DEV_LOGIN=true` (unset by default)
  adds "Dev Sign In (admin)"/"(member)" buttons that run the real session pipeline
  (allowlist, JWT, refresh tokens) without needing a real Google account; see
  `server/services/auth-providers/dev.ts` for the three-condition gate that keeps
  this out of production regardless.
- **Intentionally faked/no-op, not worth a local stand-in:** Resend email (`sendEmail()`
  logs + returns `{status:'skipped'}` without `RESEND_API_KEY` — this is deliberate,
  not a gap); Cloudflare Turnstile (fails open — verification skipped without
  `TURNSTILE_SECRET_KEY`, sends still counted); Calendly (`/api/meetings/booking-link`
  returns 409 `not_configured` without `CALENDLY_API_TOKEN`).
- **No local stand-in today, mocked only in tests:** Anthropic (503 on
  summarize/beautify without `ANTHROPIC_API_KEY`), the external Knesset
  OData/scraper APIs (live-hit only when `RUN_LIVE_KNESSET_TESTS` is set; unit tests
  mock `fetch` otherwise). Both are hosted/opaque APIs with no meaningful local fake,
  so mocking them in tests is correct and isn't expected to change.
- **R2 object storage — optional local stand-in via MinIO:** routes return 503
  without the `R2_*` vars (see `server/services/r2-client.ts` / `share-config.ts`).
  `docker compose --profile minio up -d minio` runs a local S3-compatible server
  (R2 itself speaks the S3 API, so `r2-client.ts` needs no code changes — just point
  the `R2_*` vars at it, see `.env.example`). Verified working end-to-end (put/get
  round trip through the app's exact `S3Client` construction) — the one catch found
  by testing it: MinIO only recognizes the AWS SDK's default bucket-as-subdomain
  addressing when `MINIO_DOMAIN` is set (already configured in `docker-compose.yml`),
  and the public base URL relies on `*.localhost` resolving to loopback (true on
  Linux/WSL2/macOS out of the box). Not part of the default `npm run dev`/`npm test`
  path — the `minio` service only starts when named explicitly (`--profile minio` or
  `docker compose up -d minio`).

## 9. Visual Companion (brainstorming in WSL2)

WSL2 is detected as Linux, so the brainstorm server's auto-detection does **not** enable foreground mode. Without `--foreground`, the server dies within seconds.

**Always start with `--foreground` + `run_in_background: true`:**

```bash
bash /path/to/start-server.sh --project-dir /path/to/project --host 0.0.0.0 --url-host localhost --foreground
# Bash tool must use run_in_background: true
```
