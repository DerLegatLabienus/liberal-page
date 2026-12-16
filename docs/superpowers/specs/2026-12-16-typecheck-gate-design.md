# Type-check `server/` and `scripts/` in the gate and CI (#20)

## Problem

The gate's type check, `npx tsc --noEmit`, ran against the root `tsconfig.json`, which has
`"files": []` and only `references`. It checked no files. `npm run build` (`tsc -b`) covers
`src/` only. So `server/` and `scripts/` were never type-checked, locally or in CI. Turning the
check on found:

- 4 errors in `server/`: `import.meta` refused under `"module": "commonjs"`, the DOM-only
  `RequestInfo` type, no declarations for `bidi-js`, and `BillPollUpdate.status` typed
  `string | null` for a `NOT NULL` column (the poller could write `null` when a bill had no
  stored status).
- In `scripts/`: `regen-share-pages.ts` imported `./server/...`, a path that does not exist from
  `scripts/`, so `npm run letters:regen` failed at load (`ERR_MODULE_NOT_FOUND`). Its `--create`
  branch called a removed `LettersRepository.create` and wrote a test letter, with a hardcoded
  personal address, to whichever database it pointed at.

## Decision

- New `npm run typecheck`: `tsc --noEmit -p tsconfig.server.json && tsc --noEmit -p
  tsconfig.scripts.json`. `src/` stays with `npm run build`.
- `tsconfig.server.json`: `"module": "ESNext"`, `"moduleResolution": "bundler"`,
  `"types": ["node"]`, matching how the server runs (ESM under `tsx`).
- New `tsconfig.scripts.json` extends it, with `ES2022` and `DOM` libs (`Array.at`, and
  Playwright `page.evaluate` callbacks in `migrate-media.ts`).
- The gate's `tsc` check, CI's `lint-typecheck` job, `CLAUDE.md` and the loop's `PROMPT.md` run
  `npm run typecheck` instead of `npx tsc --noEmit`. `loop:gate` drops its "root tsconfig checks
  no files — #20" note, now false.
- Fixes: `server/types/bidi-js.d.ts`; `Parameters<typeof fetch>[0]` in `fetch-logger.ts`;
  `BillPollUpdate.status` optional, and the poller leaves it out when the status did not change;
  `regen-share-pages.ts` imports from `../server/` and loses its `--create` branch.

## Risk

CI configuration (`.github/workflows/test.yml`) is risky tier. The change replaces one command in
one step; the developer asked for it in the session that made it. Rollback: revert the commit.
