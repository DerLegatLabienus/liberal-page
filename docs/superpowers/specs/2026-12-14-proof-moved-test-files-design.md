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
2. Every name it imported is imported by the new file (`type X` is covered by a value import of
   `X`, since merged imports may combine both).
3. The new file holds nothing else: its imports, the moved blocks, and wrapper lines
   `describe('<name>', () => {` and `})`. Any other line (a top-level hook, a helper, a mock)
   rejects every move into that file, since it could change how the moved tests run.
4. The block has no file-scoped call (`vi.mock`, `vi.doMock`, `vi.unmock`, `vi.doUnmock`,
   `vi.hoisted`): those apply to the whole file, so the block's meaning depends on its file.

Moving tests into an **existing** test file is still "test file deleted": that file's other code
could affect them, and is out of scope here.

The suite must still be green on master's source and on the branch, as before. The evidence
block lists each moved file with `tests moved unchanged into <file>`.

## Where

`scripts/loop/proof.ts` (`movedTestFiles`, used by `compareRefactorTests` and the refactor branch
of `prove`); tests in `tests/unit/loop/proof.test.ts`.
