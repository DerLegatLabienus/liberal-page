// Shared by the loop's proof commands (`loop:gate`, `loop:proof`, `loop:guard`): the result
// object every command builds, the fixed evidence-block format rendered from it, and the git
// facts every result carries.
//
// Each command builds one typed result (`EvidenceHeader` plus its own details) and prints it in
// one of two forms, both from that same object:
//   - by default, a Markdown block that starts with a marker comment, so a later check (the PR
//     body, the review pass) can find it without parsing prose. The marker names the command;
//     the verdict line says whether it passed;
//   - with `--json`, the object itself as one JSON document.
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

/** What a command prints on stdout: the result as JSON (`--json`), or its Markdown block. */
export function formatOutput(result: EvidenceHeader, markdown: string, json: boolean): string {
  return `${json ? JSON.stringify(result, null, 2) : markdown}\n`
}

/**
 * The block for a PR body: the Markdown block, a blank line, then the same result as JSON in a
 * collapsed `<details>` section with a json fence. Backticks in the JSON are written as \u0060
 * (still valid JSON), so no value can close the fence early.
 */
export function formatPrEvidence(result: EvidenceHeader, markdown: string): string {
  const json = JSON.stringify(result, null, 2).replace(/`/g, '\\u0060')
  return [
    markdown,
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

const JSON_FENCE = /^```json[ \t]*\r?\n([\s\S]*?)\r?\n```[ \t]*\r?$/gm

/**
 * A command's result from a larger text (a PR body), read from the json fences that
 * `formatPrEvidence` writes (LF or CRLF). Returns the first fence that parses to an object with
 * this command, `schemaVersion` 1, a verdict, a commit and a tree state; null when there is
 * none, so a reader of another schema version fails closed rather than misreading fields.
 */
export function findEvidenceResult<C extends EvidenceCommand>(text: string, command: C): EvidenceResults[C] | null {
  for (const match of text.matchAll(JSON_FENCE)) {
    let parsed: unknown
    try {
      parsed = JSON.parse(match[1])
    } catch {
      continue
    }
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) continue
    const r = parsed as Partial<EvidenceHeader>
    if (
      r.schemaVersion === SCHEMA_VERSION && r.command === command &&
      (r.verdict === 'pass' || r.verdict === 'fail') &&
      typeof r.commit === 'string' && typeof r.dirty === 'boolean'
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
