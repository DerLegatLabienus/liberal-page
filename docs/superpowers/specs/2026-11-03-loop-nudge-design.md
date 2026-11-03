# Loop nudge: a stuck loop points the developer at one thing to do

**Tier:** feature (loop tooling; no risky area). **Date:** 2026-11-03.

## Problem

When `npm run loop:next` finds nothing it may build or plan, it prints `{"action":"none"}` (or
exits 2 at the open-PR limit) and the run ends silently. The loop is then stuck until the
developer does something, but nothing tells them what. On 2026-11-03 the backlog had 23 open
issues and no `ready-for-agent` one, and the run said only "nothing to do".

## Behaviour

- `loop:next` adds a `nudge` to `{"action":"none",…}`. At the open-PR limit it still exits 2 and
  also prints `{"action":"wait","waitingPlans":[…],"nudge":…}` on stdout.
- `nudge` is `null` when nothing waits on the developer, otherwise
  `{kind,id,number,title,url,why,todo,alsoWaiting}`.
- The one item is chosen by `selectNudge` (`scripts/loop/nudge.ts`, pure), in this order:
  1. `answer-plan`: a loop plan waiting for an answer (one reply unblocks a build);
  2. `review-pr`: the oldest open loop PR (merging frees an open-PR slot and its issue);
  3. the owner's open issues, most urgent priority first; within one priority `answer-loop`
     (`needs-info`), `unstick` (`ready-for-agent`, but the loop will never take it: every loop PR
     for it is closed or merged, or its approved plan lists risky areas), `triage` (`needs-triage`
     or no workflow label), `build-yourself` (`ready-for-human`), `risky`; then the lowest number.
     `wontfix` issues, other `ready-for-agent` issues (the loop's own queue), pull requests and other authors' issues are left out (the repository is public, so only the
     owner's text may reach the developer as a suggestion).
- The run (PROMPT.md, **Nudge**) reads that item the way it already may (`loop:issue`: body and
  owner comments only), writes three to six sentences on what needs to be done, and ends with a
  report whose first sentence names the item and the action, so it works as the notification.
- Read only: the nudge posts no comment and changes no label. Adding `ready-for-agent` stays the
  developer's decision.

## Tests

`tests/unit/loop/nudge.test.ts`: null when nothing waits; the ordering above; owner/PR/wontfix
filtering; `unstick` for a stuck ready-for-agent issue; no double entry for an issue whose plan waits; `alsoWaiting` counts.

## Relation to other work

#48 (loop triage) would let the loop triage issues itself. The nudge is the read-only step
before it: it tells the developer which issue to triage. When #48 ships, the `triage` kind
mostly disappears from nudges.
