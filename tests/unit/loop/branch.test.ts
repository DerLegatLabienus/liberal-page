import { describe, it, expect } from 'vitest'
import { freeName, loopBranchName, planRename, type RestPr } from '../../../scripts/loop/branch'
import { extractItemId, isLoopBranch } from '../../../scripts/loop/select-item'

describe('loopBranchName', () => {
  it('builds <type>/<issue>-slug from a conventional PR title', () => {
    expect(loopBranchName('fix(auth): use the primary token in AuthControl (#123)')).toBe('fix/123-use-primary-token-authcontrol')
  })

  it('keeps at most four words and drops filler words', () => {
    expect(loopBranchName('refactor(toast): move useToast and the toast context out of ToastContext.tsx (#18)')).toBe(
      'refactor/18-move-usetoast-toast-context',
    )
  })

  it('accepts a title without a scope, and a breaking-change mark', () => {
    expect(loopBranchName('docs: explain the loop (#7)')).toBe('docs/7-explain-loop')
    expect(loopBranchName('feat(api)!: drop old route (#9)')).toBe('feat/9-drop-old-route')
  })

  it('leaves out the old LibPage-NNN id and non-ASCII words', () => {
    expect(loopBranchName('style(gallery): LibPage-030 צבעים replace colours (#17)')).toBe('style/17-replace-colours')
  })

  it('falls back to <type>/<issue> when the subject has no usable words', () => {
    expect(loopBranchName('chore: עדכון (#5)')).toBe('chore/5')
  })

  it('keeps a -blocked suffix from the current branch', () => {
    expect(loopBranchName('fix: thing (#4)', 'claude/x-blocked')).toBe('fix/4-thing-blocked')
  })

  it('refuses a title without a trailing issue number or with an unknown type', () => {
    expect(loopBranchName('fix: no issue here')).toBeNull()
    expect(loopBranchName('fix: about (#3) and more')).toBeNull()
    expect(loopBranchName('build: bump deps (#3)')).toBeNull()
    expect(loopBranchName('Merge small test files (#58)')).toBeNull()
  })

  it('produces a name the picker recognises as a loop branch for the same issue', () => {
    const name = loopBranchName('fix(auth): use the primary token (#123)')!
    expect(isLoopBranch(name)).toBe(true)
    expect(extractItemId(name)).toBe('#123')
  })
})

describe('freeName', () => {
  it('returns the name when it is free', () => {
    expect(freeName('fix/1-a', () => false)).toBe('fix/1-a')
  })

  it('numbers the name when it is taken', () => {
    const taken = new Set(['fix/1-a', 'fix/1-a-2'])
    expect(freeName('fix/1-a', (n) => taken.has(n))).toBe('fix/1-a-3')
  })

  it('gives up when every variant is taken', () => {
    expect(freeName('fix/1-a', () => true)).toBeNull()
  })
})

describe('planRename', () => {
  const REPO = 'DerLegatLabienus/liberal-page'
  function pr(overrides: Partial<RestPr> = {}): RestPr {
    return {
      number: 60,
      state: 'open',
      title: 'fix(auth): use the primary token (#123)',
      user: { login: 'DerLegatLabienus' },
      head: { ref: 'claude/nifty-rubin-tuq1mu', repo: { full_name: REPO } },
      base: { repo: { default_branch: 'master' } },
      ...overrides,
    }
  }

  it('renames a harness-named branch of an open loop PR', () => {
    expect(planRename(pr(), REPO)).toEqual({ kind: 'rename', from: 'claude/nifty-rubin-tuq1mu', to: 'fix/123-use-primary-token' })
  })

  it('keeps a branch that already has the loop shape', () => {
    expect(planRename(pr({ head: { ref: 'fix/123-x', repo: { full_name: REPO } } }), REPO)).toEqual({ kind: 'keep', branch: 'fix/123-x' })
  })

  it.each([
    ['a closed PR', { state: 'closed' }],
    ['another author', { user: { login: 'someone-else' } }],
    ['a fork', { head: { ref: 'claude/x', repo: { full_name: 'someone-else/liberal-page' } } }],
    ['a deleted fork', { head: { ref: 'claude/x', repo: null } }],
    ['the default branch', { head: { ref: 'master', repo: { full_name: REPO } } }],
    ['a title without an issue number', { title: 'Merge small test files' }],
  ] as [string, Partial<RestPr>][])('refuses %s', (_label, overrides) => {
    expect(planRename(pr(overrides), REPO).kind).toBe('not-applicable')
  })
})
