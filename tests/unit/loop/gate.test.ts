import { describe, it, expect } from 'vitest'
import {
  GATE_CHECKS,
  TSC_NO_FILES_NOTE,
  buildGateResult,
  checkLine,
  gateCheck,
  gateMarkdown,
  failureTail,
  flattenLine,
  gateVerdict,
  main,
  parseGateArgs,
  tellingLine,
  summarizeCheck,
  tscNote,
  type CheckResult,
  type GateResult,
} from '../../../scripts/loop/gate'
import { findEvidenceBlock } from '../../../scripts/loop/evidence'

const NPM_TRAILER = [
  'npm error Lifecycle script `lint` failed with error:',
  'npm error code 1',
  'npm ERR! A complete log of this run can be found in: /tmp/x.log',
].join('\n')

describe('GATE_CHECKS', () => {
  it('is the four gate commands, in order', () => {
    expect(GATE_CHECKS.map((c) => c.display)).toEqual([
      'npm test', 'npx tsc --noEmit', 'npm run lint', 'npm run build',
    ])
    expect(GATE_CHECKS.map((c) => c.name)).toEqual(['test', 'tsc', 'lint', 'build'])
  })
})

describe('flattenLine', () => {
  it('strips ANSI codes, carriage returns and extra whitespace', () => {
    expect(flattenLine('\u001b[32m  Tests \u001b[39m  12 passed\r (12)  ')).toBe('Tests 12 passed (12)')
  })

  it('caps the length', () => {
    const out = flattenLine('x'.repeat(500))
    expect(out.length).toBeLessThanOrEqual(200)
    expect(out.endsWith('…')).toBe(true)
  })
})

describe('tellingLine: test (vitest)', () => {
  it('picks the Tests summary when all pass', () => {
    const out = [
      '> liberal-page@0.0.0 test', '> vitest run', '',
      ' Test Files  120 passed (120)',
      '      Tests  1200 passed (1200)',
      '   Start at  10:00:00',
      '   Duration  30.1s',
    ].join('\n')
    expect(tellingLine('test', out, 0)).toBe('Tests 1200 passed (1200)')
  })

  it('picks the Tests summary when some fail, not Test Files or Failed Tests', () => {
    const out = [
      '⎯⎯⎯⎯ Failed Tests 3 ⎯⎯⎯⎯',
      ' FAIL tests/unit/x.test.ts > does a thing',
      ' Test Files  2 failed | 118 passed (120)',
      '      \u001b[1mTests\u001b[22m  \u001b[31m3 failed\u001b[39m | 1200 passed (1203)',
      '   Duration  30.1s',
      NPM_TRAILER,
    ].join('\n')
    expect(tellingLine('test', out, 1)).toBe('Tests 3 failed | 1200 passed (1203)')
  })

  it('adds the Errors summary when vitest failed on unhandled errors with all tests passed', () => {
    const out = [
      ' Test Files  120 passed (120)',
      '      Tests  1200 passed (1200)',
      '     Errors  1 error',
      '   Duration  30.1s',
      NPM_TRAILER,
    ].join('\n')
    expect(tellingLine('test', out, 1)).toBe('Tests 1200 passed (1200); Errors 1 error')
  })

  it('falls back to the last non-npm line when there is no summary', () => {
    const out = ['Error: Cannot find module vitest', NPM_TRAILER].join('\n')
    expect(tellingLine('test', out, 1)).toBe('Error: Cannot find module vitest')
  })
})

describe('tellingLine: tsc', () => {
  it('says no errors on a clean run with no output', () => {
    expect(tellingLine('tsc', '', 0)).toBe('no errors')
  })

  it('counts error TS lines', () => {
    const out = [
      "src/a.ts(3,5): error TS2322: Type 'string' is not assignable to type 'number'.",
      "src/b.ts(9,1): error TS2304: Cannot find name 'x'.",
    ].join('\n')
    expect(tellingLine('tsc', out, 2)).toBe('2 errors')
  })

  it('uses the singular for one error', () => {
    expect(tellingLine('tsc', "src/a.ts(3,5): error TS2322: nope", 2)).toBe('1 error')
  })

  it('falls back to the last line when it failed with no error TS lines', () => {
    expect(tellingLine('tsc', 'error: tsconfig.json not found\n', 1)).toBe('error: tsconfig.json not found')
  })
})

