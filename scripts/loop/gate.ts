// CLI for the unattended loop: run the gate (the four checks every push needs) and print the
// result as one evidence block, so a PR carries gate results produced by a script.
// Usage: npm run -s loop:gate [-- --json | --pr-body]
//
// All four checks run even when one fails: `npm test`, `npx tsc --noEmit`, `npm run lint`,
// `npm run build`. stdout carries only the result (see evidence.ts): the Markdown block by
// default, `--json` one JSON document (GateResult), `--pr-body` the block followed by the JSON
// in a collapsed section. All three are rendered from one GateResult. Progress and the last lines
// of each failing check go to stderr. Each check runs through `sh -c '<command> 2>&1'`, so its
// stdout and stderr arrive as one stream in the order they were written.
//
// Exit codes: 0 = all four checks passed; 1 = at least one check failed;
//             2 = the gate could not run (an unknown argument, or git could not report the
//             commit).
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  EVIDENCE_SCHEMA_VERSION, findEvidenceJson, formatEvidenceBlock, outputModeFlag, renderEvidence, treeState,
  type EvidenceResult, type OutputMode, type Verdict,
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

/** How a check's process ended. Only `exited` has an exit code worth reading. */
export type CheckOutcome = 'exited' | 'timed-out' | 'could-not-run' | 'killed'

/** Counts parsed from a check's telling line, where the tool prints them. */
export interface GateSummary {
  /** The telling line as the block prints it (or why the check did not finish). */
  text: string
  /** vitest's `Tests` line. `total` is the number in brackets, null when absent. */
  tests?: { passed: number; failed: number; skipped: number; todo: number; total: number | null }
  /** eslint's summary; all zero when it printed none and passed. */
  lint?: { problems: number; errors: number; warnings: number }
  /** TypeScript errors counted (tsc, or a build that failed on them). */
  errors?: number
}

/** One check in the gate's result object. */
export interface GateCheckEntry {
  name: CheckName
  cmd: string
  verdict: Verdict
  /** The process exit status; null when it could not start, timed out or was killed. */
  exitCode: number | null
  outcome: CheckOutcome
  summary: GateSummary
  /** Context the block adds in brackets after the telling line (e.g. TSC_NO_FILES_NOTE). */
  note?: string
}

/** `loop:gate`'s result object: every output form is rendered from this. */
export interface GateResult extends EvidenceResult {
  command: 'gate'
  checks: GateCheckEntry[]
}

function count(text: string, word: RegExp): number {
  const m = text.match(word)
  return m ? Number(m[1]) : 0
}

/** Counts from a telling line (see tellingLine). Display only, like the line itself. */
export function parseSummary(name: CheckName, text: string): Omit<GateSummary, 'text'> {
  switch (name) {
    case 'test': {
      if (!/^Tests\s/.test(text)) return {}
      // Only the `Tests` part: the `; Errors N errors` suffix is vitest's other summary.
      const tests = text.split(';')[0]
      const total = tests.match(/\((\d+)\)/)
      return {
        tests: {
          passed: count(tests, /(\d+) passed/),
          failed: count(tests, /(\d+) failed/),
          skipped: count(tests, /(\d+) skipped/),
          todo: count(tests, /(\d+) todo/),
          total: total ? Number(total[1]) : null,
        },
      }
    }
    case 'tsc': {
      if (text === 'no errors') return { errors: 0 }
      const m = text.match(/^(\d+) errors?$/)
      return m ? { errors: Number(m[1]) } : {}
    }
    case 'lint': {
      if (text === 'no problems') return { lint: { problems: 0, errors: 0, warnings: 0 } }
      const m = text.match(/^✖ (\d+) problems? \((\d+) errors?, (\d+) warnings?\)/)
      return m ? { lint: { problems: Number(m[1]), errors: Number(m[2]), warnings: Number(m[3]) } } : {}
    }
    case 'build': {
      const m = text.match(/^(\d+) errors?; first: /)
      return m ? { errors: Number(m[1]) } : {}
    }
  }
}

