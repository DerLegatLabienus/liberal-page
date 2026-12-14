// CLI for the unattended loop: run the gate (the four checks every push needs) and print the
// result as one evidence block, so a PR carries gate results produced by a script.
// Usage: npm run -s loop:gate [-- --markdown]
//
// All four checks run even when one fails: `npm test`, `npx tsc --noEmit`, `npm run lint`,
// `npm run build`. The result is one GateResult (defined below; its header in evidence.ts): per check its command, verdict,
// exit code and a summary with the counts read from its output (tests passed/failed/skipped,
// type errors, lint errors/warnings). stdout carries only that result: the object as JSON by
// default (`--json` says so explicitly), or the Markdown block with `--markdown`. Progress and the last lines of each failing
// check go to stderr. Each check runs through `sh -c '<command> 2>&1'`, so its
// stdout and stderr arrive as one stream in the order they were written.
//
// Exit codes: 0 = all four checks passed; 1 = at least one check failed;
//             2 = the gate could not run (e.g. git could not report the commit, an unknown argument).
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  formatEvidenceBlock, formatOutput, SCHEMA_VERSION, treeState, type EvidenceHeader, type Verdict,
} from './evidence.js'

export type CheckName = 'test' | 'tsc' | 'lint' | 'build'

export interface GateCheck {
  name: CheckName
  /** The command, run as given by `sh` and shown in the block. Fixed text, never user input. */
  display: string
}

export const GATE_CHECKS: readonly GateCheck[] = [
  { name: 'test', display: 'npm test' },
  { name: 'tsc', display: 'npx tsc --noEmit' },
  { name: 'lint', display: 'npm run lint' },
  { name: 'build', display: 'npm run build' },
]

/** How many lines of a failing check's output go to stderr. */
export const TAIL_LINES = 20
/** Upper bound on a telling line, so one check cannot flood the block. */
export const MAX_LINE_CHARS = 200
/** A check that runs longer than this is killed and reported as timed out. */
export const CHECK_TIMEOUT_MS = 20 * 60 * 1000
/**
 * Added to tsc's line while the root tsconfig.json has `"files": []` and no `include` (#20):
 * `npx tsc --noEmit` then checks nothing, and a bare "no errors" would mislead.
 */
export const TSC_NO_FILES_NOTE = 'root tsconfig checks no files — #20'

export interface CheckResult {
  name: CheckName
  display: string
  /** The process exit status; null when it could not start or was killed. */
  exitCode: number | null
  /** stdout and stderr together, in the order written. */
  output: string
  /** Set when the process could not be started (e.g. ENOENT). */
  error?: string
  /** Set when the process was killed by a signal. */
  signal?: string
  /** Set when the process was killed for running past CHECK_TIMEOUT_MS. */
  timedOut?: boolean
  /** Context appended to the telling line in brackets (e.g. TSC_NO_FILES_NOTE). */
  note?: string
}

// eslint-disable-next-line no-control-regex
const ANSI = /\u001b\[[0-9;?]*[A-Za-z]/g

function stripAnsi(text: string): string {
  return text.replace(ANSI, '')
}

/**
 * One line, safe to put in the block: no ANSI codes, no line breaks (a blank line would end the
 * block for `findEvidenceBlock`), whitespace collapsed, length capped.
 */
export function flattenLine(text: string): string {
  const flat = stripAnsi(text).replace(/\s+/g, ' ').trim()
  return flat.length <= MAX_LINE_CHARS ? flat : `${flat.slice(0, MAX_LINE_CHARS - 1)}…`
}

/** npm's own lines (the `> script` header, the `npm error` trailer) never tell anything. */
function isNpmNoise(line: string): boolean {
  return /^> /.test(line) || /^npm (error|ERR!|warn|WARN|notice)(\s|$)/.test(line)
}

function meaningfulLines(output: string): string[] {
  return stripAnsi(output)
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l !== '' && !isNpmNoise(l))
}

function lastOf(lines: string[], fallback: string): string {
  return lines.length > 0 ? lines[lines.length - 1] : fallback
}