describe('tellingLine: lint (eslint)', () => {
  it('says no problems on a clean run', () => {
    expect(tellingLine('lint', '> liberal-page@0.0.0 lint\n> eslint .\n\n', 0)).toBe('no problems')
  })

  it('shows the problem count line', () => {
    const out = [
      '/repo/src/a.ts', '  3:5  error  x is unused  no-unused-vars', '',
      '✖ 5 problems (3 errors, 2 warnings)', '', NPM_TRAILER,
    ].join('\n')
    expect(tellingLine('lint', out, 1)).toBe('✖ 5 problems (3 errors, 2 warnings)')
  })

  it('handles the singular "problem"', () => {
    expect(tellingLine('lint', '✖ 1 problem (1 error, 0 warnings)\n', 1)).toBe('✖ 1 problem (1 error, 0 warnings)')
  })

  it('shows warnings even when the run passed', () => {
    expect(tellingLine('lint', '✖ 2 problems (0 errors, 2 warnings)\n', 0)).toBe('✖ 2 problems (0 errors, 2 warnings)')
  })
})

describe('tellingLine: build', () => {
  it('prefers the "built in" line over a nearby warning', () => {
    const out = [
      '> tsc -b && vite build',
      'dist/assets/index.js  900.00 kB │ gzip: 250 kB',
      '✓ built in 5.21s',
      '(!) Some chunks are larger than 500 kB after minification.',
    ].join('\n')
    expect(tellingLine('build', out, 0)).toBe('✓ built in 5.21s')
  })

  it('falls back to the last non-npm line when it passed without "built in"', () => {
    expect(tellingLine('build', 'done\n> npm notice\n', 0)).toBe('done')
  })

  it('shows the first tsc error and the count when tsc -b fails', () => {
    const out = [
      "src/a.ts(3,5): error TS2322: Type 'string' is not assignable.",
      "src/b.ts(9,1): error TS2304: Cannot find name 'x'.",
      NPM_TRAILER,
    ].join('\n')
    expect(tellingLine('build', out, 2)).toBe("2 errors; first: src/a.ts(3,5): error TS2322: Type 'string' is not assignable.")
  })

  it('shows the cause after vite\'s "error during build:", not the stack or the npm trailer', () => {
    const out = [
      'vite v5.4.0 building for production...',
      'src/x.tsx (1:0): Module level directives cause errors when bundled, "use client" was ignored.',
      'error during build:',
      '[vite]: Rollup failed to resolve import "x" from "src/a.ts".',
      '    at viteWarn (file:///repo/node_modules/vite/dist/node/chunks/dep.js:1:1)',
      NPM_TRAILER,
    ].join('\n')
    expect(tellingLine('build', out, 1)).toBe('[vite]: Rollup failed to resolve import "x" from "src/a.ts".')
  })

  it('otherwise shows a line that starts with error/Error/[vite], not one that merely contains "error"', () => {
    const out = [
      'dist/assets/ErrorBoundary-abc.js  1.2 kB',
      'src/x.tsx (1:0): Module level directives cause errors when bundled',
      'Error: ENOSPC: no space left on device',
      'later line',
      NPM_TRAILER,
    ].join('\n')
    expect(tellingLine('build', out, 1)).toBe('Error: ENOSPC: no space left on device')
  })

  it('falls back to the last non-npm line when no line starts with an error', () => {
    const out = ['dist/assets/ErrorBoundary-abc.js  1.2 kB', 'Killed', NPM_TRAILER].join('\n')
    expect(tellingLine('build', out, 1)).toBe('Killed')
  })
})

