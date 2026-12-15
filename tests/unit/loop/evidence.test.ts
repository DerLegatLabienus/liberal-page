import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  EVIDENCE_SCHEMA_VERSION, changedPaths, evidenceMarker, findEvidenceBlock, findEvidenceJson, formatEvidenceBlock,
  formatEvidenceForPr, formatEvidenceJson, outputModeFlag, renderEvidence, resolveBase, treeState,
  type EvidenceResult,
} from '../../../scripts/loop/evidence'

describe('formatEvidenceBlock', () => {
  it('starts with the marker, then the verdict, the commit and the lines', () => {
    const text = formatEvidenceBlock({
      command: 'gate', verdict: 'pass', commit: 'abc1234', dirty: false, lines: ['- test: pass'],
    })
    expect(text.split('\n')).toEqual([
      '<!-- loop:gate -->',
      '**loop:gate: PASS**',
      '- commit: `abc1234`',
      '- test: pass',
    ])
  })

  it('says when the tree had uncommitted changes', () => {
    const text = formatEvidenceBlock({ command: 'guard', verdict: 'fail', commit: 'abc1234', dirty: true, lines: [] })
    expect(text).toContain('**loop:guard: FAIL**')
    expect(text).toContain('`abc1234` (uncommitted changes present)')
  })
})

describe('findEvidenceBlock', () => {
  const block = formatEvidenceBlock({ command: 'guard', verdict: 'pass', commit: 'abc1234', dirty: false, lines: ['- ok'] })

  it('finds a block inside a PR body and stops at the blank line after it', () => {
    expect(findEvidenceBlock(`## Summary\nstuff\n\n${block}\n\nmore text`, 'guard')).toBe(block)
  })

  it('stops at a blank line in a CRLF body too', () => {
    const crlf = block.replace(/\n/g, '\r\n')
    expect(findEvidenceBlock(`## Summary\r\nstuff\r\n\r\n${crlf}\r\n\r\nmore text`, 'guard')).toBe(crlf)
  })

  it('returns null when the marker is absent', () => {
    expect(findEvidenceBlock(block, 'gate')).toBeNull()
  })

  it('uses one marker per command', () => {
    expect(evidenceMarker('gate')).toBe('<!-- loop:gate -->')
  })
})

describe('result object: JSON and the PR-body form', () => {
  const result: EvidenceResult & { checks: unknown[] } = {
    schemaVersion: EVIDENCE_SCHEMA_VERSION, command: 'gate', verdict: 'fail', commit: 'abc1234', dirty: false,
    // A string with backticks, a fence and a newline must not break the fence around the JSON.
    checks: [{ name: 'test', summary: { text: 'see ```json\n``` and `x`' } }],
  }
  const markdown = formatEvidenceBlock({ command: 'gate', verdict: 'fail', commit: 'abc1234', dirty: false, lines: ['- test: FAIL'] })

  it('starts the schema at version 1', () => {
    expect(EVIDENCE_SCHEMA_VERSION).toBe(1)
  })

  it('prints one JSON document that parses back to the object', () => {
    expect(JSON.parse(formatEvidenceJson(result))).toEqual(result)
  })

  it('puts the Markdown block first, then the JSON in a collapsed section', () => {
    const pr = formatEvidenceForPr(markdown, result)
    expect(pr.startsWith(`${markdown}\n\n<details>\n<summary>loop:gate JSON</summary>\n\n\`\`\`json\n`)).toBe(true)
    expect(pr.endsWith('\n```\n\n</details>')).toBe(true)
    // The blank line after the block keeps the details out of the block.
    expect(findEvidenceBlock(pr, 'gate')).toBe(markdown)
  })

  it('reads the object back out of a PR body, LF or CRLF', () => {
    const body = `## Summary\nstuff\n\n${formatEvidenceForPr(markdown, result)}\n\n## Next\n`
    expect(findEvidenceJson(body, 'gate')).toEqual(result)
    expect(findEvidenceJson(body.replace(/\n/g, '\r\n'), 'gate')).toEqual(result)
  })

  it('finds each command\'s JSON when a body carries two', () => {
    const guard: EvidenceResult = { schemaVersion: 1, command: 'guard', verdict: 'pass', commit: 'abc1234', dirty: true, base: 'f'.repeat(40) }
    const guardBlock = formatEvidenceBlock({ command: 'guard', verdict: 'pass', commit: 'abc1234', dirty: true, lines: [] })
    const body = `${formatEvidenceForPr(markdown, result)}\n\n${formatEvidenceForPr(guardBlock, guard)}`
    expect(findEvidenceJson(body, 'gate')).toEqual(result)
    expect(findEvidenceJson(body, 'guard')).toEqual(guard)
  })

  it('returns null when there is no JSON, it does not parse, or it is for another command or version', () => {
    expect(findEvidenceJson(markdown, 'gate')).toBeNull()
    expect(findEvidenceJson('<summary>loop:gate JSON</summary>\n\n```json\n{ nope\n```', 'gate')).toBeNull()
    expect(findEvidenceJson('<summary>loop:gate JSON</summary>\n\n```json\n{"command":"guard","schemaVersion":1}\n```', 'gate')).toBeNull()
    expect(findEvidenceJson('<summary>loop:gate JSON</summary>\n\n```json\n{"command":"gate","schemaVersion":2}\n```', 'gate')).toBeNull()
    expect(findEvidenceJson('<summary>loop:gate JSON</summary>\n\n```json\n{"command":"gate"', 'gate')).toBeNull()
  })

  it('takes the last copy that parses when the summary line occurs more than once', () => {
    const quoted = 'The JSON sits under <summary>loop:gate JSON</summary>, see below.\n\n'
    const older = { ...result, commit: 'old0000' }
    const body = `${quoted}${formatEvidenceForPr(markdown, older)}\n\n${formatEvidenceForPr(markdown, result)}`
    expect(findEvidenceJson(body, 'gate')).toEqual(result)
    expect(findEvidenceJson(`${quoted}${formatEvidenceForPr(markdown, result)}`, 'gate')).toEqual(result)
  })

  it('renders each output mode from the same object', () => {
    expect(renderEvidence('markdown', markdown, result)).toBe(markdown)
    expect(JSON.parse(renderEvidence('json', markdown, result))).toEqual(result)
    expect(findEvidenceJson(renderEvidence('pr-body', markdown, result), 'gate')).toEqual(result)
  })

  it('knows the two output flags and nothing else', () => {
    expect(outputModeFlag('--json')).toBe('json')
    expect(outputModeFlag('--pr-body')).toBe('pr-body')
    expect(outputModeFlag('--base')).toBeNull()
  })
})

