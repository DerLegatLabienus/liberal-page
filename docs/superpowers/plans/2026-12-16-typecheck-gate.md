# Plan: type-check `server/` and `scripts/` (#20)

Spec: `docs/superpowers/specs/2026-12-16-typecheck-gate-design.md`.

1. Fix the 4 `server/` errors; run `tsc --noEmit -p tsconfig.server.json` to 0 errors.
2. Add `tsconfig.scripts.json`; fix `regen-share-pages.ts`; run it to 0 errors; confirm the
   script now loads (`npx tsx scripts/regen-share-pages.ts` stops at its R2 check).
3. Add `npm run typecheck`; confirm it fails on a planted error.
4. Point the gate, CI, `CLAUDE.md` and `PROMPT.md` at it; update `gate.test.ts`.
5. Poller test: a poll with no new status keeps the stored one.
6. Gate, independent review, fix findings, merge to `master`, push; watch the CI run.