describe('checkLine and gateVerdict', () => {
  const pass: CheckResult = { name: 'test', display: 'npm test', exitCode: 0, output: '      Tests  4 passed (4)' }
  const fail: CheckResult = { name: 'lint', display: 'npm run lint', exitCode: 1, output: '✖ 1 problem (1 error, 0 warnings)' }

  it('formats a passing check', () => {
    expect(checkLine(gateCheck(pass))).toBe('- test (`npm test`): pass — Tests 4 passed (4)')
  })

  it('formats a failing check with its exit code', () => {
    expect(checkLine(gateCheck(fail))).toBe('- lint (`npm run lint`): FAIL (exit 1) — ✖ 1 problem (1 error, 0 warnings)')
  })

  it('says a check timed out rather than "could not run"', () => {
    expect(checkLine(gateCheck({
      name: 'test', display: 'npm test', exitCode: null, output: '', error: 'spawnSync /bin/sh ETIMEDOUT',
      signal: 'SIGTERM', timedOut: true,
    }))).toBe('- test (`npm test`): FAIL — timed out after 20 min')
  })

  it('appends a check\'s note to its telling line', () => {
    expect(checkLine(gateCheck({ name: 'tsc', display: 'npx tsc --noEmit', exitCode: 0, output: '', note: TSC_NO_FILES_NOTE })))
      .toBe('- tsc (`npx tsc --noEmit`): pass — no errors (root tsconfig checks no files — #20)')
  })

  it('reports a check that could not start or was killed', () => {
    expect(checkLine(gateCheck({ name: 'build', display: 'npm run build', exitCode: null, output: '', error: 'spawnSync npm ENOENT' })))
      .toBe('- build (`npm run build`): FAIL — could not run: spawnSync npm ENOENT')
    expect(checkLine(gateCheck({ name: 'build', display: 'npm run build', exitCode: null, output: 'x', signal: 'SIGTERM' })))
      .toBe('- build (`npm run build`): FAIL — killed by SIGTERM')
  })

  it('passes only when every check exited 0', () => {
    expect(gateVerdict([pass, pass])).toBe('pass')
    expect(gateVerdict([pass, fail])).toBe('fail')
    expect(gateVerdict([{ ...pass, exitCode: null }])).toBe('fail')
    expect(gateVerdict([])).toBe('fail')
  })
})

describe('summarizeCheck', () => {
  it('reads vitest\'s Tests and Errors summaries into counts', () => {
    const out = [
      ' Test Files  2 failed | 118 passed (120)',
      '      Tests  3 failed | 1200 passed | 5 skipped (1208)',
      '     Errors  2 errors',
    ].join('\n')
    expect(summarizeCheck('test', out, 1)).toEqual({
      text: 'Tests 3 failed | 1200 passed | 5 skipped (1208); Errors 2 errors',
      tests: { passed: 1200, failed: 3, skipped: 5, total: 1208 },
      unhandledErrors: 2,
    })
  })

  it('leaves the counts out when the output has no summary', () => {
    expect(summarizeCheck('test', 'Error: Cannot find module vitest', 1)).toEqual({ text: 'Error: Cannot find module vitest' })
  })

  it('counts tsc errors, and says 0 on a clean run', () => {
    expect(summarizeCheck('tsc', 'src/a.ts(1,1): error TS2322: x\nsrc/b.ts(1,1): error TS2304: y', 2).typeErrors).toBe(2)
    expect(summarizeCheck('tsc', '', 0).typeErrors).toBe(0)
    expect(summarizeCheck('tsc', 'error: tsconfig.json not found', 1).typeErrors).toBeUndefined()
  })

  it('reads eslint\'s errors and warnings, and says 0 on a clean run', () => {
    expect(summarizeCheck('lint', '✖ 5 problems (3 errors, 2 warnings)', 1).lint).toEqual({ errors: 3, warnings: 2 })
    expect(summarizeCheck('lint', '✖ 1 problem (1 error, 0 warnings)', 1).lint).toEqual({ errors: 1, warnings: 0 })
    expect(summarizeCheck('lint', '', 0).lint).toEqual({ errors: 0, warnings: 0 })
    expect(summarizeCheck('lint', 'Oops', 2).lint).toBeUndefined()
  })

  it('counts the build\'s tsc errors', () => {
    expect(summarizeCheck('build', 'src/a.ts(1,1): error TS2322: x', 2).typeErrors).toBe(1)
    expect(summarizeCheck('build', '✓ built in 1s', 0).typeErrors).toBeUndefined()
  })
})