/** The result-object entry for one check run. */
export function checkEntry(result: CheckResult): GateCheckEntry {
  // A check that did not finish fails whatever its exit status, as its block line says.
  const finished = !result.timedOut && !result.error && !result.signal
  const base = {
    name: result.name, cmd: result.display,
    verdict: (finished && result.exitCode === 0 ? 'pass' : 'fail') as Verdict, exitCode: result.exitCode,
  }
  // Same precedence as before the result object: a timeout also sets error and signal.
  if (result.timedOut) {
    return { ...base, outcome: 'timed-out', summary: { text: `timed out after ${CHECK_TIMEOUT_MS / 60_000} min` } }
  }
  if (result.error) {
    return { ...base, outcome: 'could-not-run', summary: { text: flattenLine(`could not run: ${result.error}`) } }
  }
  if (result.signal) return { ...base, outcome: 'killed', summary: { text: `killed by ${result.signal}` } }
  const text = tellingLine(result.name, result.output, result.exitCode)
  return {
    ...base,
    outcome: 'exited',
    summary: { text, ...parseSummary(result.name, text) },
    ...(result.note ? { note: flattenLine(result.note) } : {}),
  }
}

/** An entry's line in the block, e.g. ``- lint (`npm run lint`): FAIL (exit 1) — ✖ 1 problem``. */
export function renderCheckLine(entry: GateCheckEntry): string {
  const label = `- ${entry.name} (\`${entry.cmd}\`)`
  if (entry.outcome !== 'exited') return `${label}: FAIL — ${entry.summary.text}`
  const status = entry.exitCode === 0
    ? 'pass'
    : entry.exitCode === null ? 'FAIL' : `FAIL (exit ${entry.exitCode})`
  return `${label}: ${status} — ${entry.note ? `${entry.summary.text} (${entry.note})` : entry.summary.text}`
}

/** The check's line in the block, e.g. ``- lint (`npm run lint`): FAIL (exit 1) — ✖ 1 problem``. */
export function checkLine(result: CheckResult): string {
  return renderCheckLine(checkEntry(result))
}

/** Pass only when there were checks and every one exited 0. */
export function gateVerdict(results: CheckResult[]): Verdict {
  return results.length > 0 && results.every((r) => r.exitCode === 0) ? 'pass' : 'fail'
}

/** The gate's result object from a PR body (see findEvidenceJson), or null. */
export function readGateResult(text: string): GateResult | null {
  const found = findEvidenceJson(text, 'gate')
  return found && Array.isArray((found as Partial<GateResult>).checks) ? (found as GateResult) : null
}

/** The gate's result object, from which every output form is rendered. */
export function gateResult(results: CheckResult[], tree: { commit: string; dirty: boolean }): GateResult {
  return {
    schemaVersion: EVIDENCE_SCHEMA_VERSION,
    command: 'gate',
    verdict: gateVerdict(results),
    commit: tree.commit,
    dirty: tree.dirty,
    checks: results.map(checkEntry),
  }
}

/** The Markdown block, rendered from the result object only. */
export function renderGateBlock(result: GateResult): string {
  return formatEvidenceBlock({
    command: 'gate',
    verdict: result.verdict,
    commit: result.commit,
    dirty: result.dirty,
    lines: result.checks.map(renderCheckLine),
  })
}

export function buildGateBlock(results: CheckResult[], tree: { commit: string; dirty: boolean }): string {
  return renderGateBlock(gateResult(results, tree))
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

/** The output mode from the arguments; throws on anything else or on two modes. */
export function parseGateArgs(argv: readonly string[]): OutputMode {
  let mode: OutputMode = 'markdown'
  for (const arg of argv) {
    const flag = outputModeFlag(arg)
    if (!flag) throw new Error(`unknown argument: ${arg}`)
    if (mode !== 'markdown') throw new Error('give at most one of --json and --pr-body')
    mode = flag
  }
  return mode
}

export function main(deps: GateDeps = defaultDeps, argv: readonly string[] = []): number {
  const { run, tree, readTsconfig, stderr, stdout } = deps
  let mode: OutputMode
  try {
    mode = parseGateArgs(argv)
  } catch (err) {
    stderr(`error: ${(err as Error).message}`)
    stderr('usage: npm run -s loop:gate [-- --json | --pr-body]')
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

  const result = gateResult(results, state)
  stdout(`${renderEvidence(mode, renderGateBlock(result), result)}\n`)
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
