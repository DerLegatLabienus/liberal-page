// Shared by the loop's proof commands (`loop:gate`, `loop:proof`, `loop:guard`): the result
// object every command builds, the fixed evidence-block format rendered from it, and the git
// facts every result carries.
//
// Each command builds one typed result (`EvidenceHeader` plus its own details) and prints it in
// one of two forms, both from that same object:
//   - by default (or with `--json`), the object itself as one JSON document;
//   - with `--markdown`, a Markdown block that starts with a marker comment, so a later check
//     (the PR body, the review pass) can find it without parsing prose. The marker names the
//     command; the verdict line says whether it passed.
// For a PR body, `formatPrEvidence` writes the Markdown block followed by the JSON in a
// collapsed `<details>` section, and `findEvidenceResult` reads the object back.
import { execFileSync } from 'node:child_process'
import type { GateResult } from './gate.js'
import type { GuardResult } from './guard.js'
import type { ProofResult } from './proof.js'

export type EvidenceCommand = 'gate' | 'proof' | 'guard'
export type Verdict = 'pass' | 'fail'

/** Bumped when a field changes meaning or is removed; adding a field keeps the version. */
export const SCHEMA_VERSION = 1

/** The fields every command's result starts with. */
export interface EvidenceHeader<C extends EvidenceCommand = EvidenceCommand> {
  schemaVersion: typeof SCHEMA_VERSION
  command: C
  verdict: Verdict
  /** The commit the command ran at (short SHA). */
  commit: string
  /** Whether the working tree had uncommitted changes when the command ran. */
  dirty: boolean
}

/** Each command's full result, by command name. */
export interface EvidenceResults {
  gate: GateResult
  proof: ProofResult
  guard: GuardResult
}

/** The first line of every block, e.g. `<!-- loop:gate -->`. */
export function evidenceMarker(command: EvidenceCommand): string {
  return `<!-- loop:${command} -->`
}

/**
 * The block as Markdown: marker, a heading line with the verdict, the commit and tree state,
 * then the command's own lines, which each command renders from its result.
 */
export function formatEvidenceBlock(header: Omit<EvidenceHeader, 'schemaVersion'>, lines: string[]): string {
  return [
    evidenceMarker(header.command),
    `**loop:${header.command}: ${header.verdict.toUpperCase()}**`,
    `- commit: \`${header.commit}\`${header.dirty ? ' (uncommitted changes present)' : ''}`,
    ...lines,
  ].join('\n')
}

/** Finds a command's block in a larger text (a PR body). The block runs to the next blank line (LF or CRLF). */
export function findEvidenceBlock(text: string, command: EvidenceCommand): string | null {
  const start = text.indexOf(evidenceMarker(command))
  if (start === -1) return null
  // A blank line ends the block; PR bodies edited on the web can arrive with CRLF line ends.
  const end = text.slice(start).search(/\r?\n\r?\n/)
  return text.slice(start, end === -1 ? undefined : start + end)
}

/**
 * What a command prints on stdout: the result as JSON (the default), or its Markdown block (`--markdown`). The
 * block is rendered here from the result itself, so the two forms cannot disagree.
 */
export function formatOutput<R extends EvidenceHeader>(result: R, render: (r: R) => string, json: boolean): string {
  return `${json ? JSON.stringify(result, null, 2) : render(result)}\n`
}

/**
 * The block for a PR body: the Markdown block (rendered here from the result), a blank line,
 * then the same result as JSON in a collapsed `<details>` section with a json fence. Backticks
 * in the JSON are written as \u0060 (still valid JSON), so no value can close the fence early.
 */
export function formatPrEvidence<R extends EvidenceHeader>(result: R, render: (r: R) => string): string {
  const json = JSON.stringify(result, null, 2).replace(/`/g, '\\u0060')
  return [
    render(result),
    '',
    `<details><summary>loop:${result.command} as JSON</summary>`,
    '',
    '```json',
    json,
    '```',
    '',
    '</details>',
  ].join('\n')
}

/**
 * The bodies of the top-level json fences in a text: a line that is exactly ```` ```json ````
 * opens one, the next line that is exactly ```` ``` ```` closes it. Read line by line, so an
 * empty or unclosed fence earlier in the text cannot swallow a later one. Indented fences (in a
 * list item or quote) and CR-only line ends are not read.
 */
function jsonFences(text: string): string[] {
  const lines = text.split(/\r?\n/)
  const fences: string[] = []
  let open: string[] | null = null
  for (const line of lines) {
    const trimmed = line.replace(/[ \t]+$/, '')
    if (open === null) {
      if (trimmed === '```json') open = []
    } else if (trimmed === '```') {
      fences.push(open.join('\n'))
      open = null
    } else if (trimmed === '```json') {
      open = [] // an unclosed fence: start again at the new one
    } else {
      open.push(line)
    }
  }
  return fences
}

/** Each command's main list: a result without it is not one this reader understands. */
const MAIN_LIST: Record<EvidenceCommand, string> = { gate: 'checks', proof: 'files', guard: 'packagesAdded' }

/**
 * A command's result from a larger text (a PR body), read from the json fences that
 * `formatPrEvidence` writes (LF or CRLF). Returns the first fence that parses to an object with
 * this command, `schemaVersion` 1, a verdict, a commit, a tree state and the command's main
 * list; null when there is none, so a reader of another schema version fails closed rather than
 * misreading fields.
 */
export function findEvidenceResult<C extends EvidenceCommand>(text: string, command: C): EvidenceResults[C] | null {
  for (const body of jsonFences(text)) {
    let parsed: unknown
    try {
      parsed = JSON.parse(body)
    } catch {
      continue
    }
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) continue
    const r = parsed as Partial<EvidenceHeader> & Record<string, unknown>
    if (
      r.schemaVersion === SCHEMA_VERSION && r.command === command &&
      (r.verdict === 'pass' || r.verdict === 'fail') &&
      typeof r.commit === 'string' && typeof r.dirty === 'boolean' &&
      Array.isArray(r[MAIN_LIST[command]])
    ) return parsed as EvidenceResults[C]
  }
  return null
}

function git(args: string[], cwd?: string): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
}

/** HEAD's short SHA and whether the tree has uncommitted changes (untracked files count). */
export function treeState(cwd?: string): { commit: string; dirty: boolean } {
  return {
    commit: git(['rev-parse', '--short', 'HEAD'], cwd),
    dirty: git(['status', '--porcelain'], cwd) !== '',
  }
}

/**
 * The commit the branch is compared against: its merge base with `origin/master`, or with
 * `master` when there is no remote ref. `base` (a ref or SHA) replaces that ref, and is still
 * reduced to its merge base with HEAD: when the ref has moved past the branch point, a checkout
 * of the base, a `git show` at it and a `base...HEAD` diff all mean the same commit.
 */
export function resolveBase(base?: string, cwd?: string): string {
  if (base) return git(['merge-base', base, 'HEAD'], cwd)
  for (const ref of ['origin/master', 'master']) {
    try {
      return git(['merge-base', 'HEAD', ref], cwd)
    } catch {
      // try the next ref
    }
  }
  throw new Error('no base: neither origin/master nor master is reachable from HEAD')
}

/** Paths the branch changed since `base` (added, modified, renamed, deleted), committed only. */
export function changedPaths(base: string, cwd?: string): string[] {
  // quotePath=false: non-ASCII names (Hebrew) come out as they are, not as quoted octal escapes.
  const out = git(['-c', 'core.quotePath=false', 'diff', '--name-only', `${base}...HEAD`], cwd)
  return out === '' ? [] : out.split('\n')
}
