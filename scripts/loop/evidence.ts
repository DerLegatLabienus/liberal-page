// Shared by the loop's proof commands (`loop:gate`, `loop:guard`): the fixed
// evidence-block format and the git facts every block carries.
//
// Each command prints one block that starts with a marker comment, so a later check (the PR
// body, the review pass) can find the block without parsing prose. The marker names the
// command; the verdict line says whether it passed.
//
// Each command first builds one typed result object (EvidenceResult and the command's own
// fields); the Markdown block, `--json` and the PR-body form are all rendered from it, so they
// cannot disagree. A reader that wants the facts parses the JSON (`findEvidenceJson`), never
// the Markdown.
import { execFileSync } from 'node:child_process'

export type EvidenceCommand = 'gate' | 'guard'
export type Verdict = 'pass' | 'fail'

/** Bumped when a field is removed, renamed or changes meaning; adding a field does not bump it. */
export const EVIDENCE_SCHEMA_VERSION = 1

/** The fields every command's result object starts with. */
export interface EvidenceResult {
  schemaVersion: typeof EVIDENCE_SCHEMA_VERSION
  command: EvidenceCommand
  verdict: Verdict
  /** The commit the command ran at (short SHA). */
  commit: string
  /** Whether the working tree had uncommitted changes when the command ran. */
  dirty: boolean
  /** The commit compared against (full SHA), for commands that compare two trees. */
  base?: string
}

/** The first line of every block, e.g. `<!-- loop:gate -->`. */
export function evidenceMarker(command: EvidenceCommand): string {
  return `<!-- loop:${command} -->`
}

export interface EvidenceBlock {
  command: EvidenceCommand
  verdict: Verdict
  /** The commit the command ran at (short or full SHA). */
  commit: string
  /** Whether the working tree had uncommitted changes when the command ran. */
  dirty: boolean
  /** One line per check or finding, already formatted by the command. */
  lines: string[]
}

/**
 * The block as Markdown: marker, a heading line with the verdict, the commit and tree state,
 * then the command's own lines. Lines are printed as given, so each command owns its detail.
 */
export function formatEvidenceBlock(block: EvidenceBlock): string {
  return [
    evidenceMarker(block.command),
    `**loop:${block.command}: ${block.verdict.toUpperCase()}**`,
    `- commit: \`${block.commit}\`${block.dirty ? ' (uncommitted changes present)' : ''}`,
    ...block.lines,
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

/** One JSON document: what `--json` prints. */
export function formatEvidenceJson(result: EvidenceResult): string {
  return JSON.stringify(result, null, 2)
}

function jsonSummary(command: EvidenceCommand): string {
  return `<summary>loop:${command} JSON</summary>`
}

/**
 * The form for a PR body: the Markdown block, a blank line, then the same result as JSON in a
 * collapsed `<details>` section. The blank line ends the block for `findEvidenceBlock`; the JSON
 * is found by `findEvidenceJson`.
 */
export function formatEvidenceForPr(markdown: string, result: EvidenceResult): string {
  return [
    markdown,
    '',
    '<details>',
    jsonSummary(result.command),
    '',
    '```json',
    formatEvidenceJson(result),
    '```',
    '',
    '</details>',
  ].join('\n')
}

/** The JSON after one `<summary>` occurrence, parsed, or null. */
function jsonAfter(rest: string, command: EvidenceCommand): EvidenceResult | null {
  const open = rest.match(/\r?\n```json\r?\n/)
  if (!open || open.index === undefined) return null
  const body = rest.slice(open.index + open[0].length)
  // Pretty-printed JSON never has a line that is only ``` (every string is quoted), so the
  // first such line closes the fence.
  const close = body.search(/(^|\r?\n)```[ \t]*(\r?\n|$)/)
  if (close === -1) return null
  let parsed: unknown
  try {
    parsed = JSON.parse(body.slice(0, close))
  } catch {
    return null
  }
  if (typeof parsed !== 'object' || parsed === null) return null
  const r = parsed as Partial<EvidenceResult>
  return r.command === command && r.schemaVersion === EVIDENCE_SCHEMA_VERSION ? (parsed as EvidenceResult) : null
}

/**
 * The parsed result object a PR body carries for a command (see formatEvidenceForPr), or null
 * when there is none that parses as that command's object at this schema version. When the
 * summary line occurs more than once (quoted in prose, or an older block left above a newer
 * one), the last one that parses wins. Works on LF and CRLF bodies. The fields past the
 * common ones are not checked here: use the command's own reader (readGateResult,
 * readGuardReport) for its typed object.
 */
export function findEvidenceJson(text: string, command: EvidenceCommand): EvidenceResult | null {
  const summary = jsonSummary(command)
  let found: EvidenceResult | null = null
  for (let at = text.indexOf(summary); at !== -1; at = text.indexOf(summary, at + summary.length)) {
    found = jsonAfter(text.slice(at), command) ?? found
  }
  return found
}

/** The output modes every command takes: the Markdown block (default), `--json`, `--pr-body`. */
export type OutputMode = 'markdown' | 'json' | 'pr-body'

/** Renders a result in the asked-for mode; `markdown` is the command's own block. */
export function renderEvidence(mode: OutputMode, markdown: string, result: EvidenceResult): string {
  if (mode === 'json') return formatEvidenceJson(result)
  if (mode === 'pr-body') return formatEvidenceForPr(markdown, result)
  return markdown
}

/** The output flag from a command's arguments: `--json` or `--pr-body`, at most one. */
export function outputModeFlag(flag: string): OutputMode | null {
  if (flag === '--json') return 'json'
  if (flag === '--pr-body') return 'pr-body'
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