const TS_ERROR = /\berror TS\d+/

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`
}

/**
 * The one line of a check's output that says how it went: vitest's `Tests` summary, tsc's error
 * count, eslint's problem count, the build's `built in` line or its first error. Display only:
 * whether a check passed is decided by its exit code, never by this line.
 */
export function tellingLine(name: CheckName, output: string, exitCode: number | null): string {
  return flattenLine(pickTellingLine(name, output, exitCode))
}

function pickTellingLine(name: CheckName, output: string, exitCode: number | null): string {
  const lines = meaningfulLines(output)
  const passed = exitCode === 0
  switch (name) {
    case 'test': {
      // Matches `Tests  12 passed (12)`, not `Test Files ...` or `Failed Tests ...`.
      const summary = lines.filter((l) => /^Tests\s+/.test(l))
      if (summary.length === 0) return lastOf(lines, 'no output')
      // vitest exits 1 on unhandled errors even when every test passed; its `Errors` line says so.
      const errors = lines.filter((l) => /^Errors\s+\d+ errors?\b/.test(l))
      const tests = summary[summary.length - 1]
      return errors.length > 0 ? `${tests}; ${errors[errors.length - 1]}` : tests
    }
    case 'tsc': {
      // Counted from the lines, since piped tsc output may have no `Found N errors` summary.
      const errors = lines.filter((l) => TS_ERROR.test(l)).length
      if (errors > 0) return plural(errors, 'error')
      return passed ? 'no errors' : lastOf(lines, 'no output')
    }
    case 'lint': {
      const summary = lines.find((l) => /^✖ \d+ problems?\b/.test(l))
      if (summary) return summary
      return passed ? 'no problems' : lastOf(lines, 'no output')
    }
    case 'build': {
      if (passed) return lines.find((l) => /\bbuilt in\b/.test(l)) ?? lastOf(lines, 'no output')
      const tsErrors = lines.filter((l) => TS_ERROR.test(l))
      if (tsErrors.length > 0) return `${plural(tsErrors.length, 'error')}; first: ${tsErrors[0]}`
      // vite prints `error during build:`, then the cause, then a stack trace.
      const marker = lines.findIndex((l) => /^error during build:?$/.test(l))
      if (marker !== -1 && marker + 1 < lines.length) return lines[marker + 1]
      // Only a line that starts like an error: rollup warnings ("... cause errors when bundled")
      // and chunk names (`ErrorBoundary-abc.js`) merely contain the word.
      return lines.find((l) => /^(error|Error|\[vite\])/.test(l)) ?? lastOf(lines, 'no output')
    }
  }
}

/** What a check's output says, read for display only: never used to decide the verdict. */
export interface GateSummary {
  /** The telling line shown in the Markdown block (see tellingLine). */
  text: string
  /** vitest's `Tests` summary. */
  tests?: { passed: number; failed: number; skipped: number; total: number }
  /** vitest's `Errors` summary: unhandled errors outside any test. */
  unhandledErrors?: number
  /** `error TS` lines: tsc's errors, or the build's `tsc -b` errors. */
  typeErrors?: number
  /** eslint's problem count. */
  lint?: { errors: number; warnings: number }
}

/** One check in the result. */
export interface GateCheckEntry {
  name: CheckName
  /** The command as run. */
  cmd: string
  verdict: Verdict
  /** The process exit status; null when it could not start or was killed. */
  exitCode: number | null
  /** Why the process did not end by itself; null when it did. */
  stopped: { reason: 'timeout' | 'could-not-run' | 'signal'; detail: string } | null
  /** Context shown after the telling line (e.g. TSC_NO_FILES_NOTE); null when there is none. */
  note: string | null
  summary: GateSummary
}

export interface GateResult extends EvidenceHeader<'gate'> {
  checks: GateCheckEntry[]
}

function count(line: string, word: string): number {
  const m = new RegExp(`(\\d+) ${word}\\b`).exec(line)
  return m ? Number(m[1]) : 0
}

/** The counts in a check's output, next to its telling line. */
export function summarizeCheck(name: CheckName, output: string, exitCode: number | null): GateSummary {
  const summary: GateSummary = { text: tellingLine(name, output, exitCode) }
  const lines = meaningfulLines(output)
  const passed = exitCode === 0
  const typeErrors = lines.filter((l) => TS_ERROR.test(l)).length
  switch (name) {
    case 'test': {
      const tests = lines.filter((l) => /^Tests\s+/.test(l)).pop()
      if (tests) {
        const total = /\((\d+)\)\s*$/.exec(tests)
        summary.tests = {
          passed: count(tests, 'passed'),
          failed: count(tests, 'failed'),
          skipped: count(tests, 'skipped'),
          total: total ? Number(total[1]) : count(tests, 'passed') + count(tests, 'failed') + count(tests, 'skipped'),
        }
      }
      const errors = lines.filter((l) => /^Errors\s+\d+ errors?\b/.test(l)).pop()
      if (errors) summary.unhandledErrors = Number(/\d+/.exec(errors)![0])
      break
    }
    case 'tsc':
      if (typeErrors > 0 || passed) summary.typeErrors = typeErrors
      break
    case 'lint': {
      const problems = lines.find((l) => /^✖ \d+ problems?\b/.test(l))
      if (problems) summary.lint = { errors: count(problems, 'errors?'), warnings: count(problems, 'warnings?') }
      else if (passed) summary.lint = { errors: 0, warnings: 0 }
      break
    }
    case 'build':
      if (typeErrors > 0) summary.typeErrors = typeErrors
      break
  }
  return summary
}

/** A finished check as it goes into the result. */
export function gateCheck(result: CheckResult): GateCheckEntry {
  const stopped: GateCheckEntry['stopped'] = result.timedOut
    ? { reason: 'timeout', detail: `timed out after ${CHECK_TIMEOUT_MS / 60_000} min` }
    : result.error
      ? { reason: 'could-not-run', detail: result.error }
      : result.signal ? { reason: 'signal', detail: result.signal } : null
  return {
    name: result.name,
    cmd: result.display,
    verdict: result.exitCode === 0 ? 'pass' : 'fail',
    exitCode: result.exitCode,
    stopped,
    note: result.note ?? null,
    summary: summarizeCheck(result.name, result.output, result.exitCode),
  }
}

/** The check's line in the block, e.g. ``- lint (`npm run lint`): FAIL (exit 1) — ✖ 1 problem``. */
export function checkLine(check: GateCheckEntry): string {
  const label = `- ${check.name} (\`${check.cmd}\`)`
  if (check.stopped?.reason === 'timeout') return `${label}: FAIL — ${check.stopped.detail}`
  if (check.stopped?.reason === 'could-not-run') return `${label}: FAIL — ${flattenLine(`could not run: ${check.stopped.detail}`)}`
  if (check.stopped?.reason === 'signal') return `${label}: FAIL — killed by ${check.stopped.detail}`
  const status = check.exitCode === 0
    ? 'pass'
    : check.exitCode === null ? 'FAIL' : `FAIL (exit ${check.exitCode})`
  const telling = check.summary.text
  return `${label}: ${status} — ${check.note ? `${telling} (${flattenLine(check.note)})` : telling}`
}

