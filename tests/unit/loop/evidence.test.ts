import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  changedPaths, evidenceMarker, findEvidenceBlock, findEvidenceResult, formatEvidenceBlock, formatOutput,
  formatPrEvidence, resolveBase, SCHEMA_VERSION, treeState, type EvidenceHeader,
} from '../../../scripts/loop/evidence'

describe('formatEvidenceBlock', () => {
  it('starts with the marker, then the verdict, the commit and the lines', () => {
    const text = formatEvidenceBlock({ command: 'gate', verdict: 'pass', commit: 'abc1234', dirty: false }, ['- test: pass'])
    expect(text.split('\n')).toEqual([
      '<!-- loop:gate -->',
      '**loop:gate: PASS**',
      '- commit: `abc1234`',
      '- test: pass',
    ])
  })

  it('says when the tree had uncommitted changes', () => {
    const text = formatEvidenceBlock({ command: 'proof', verdict: 'fail', commit: 'abc1234', dirty: true }, [])
    expect(text).toContain('**loop:proof: FAIL**')
    expect(text).toContain('`abc1234` (uncommitted changes present)')
  })
})

describe('findEvidenceBlock', () => {
  const block = formatEvidenceBlock({ command: 'guard', verdict: 'pass', commit: 'abc1234', dirty: false }, ['- ok'])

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
    expect(evidenceMarker('proof')).toBe('<!-- loop:proof -->')
  })
})

describe('formatOutput', () => {
  const result = { schemaVersion: SCHEMA_VERSION, command: 'gate', verdict: 'pass', commit: 'abc1234', dirty: false } as const

  it('prints the Markdown block by default', () => {
    expect(formatOutput(result, (r) => `<!-- loop:${r.command} -->`, false)).toBe('<!-- loop:gate -->\n')
  })

  it('prints only the result as one JSON document with --json', () => {
    const out = formatOutput(result, () => '<!-- loop:gate -->', true)
    expect(out).not.toContain('<!--')
    expect(JSON.parse(out)).toEqual(result)
  })
})

describe('formatPrEvidence and findEvidenceResult', () => {
  const result: EvidenceHeader<'guard'> & { packagesAdded: string[] } = {
    schemaVersion: SCHEMA_VERSION, command: 'guard', verdict: 'fail', commit: 'abc1234', dirty: true,
    // a value holding a fence and a blank line must not end the block or the fence early
    packagesAdded: ['`a.ts` → ```b.ts```', 'line\n\nbreak', '</details>'],
  }
  const render = (r: EvidenceHeader) => formatEvidenceBlock(r, ['- one finding'])
  const markdown = render(result)
  const pr = formatPrEvidence(result, render)

  it('writes the Markdown block, then the JSON in a collapsed details section with a json fence', () => {
    expect(pr.startsWith(`${markdown}\n\n<details><summary>loop:guard as JSON</summary>\n\n\`\`\`json\n`)).toBe(true)
    expect(pr.endsWith('\n```\n\n</details>')).toBe(true)
  })

  it('leaves the Markdown block findable on its own', () => {
    expect(findEvidenceBlock(`## Summary\n\n${pr}\n\n## Next`, 'guard')).toBe(markdown)
  })

  it('round-trips the result through a PR body', () => {
    expect(findEvidenceResult(`## Summary\n\n${pr}\n\n## Next`, 'guard')).toEqual(result)
  })

  it('round-trips a CRLF body too', () => {
    const crlf = `## Summary\r\n\r\n${pr}\r\n\r\n## Next`.replace(/\r?\n/g, '\r\n')
    expect(findEvidenceResult(crlf, 'guard')).toEqual(result)
  })

  it('picks the block of the command asked for when a body holds several', () => {
    const gate = { schemaVersion: SCHEMA_VERSION, command: 'gate' as const, verdict: 'pass' as const, commit: 'a', dirty: false, checks: [] }
    const body = `${formatPrEvidence(gate, () => 'g')}\n\n${pr}`
    expect(findEvidenceResult(body, 'guard')).toEqual(result)
    expect(findEvidenceResult(body, 'gate')).toEqual(gate)
    expect(findEvidenceResult(body, 'proof')).toBeNull()
  })

  it('returns null for another schema version, a broken fence or a missing header field', () => {
    const fence = (o: unknown) => `\`\`\`json\n${JSON.stringify(o)}\n\`\`\``
    expect(findEvidenceResult(fence({ ...result, schemaVersion: 2 }), 'guard')).toBeNull()
    expect(findEvidenceResult('```json\n{ not json\n```', 'guard')).toBeNull()
    expect(findEvidenceResult(fence({ ...result, verdict: 'maybe' }), 'guard')).toBeNull()
    expect(findEvidenceResult(fence({ ...result, dirty: 'no' }), 'guard')).toBeNull()
    expect(findEvidenceResult(fence([result]), 'guard')).toBeNull()
    expect(findEvidenceResult('no evidence here', 'guard')).toBeNull()
  })

  it('returns null for a result without the command\'s main list', () => {
    const fence = (o: unknown) => `\`\`\`json\n${JSON.stringify(o)}\n\`\`\``
    const { packagesAdded: _dropped, ...header } = result
    expect(findEvidenceResult(fence(header), 'guard')).toBeNull()
    expect(findEvidenceResult(fence({ ...header, command: 'gate' }), 'gate')).toBeNull()
    expect(findEvidenceResult(fence({ ...header, command: 'gate', checks: [] }), 'gate')).not.toBeNull()
  })

  it('is not thrown off by an earlier empty or unclosed json fence', () => {
    expect(findEvidenceResult(`Example:\n\`\`\`json\n\`\`\`\n\n${pr}`, 'guard')).toEqual(result)
    expect(findEvidenceResult(`Example:\n\`\`\`json\n{ "half":\n\n${pr}`, 'guard')).toEqual(result)
    expect(findEvidenceResult(`Example:\r\n\`\`\`json\r\n\r\n${pr.replace(/\n/g, '\r\n')}`, 'guard')).toEqual(result)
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
