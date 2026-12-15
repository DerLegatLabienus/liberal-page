# `loop:proof --refactor`: accept tests moved out of a deleted file

## Problem

A refactor that merges small test files into one (commit `b910f08` merged 40 into 10) cannot
pass `loop:proof --refactor`: any deleted test file is reported as "test file deleted", even when
every one of its tests now runs, unchanged, in another file.

## Rule

A deleted test file is no problem when its tests **moved unchanged** into a test file that is
**new** on the branch. All of these must hold, and any doubt fails closed:

1. Its body (everything but import statements, after the usual normalising of module paths)
   appears in the new file as **one contiguous block**, every line shifted by **one uniform
   whitespace prefix**. A line re-indented on its own, or any changed character, is changed logic.
2. The block sits **directly inside its own wrapper**: the line before it is
   `describe('<name>', () => {` and the line after it is `})`, both indented less than the block.
   Its hooks (`beforeEach`, `afterEach`, ...) then run only for its own tests.
   The name must be a plain `'…'` or `"…"` string: a backtick name could run code, and
   `describe.skip`, `.only` and `.each` change what runs.
3. The new file holds nothing else: the moved blocks, their wrappers, outer wrapper lines, and
   imports. Any other line (a top-level hook, a helper, a mock) rejects every move into the file.
4. The new file's imports are **exactly** what the moved files imported together: the same names
   from the same modules (relative paths resolved from each file, extensions dropped), nothing
   added and nothing missing. `type X` and `X` from one module count as the same import. Two moved
   files that take one name from different modules cannot share a file.
5. The block has no file-scoped call (`vi.mock`, `vi.doMock`, `vi.unmock`, `vi.doUnmock`,
   `vi.hoisted`), whose effect depends on the file, and no string or template literal spanning
   lines (found with the TypeScript parser), whose text the indent would change.

Git's rename detection may pair a deleted file with the new file (more than half the same text).
A renamed test file whose logic changed is split back into a deletion and a new file, and judged
by these rules; if the move is not accepted, the rename's own logic problem is reported.

**Not proved: that moved blocks leave each other alone.** Vitest isolates files, not `describe`
blocks. State that one block's existing code leaves behind, while the file is collected or while
its tests run (a stubbed global, an env var, fake timers), reaches the blocks after it. Rule 2 only
scopes hooks. The code is the author's own and unchanged, so this cannot slip in a weakened check,
but it can hide a regression in the source. Statically ruling it out is not possible for test-time
code, so the rule does not pretend to: each evidence line says the moved tests share the file's
module scope, for the reviewer to judge.

Moving tests into an **existing** test file is still "test file deleted": that file's other code
could affect them, and is out of scope here.

The suite must still be green on master's source and on the branch, as before. The evidence
block lists each moved file with `tests moved unchanged into <file>, sharing its module scope`.

Checked against `b910f08` (40 files merged into 10): all 40 accepted, suite 1,309 passed on both
sides.

## Where

`scripts/loop/proof.ts` (`movedTestFiles` and `splitRenamedMerges`, used by `compareRefactorTests` and the refactor branch
of `prove`); tests in `tests/unit/loop/proof.test.ts`.