describe('git facts (against a temporary repo)', () => {
  let dir: string
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], {
      cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
    }).trim()
  const commitFile = (name: string) => {
    fs.writeFileSync(path.join(dir, name), name)
    git('add', name)
    git('commit', '-q', '-m', name)
    return git('rev-parse', 'HEAD')
  }

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'loop-evidence-'))
    git('init', '-q')
    git('symbolic-ref', 'HEAD', 'refs/heads/master')
  })
  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true })
  })

  it('treeState gives the short SHA and counts untracked files as dirty', () => {
    const sha = commitFile('a.txt')
    expect(treeState(dir)).toEqual({ commit: sha.slice(0, treeState(dir).commit.length), dirty: false })
    expect(sha.startsWith(treeState(dir).commit)).toBe(true)
    fs.writeFileSync(path.join(dir, 'new.txt'), 'x')
    expect(treeState(dir).dirty).toBe(true)
  })

  it('resolveBase uses master when there is no origin/master, and prefers origin/master when there is', () => {
    const first = commitFile('a.txt')
    const second = commitFile('b.txt')
    git('checkout', '-q', '-b', 'feature')
    commitFile('c.txt')
    expect(resolveBase(undefined, dir)).toBe(second)
    git('update-ref', 'refs/remotes/origin/master', first)
    expect(resolveBase(undefined, dir)).toBe(first)
  })

  it('resolveBase takes an explicit base that is an ancestor and resolves it to its full SHA', () => {
    const first = commitFile('a.txt')
    commitFile('b.txt')
    expect(resolveBase('HEAD~1', dir)).toBe(first)
  })

  it('resolveBase uses the branch point when an explicit base ref has moved ahead of it', () => {
    commitFile('a.txt')
    const branchPoint = commitFile('b.txt')
    git('checkout', '-q', '-b', 'feature')
    commitFile('c.txt')
    git('checkout', '-q', 'master')
    commitFile('d.txt')
    git('checkout', '-q', 'feature')
    expect(resolveBase('master', dir)).toBe(branchPoint)
    // and the diff from it holds only the branch's own change
    expect(changedPaths(resolveBase('master', dir), dir)).toEqual(['c.txt'])
  })

  it('resolveBase throws when neither origin/master nor master exists', () => {
    git('symbolic-ref', 'HEAD', 'refs/heads/main')
    commitFile('a.txt')
    expect(() => resolveBase(undefined, dir)).toThrow(/no base/)
  })

  it('changedPaths lists what the branch committed since the base, not uncommitted edits', () => {
    commitFile('a.txt')
    const base = git('rev-parse', 'HEAD')
    expect(changedPaths(base, dir)).toEqual([])
    git('checkout', '-q', '-b', 'feature')
    commitFile('b.txt')
    commitFile('c.txt')
    fs.writeFileSync(path.join(dir, 'uncommitted.txt'), 'x')
    expect(changedPaths(base, dir).sort()).toEqual(['b.txt', 'c.txt'])
  })

  it('changedPaths prints non-ASCII file names as they are, not quoted', () => {
    const base = commitFile('a.txt')
    commitFile('מכתב.md')
    expect(changedPaths(base, dir)).toEqual(['מכתב.md'])
  })
})