/** Pass only when there were checks and every one exited 0. */
export function gateVerdict(results: CheckResult[]): Verdict {
  return results.length > 0 && results.every((r) => r.exitCode === 0) ? 'pass' : 'fail'
}

export function buildGateResult(results: CheckResult[], tree: { commit: string; dirty: boolean }): GateResult {
  return {
    schemaVersion: SCHEMA_VERSION,
    command: 'gate',
    verdict: gateVerdict(results),
    commit: tree.commit,
    dirty: tree.dirty,
    checks: results.map(gateCheck),
  }
}

/** The Markdown block, rendered from the result alone. */
export function gateMarkdown(result: GateResult): string {
  return formatEvidenceBlock(result, result.checks.map(checkLine))
}

/** The last `n` lines of a check's output, for stderr, without npm's own lines. */
export function failureTail(output: string, n: number = TAIL_LINES): string {
  const lines = stripAnsi(output).replace(/\r/g, '').split('\n').filter((l) => !isNpmNoise(l.trim()))
  while (lines.length > 0 && lines[lines.length - 1].trim() === '') lines.pop()
  return lines.slice(-n).join('\n')
}

/**
 * TSC_NO_FILES_NOTE when the root tsconfig.json (its text, or null if unreadable) has
 * `"files": []` and no `include`, so `npx tsc --noEmit` checks nothing; otherwise undefined.
 */
export function tscNote(tsconfigText: string | null): string | undefined {
  if (tsconfigText === null) return undefined
  let config: unknown
  try {
    config = JSON.parse(tsconfigText)
  } catch {
    return undefined
  }
  if (typeof config !== 'object' || config === null) return undefined
  const { files, include } = config as { files?: unknown; include?: unknown }
  return Array.isArray(files) && files.length === 0 && include === undefined ? TSC_NO_FILES_NOTE : undefined
}