describe('buildGateResult and gateMarkdown', () => {
  const results: CheckResult[] = [
    { name: 'test', display: 'npm test', exitCode: 0, output: '      Tests  4 passed (4)\n' },
    { name: 'tsc', display: 'npx tsc --noEmit', exitCode: 0, output: '' },
    { name: 'lint', display: 'npm run lint', exitCode: 1, output: '\n\n✖ 1 problem (1 error, 0 warnings)\n\n' },
    { name: 'build', display: 'npm run build', exitCode: 0, output: '✓ built in 1s\n' },
  ]
  const allPass = results.map((r) => ({ ...r, exitCode: 0, output: r.name === 'lint' ? '' : r.output }))

  it('is a gate evidence block with one line per check and no blank line', () => {
    const text = gateMarkdown(buildGateResult(results, { commit: 'abc1234', dirty: true }))
    expect(text.split('\n')).toEqual([
      '<!-- loop:gate -->',
      '**loop:gate: FAIL**',
      '- commit: `abc1234` (uncommitted changes present)',
      '- test (`npm test`): pass — Tests 4 passed (4)',
      '- tsc (`npx tsc --noEmit`): pass — no errors',
      '- lint (`npm run lint`): FAIL (exit 1) — ✖ 1 problem (1 error, 0 warnings)',
      '- build (`npm run build`): pass — ✓ built in 1s',
    ])
  })

  it('holds the header, and per check its name, command, verdict and parsed summary', () => {
    const r = buildGateResult(results, { commit: 'abc1234', dirty: false })
    expect(r).toMatchObject({ schemaVersion: 1, command: 'gate', verdict: 'fail', commit: 'abc1234', dirty: false })
    expect('base' in r).toBe(false)
    expect(r.checks.map((c) => [c.name, c.cmd, c.verdict])).toEqual([
      ['test', 'npm test', 'pass'], ['tsc', 'npx tsc --noEmit', 'pass'], ['lint', 'npm run lint', 'fail'], ['build', 'npm run build', 'pass'],
    ])
    expect(r.checks[0].summary.tests).toEqual({ passed: 4, failed: 0, skipped: 0, total: 4 })
    expect(r.checks[2]).toMatchObject({ exitCode: 1, stopped: null, note: null, summary: { lint: { errors: 1, warnings: 0 } } })
  })

  it.each([
    ['a pass', allPass, 'PASS'],
    ['a fail', results, 'FAIL'],
  ])('renders the same Markdown from the JSON as from the object, for %s', (_label, input, verdict) => {
    const r = buildGateResult(input as CheckResult[], { commit: 'abc1234', dirty: false })
    const fromJson = JSON.parse(JSON.stringify(r)) as GateResult
    expect(fromJson).toEqual(r)
    expect(gateMarkdown(fromJson)).toBe(gateMarkdown(r))
    expect(gateMarkdown(r)).toContain(`**loop:gate: ${verdict}**`)
    expect(fromJson.verdict).toBe(verdict.toLowerCase())
    for (const c of fromJson.checks) {
      expect(gateMarkdown(r)).toContain(`- ${c.name} (\`${c.cmd}\`): ${c.verdict === 'pass' ? 'pass' : 'FAIL'}`)
    }
  })

  it('can be found whole inside a larger text', () => {
    const text = gateMarkdown(buildGateResult(results, { commit: 'abc1234', dirty: false }))
    expect(findEvidenceBlock(`## Gate\n\n${text}\n\n## Next`, 'gate')).toBe(text)
  })

  it('keeps a stopped check\'s reason in the result', () => {
    const r = buildGateResult([{ name: 'build', display: 'npm run build', exitCode: null, output: '', signal: 'SIGKILL' }], { commit: 'a', dirty: false })
    expect(r.checks[0]).toMatchObject({ verdict: 'fail', exitCode: null, stopped: { reason: 'signal', detail: 'SIGKILL' } })
  })
})

describe('failureTail', () => {
  it('is the last N lines, trailing blank lines dropped, ANSI stripped', () => {
    const out = Array.from({ length: 30 }, (_, i) => `\u001b[31mline ${i + 1}\u001b[39m`).join('\n') + '\n\n'
    const tail = failureTail(out, 20).split('\n')
    expect(tail).toHaveLength(20)
    expect(tail[0]).toBe('line 11')
    expect(tail[19]).toBe('line 30')
  })

  it('leaves out npm\'s own lines', () => {
    expect(failureTail(['> pkg@1 lint', '> eslint .', 'real problem', NPM_TRAILER].join('\n'), 20)).toBe('real problem')
  })

  it('returns everything when shorter than N', () => {
    expect(failureTail('a\nb', 20)).toBe('a\nb')
  })
})

describe('tscNote', () => {
  it('flags a root tsconfig with empty files and no include (today\'s state, #20)', () => {
    expect(tscNote(JSON.stringify({ files: [], references: [{ path: './tsconfig.app.json' }] }))).toBe(TSC_NO_FILES_NOTE)
    expect(TSC_NO_FILES_NOTE).toBe('root tsconfig checks no files — #20')
  })

  it('says nothing when the root tsconfig includes files, or cannot be read', () => {
    expect(tscNote(JSON.stringify({ files: [], include: ['src'] }))).toBeUndefined()
    expect(tscNote(JSON.stringify({ compilerOptions: {} }))).toBeUndefined()
    expect(tscNote(JSON.stringify({ files: ['a.ts'] }))).toBeUndefined()
    expect(tscNote('{ not json')).toBeUndefined()
    expect(tscNote(null)).toBeUndefined()
  })
})

