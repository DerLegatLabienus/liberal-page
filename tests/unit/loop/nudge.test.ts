import { describe, it, expect } from 'vitest'
import { type NudgeIssue, selectNudge } from '../../../scripts/loop/nudge'

const OWNER = 'DerLegatLabienus'

function issue(number: number, labels: string[], overrides: Partial<NudgeIssue> = {}): NudgeIssue {
  return {
    number,
    title: `Issue ${number}`,
    labels,
    authorLogin: OWNER,
    isPullRequest: false,
    url: `https://github.com/x/y/issues/${number}`,
    ...overrides,
  }
}

const pr = (number: number) => ({ number, title: `PR ${number}`, url: `https://github.com/x/y/pull/${number}` })

describe('selectNudge', () => {
  it('returns null when nothing waits on the developer', () => {
    expect(selectNudge([], [], [issue(1, ['ready-for-agent']), issue(2, ['wontfix'])], OWNER)).toBeNull()
  })

  it('puts a plan waiting for an answer first, with the issue title and plan link', () => {
    const nudge = selectNudge(
      [{ id: '#7', url: 'https://github.com/x/y/issues/7#issuecomment-1' }],
      [pr(40)],
      [issue(7, ['ready-for-agent', 'size:M'], { title: ' Plan me ' }), issue(3, ['needs-triage', 'P0'])],
      OWNER,
    )
    expect(nudge).toMatchObject({ kind: 'answer-plan', id: '#7', number: 7, title: 'Plan me', url: 'https://github.com/x/y/issues/7#issuecomment-1' })
    expect(nudge?.todo).toMatch(/Approved/)
    expect(nudge?.alsoWaiting).toBe(2)
  })

  it('puts the oldest open loop PR before any issue', () => {
    const nudge = selectNudge([], [pr(41), pr(40)], [issue(3, ['needs-info', 'P0'])], OWNER)
    expect(nudge).toMatchObject({ kind: 'review-pr', id: '#40', url: 'https://github.com/x/y/pull/40' })
  })

  it('ranks issues by priority before kind', () => {
    const nudge = selectNudge([], [], [issue(5, ['needs-info', 'P3']), issue(9, ['risky', 'P1'])], OWNER)
    expect(nudge).toMatchObject({ kind: 'risky', number: 9 })
  })

  it('within one priority: handed back, then untriaged, then ready-for-human, then risky', () => {
    const issues = [issue(1, ['risky', 'P2']), issue(2, ['ready-for-human', 'P2']), issue(3, ['needs-triage', 'P2']), issue(4, ['needs-info', 'P2'])]
    expect(selectNudge([], [], issues, OWNER)?.kind).toBe('answer-loop')
    expect(selectNudge([], [], issues.slice(0, 3), OWNER)?.kind).toBe('triage')
    expect(selectNudge([], [], issues.slice(0, 2), OWNER)?.kind).toBe('build-yourself')
    expect(selectNudge([], [], issues.slice(0, 1), OWNER)?.kind).toBe('risky')
  })

  it('treats an issue with no workflow label as untriaged', () => {
    expect(selectNudge([], [], [issue(19, ['type:spike', 'P2'])], OWNER)).toMatchObject({ kind: 'triage', number: 19 })
  })

  it('counts a risky issue as risky even when it is also ready-for-agent', () => {
    expect(selectNudge([], [], [issue(20, ['ready-for-agent', 'risky'])], OWNER)?.kind).toBe('risky')
  })

  it('breaks ties by the lowest issue number, and sorts unprioritised issues last', () => {
    const nudge = selectNudge([], [], [issue(12, ['needs-triage']), issue(11, ['needs-triage', 'P3']), issue(10, ['needs-triage', 'P3'])], OWNER)
    expect(nudge?.number).toBe(10)
  })

  it('ignores pull requests, issues by anyone else, wontfix and ready-for-agent issues', () => {
    const nudge = selectNudge(
      [],
      [],
      [
        issue(1, ['needs-triage', 'P0'], { authorLogin: 'stranger' }),
        issue(2, ['needs-triage', 'P0'], { isPullRequest: true }),
        issue(3, ['needs-info', 'wontfix', 'P0']),
        issue(4, ['ready-for-agent', 'P0']),
        issue(5, ['needs-triage', 'P3']),
      ],
      OWNER,
    )
    expect(nudge).toMatchObject({ number: 5, alsoWaiting: 0 })
  })

  it('nudges a ready-for-agent issue the loop will never take, after handed-back ones', () => {
    const issues = [issue(30, ['ready-for-agent', 'P2']), issue(31, ['needs-triage', 'P2']), issue(32, ['needs-info', 'P2'])]
    expect(selectNudge([], [], issues, OWNER, new Set([30]))?.kind).toBe('answer-loop')
    expect(selectNudge([], [], issues.slice(0, 2), OWNER, new Set([30]))).toMatchObject({ kind: 'unstick', number: 30 })
    expect(selectNudge([], [], issues.slice(0, 2), OWNER)).toMatchObject({ kind: 'triage', number: 31 })
  })

  it('does not list an issue twice when its plan is waiting', () => {
    const nudge = selectNudge([{ id: '#7', url: 'u' }], [], [issue(7, ['needs-triage'])], OWNER)
    expect(nudge).toMatchObject({ kind: 'answer-plan', alsoWaiting: 0 })
  })
})
