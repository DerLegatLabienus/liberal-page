// JSON output end to end for loop:proof and loop:guard: each CLI runs in a temporary git repo
// and by default must print one JSON document on stdout, nothing else, with the exit code its
// verdict gives; `--markdown` prints the block. (loop:gate's main takes its I/O as arguments;
// its output is tested in gate.test.ts.)
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const ROOT = path.resolve(__dirname, '../../..')
const TSX = path.join(ROOT, 'node_modules', '.bin', 'tsx')

let dir: string
const git = (...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], {
    cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
  }).trim()

function run(script: string, args: string[]) {
  const res = spawnSync(TSX, [path.join(ROOT, 'scripts', 'loop', script), ...args], { cwd: dir, encoding: 'utf8' })
  return { code: res.status, stdout: res.stdout, stderr: res.stderr }
}

beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'loop-json-cli-'))
  git('init', '-q')
  git('symbolic-ref', 'HEAD', 'refs/heads/master')
  fs.writeFileSync(path.join(dir, 'package.json'), '{ "name": "x" }\n')
  git('add', 'package.json')
  git('commit', '-q', '-m', 'init')
})
afterAll(() => {
  fs.rmSync(dir, { recursive: true, force: true })
})

describe('output from the command line', () => {
  it('loop:proof prints only its result as JSON by default, exit 1 for an empty branch', () => {
    const { code, stdout } = run('proof.ts', ['--base', 'HEAD'])
    const r = JSON.parse(stdout)
    expect(r).toMatchObject({ schemaVersion: 1, command: 'proof', verdict: 'fail', kind: 'empty', dirty: false, files: [] })
    expect(r.commit).toBe(git('rev-parse', '--short', 'HEAD'))
    expect(code).toBe(1)
  }, 60_000)

  it('loop:guard prints only its result as JSON by default, with the exit code its verdict gives', () => {
    const { code, stdout } = run('guard.ts', ['--base', 'HEAD'])
    expect(run('guard.ts', ['--base', 'HEAD', '--json']).stdout).toBe(stdout)
    const r = JSON.parse(stdout)
    expect(r).toMatchObject({ schemaVersion: 1, command: 'guard', plan: null, packagesAdded: [], guardrailPaths: [] })
    expect(r.base).toBe(git('rev-parse', 'HEAD').slice(0, 7))
    expect(code).toBe(r.verdict === 'pass' ? 0 : 1)
  }, 60_000)

  it('the same commands with --markdown print the Markdown block', () => {
    expect(run('proof.ts', ['--base', 'HEAD', '--markdown']).stdout.startsWith('<!-- loop:proof -->\n**loop:proof: FAIL**')).toBe(true)
    expect(run('guard.ts', ['--base', 'HEAD', '--markdown']).stdout.startsWith('<!-- loop:guard -->\n**loop:guard: ')).toBe(true)
  }, 60_000)
})