/** Large enough that a noisy test run is never cut off (the default ~1 MiB kills the child). */
const MAX_BUFFER = 64 * 1024 * 1024

function runCheck(check: GateCheck): CheckResult {
  // One merged pipe keeps stdout and stderr in order. `exec` makes the command the shell's own
  // process, so the timeout's SIGTERM reaches it rather than only the shell.
  const res = spawnSync('/bin/sh', ['-c', `exec ${check.display} 2>&1`], {
    encoding: 'utf8',
    maxBuffer: MAX_BUFFER,
    timeout: CHECK_TIMEOUT_MS,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: '0' },
  })
  const timedOut = (res.error as NodeJS.ErrnoException | undefined)?.code === 'ETIMEDOUT'
  return {
    name: check.name,
    display: check.display,
    exitCode: res.status,
    output: `${res.stdout ?? ''}${res.stderr ?? ''}`,
    ...(res.error ? { error: res.error.message } : {}),
    ...(res.signal ? { signal: res.signal } : {}),
    ...(timedOut ? { timedOut: true } : {}),
  }
}

function readRootTsconfig(): string | null {
  try {
    return fs.readFileSync('tsconfig.json', 'utf8')
  } catch {
    return null
  }
}

/** JSON unless `--markdown` comes after any `--json`; anything else is an error. */
export function parseGateArgs(argv: string[]): { json: boolean } {
  let json = true
  for (const a of argv) {
    if (a === '--json') json = true
    else if (a === '--markdown') json = false
    else throw new Error(`unknown argument: ${a}`)
  }
  return { json }
}

export interface GateDeps {
  run: (check: GateCheck) => CheckResult
  tree: () => { commit: string; dirty: boolean }
  /** The root tsconfig.json's text, or null; read at run time for the tsc note. */
  readTsconfig: () => string | null
  stderr: (text: string) => void
  stdout: (text: string) => void
}

const defaultDeps: GateDeps = {
  run: runCheck,
  tree: () => treeState(),
  readTsconfig: readRootTsconfig,
  stderr: (text) => console.error(text),
  stdout: (text) => { process.stdout.write(text) },
}

export function main(deps: GateDeps = defaultDeps, argv: string[] = []): number {
  const { run, tree, readTsconfig, stderr, stdout } = deps
  let args: { json: boolean }
  try {
    args = parseGateArgs(argv)
  } catch (e) {
    stderr(`error: ${(e as Error).message}`)
    stderr('usage: npm run -s loop:gate [-- --json | --markdown]')
    return 2
  }
  // Taken before the checks run, so the block describes the tree the gate ran on.
  let state: { commit: string; dirty: boolean }
  try {
    state = tree()
  } catch {
    stderr('error: loop:gate could not read the commit and tree state from git')
    return 2
  }

  const results: CheckResult[] = []
  for (const check of GATE_CHECKS) {
    stderr(`loop:gate: running ${check.display} ...`)
    const result = run(check)
    if (check.name === 'tsc') {
      const note = tscNote(readTsconfig())
      if (note) result.note = note
    }
    results.push(result)
    if (result.exitCode !== 0) {
      const why = result.timedOut
        ? `timed out after ${CHECK_TIMEOUT_MS / 60_000} min`
        : result.error ?? (result.signal ? `killed by ${result.signal}` : `exit ${result.exitCode}`)
      stderr(`--- ${check.name} failed (${why}): last ${TAIL_LINES} lines ---`)
      const tail = failureTail(result.output)
      if (tail !== '') stderr(tail)
      stderr(`--- end of ${check.name} ---`)
    }
  }

  const result = buildGateResult(results, state)
  stdout(formatOutput(result, gateMarkdown, args.json))
  return result.verdict === 'pass' ? 0 : 1
}

// Run only as a script, so the tests can import the functions above without side effects.
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  // Set the exit code and let the process end by itself: process.exit() could cut off output
  // still queued on a pipe.
  try {
    process.exitCode = main(defaultDeps, process.argv.slice(2))
  } catch {
    console.error('error: loop:gate failed unexpectedly')
    process.exitCode = 2
  }
}