describe('main', () => {
  it('with --markdown, runs all four checks when the second fails, prints the block, sends the tail to stderr, returns 1', () => {
    const called: string[] = []
    const run = (check: { name: CheckResult['name']; display: string }): CheckResult => {
      called.push(check.name)
      return check.name === 'tsc'
        ? { name: check.name, display: check.display, exitCode: 2, output: "src/a.ts(1,1): error TS2322: bad\n" }
        : { name: check.name, display: check.display, exitCode: 0, output: '' }
    }
    const err: string[] = []
    const out: string[] = []
    const code = main({
      run,
      tree: () => ({ commit: 'abc1234', dirty: false }),
      readTsconfig: () => null,
      stderr: (s) => err.push(s),
      stdout: (s) => out.push(s),
    }, ['--markdown'])
    expect(code).toBe(1)
    expect(called).toEqual(['test', 'tsc', 'lint', 'build'])
    expect(err.join('\n')).toContain('src/a.ts(1,1): error TS2322: bad')
    const block = out.join('')
    expect(block.startsWith('<!-- loop:gate -->\n**loop:gate: FAIL**')).toBe(true)
    expect(block).toContain('- tsc (`npx tsc --noEmit`): FAIL (exit 2) — 1 error')
  })

  it('with --markdown, returns 0 when all pass, and adds the tsconfig note to the tsc line', () => {
    const out: string[] = []
    const code = main({
      run: (check) => ({ name: check.name, display: check.display, exitCode: 0, output: '' }),
      tree: () => ({ commit: 'abc1234', dirty: false }),
      readTsconfig: () => JSON.stringify({ files: [] }),
      stderr: () => {},
      stdout: (s) => out.push(s),
    }, ['--markdown'])
    expect(code).toBe(0)
    expect(out.join('')).toContain('no errors (root tsconfig checks no files — #20)')
  })

  it('prints only the result as JSON by default, with the same exit code', () => {
    const out: string[] = []
    const err: string[] = []
    const code = main({
      run: (check) => check.name === 'lint'
        ? { name: check.name, display: check.display, exitCode: 1, output: '✖ 2 problems (2 errors, 0 warnings)' }
        : { name: check.name, display: check.display, exitCode: 0, output: '' },
      tree: () => ({ commit: 'abc1234', dirty: true }),
      readTsconfig: () => JSON.stringify({ files: [] }),
      stderr: (s) => err.push(s),
      stdout: (s) => out.push(s),
    })
    expect(code).toBe(1)
    expect(out).toHaveLength(1)
    const parsed = JSON.parse(out[0]) as GateResult
    expect(parsed).toMatchObject({ schemaVersion: 1, command: 'gate', verdict: 'fail', commit: 'abc1234', dirty: true })
    expect(parsed.checks.find((c) => c.name === 'lint')?.summary.lint).toEqual({ errors: 2, warnings: 0 })
    expect(parsed.checks.find((c) => c.name === 'tsc')?.note).toBe(TSC_NO_FILES_NOTE)
    expect(err.join('\n')).toContain('lint failed')
  })

  it('reads --json and --markdown, the last one winning', () => {
    expect(parseGateArgs([])).toEqual({ json: true })
    expect(parseGateArgs(['--json'])).toEqual({ json: true })
    expect(parseGateArgs(['--markdown'])).toEqual({ json: false })
    expect(parseGateArgs(['--markdown', '--json'])).toEqual({ json: true })
  })

  it('returns 2 on an unknown argument, before running anything', () => {
    const err: string[] = []
    const code = main({
      run: () => { throw new Error('should not run') },
      tree: () => ({ commit: 'abc1234', dirty: false }),
      readTsconfig: () => null,
      stderr: (s) => err.push(s),
      stdout: () => {},
    }, ['--jsno'])
    expect(code).toBe(2)
    expect(err.join('\n')).toContain('unknown argument: --jsno')
  })

  it('returns 2 when git cannot give the tree state', () => {
    const err: string[] = []
    const code = main({
      run: () => { throw new Error('should not run') },
      tree: () => { throw new Error('not a git repo') },
      readTsconfig: () => null,
      stderr: (s) => err.push(s),
      stdout: () => {},
    })
    expect(code).toBe(2)
    expect(err.join('\n')).toContain('could not read the commit')
  })
})
