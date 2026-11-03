// Pure choice of the one thing the developer should look at when the loop has nothing to do
// (spec: docs/superpowers/specs/2026-11-03-loop-nudge-design.md). No I/O here — next-item.ts
// supplies the open loop PRs, the plans waiting for an answer and the open issues.
//
// The loop goes quiet for three reasons: everything it may build is in flight (open PRs, or plans
// waiting for an answer), the issues it may not touch need the developer (handed back, risky,
// built by hand), or nothing has been triaged for it. A nudge names the single item that most
// gets things moving again, and what the developer has to do with it.

/** What the nudge needs to know about one open issue. */
export interface NudgeIssue {
  number: number
  title: string
  labels: string[]
  authorLogin: string
  isPullRequest: boolean
  url: string
}

export interface NudgePr {
  number: number
  title: string
  url: string
}

export type NudgeKind = 'answer-plan' | 'review-pr' | 'answer-loop' | 'unstick' | 'triage' | 'build-yourself' | 'risky'

export interface Nudge {
  kind: NudgeKind
  /** `#123`: the issue or pull request to look at. */
  id: string
  number: number
  title: string
  url: string
  /** Why this item, in one sentence. */
  why: string
  /** What the developer has to do with it, in one or two sentences. */
  todo: string
  /** How many other items are waiting on the developer, so the nudge says it is not the only one. */
  alsoWaiting: number
}

const PRIORITIES = ['P0', 'P1', 'P2', 'P3']
const WORKFLOW = ['needs-triage', 'needs-info', 'ready-for-agent', 'ready-for-human', 'wontfix']

function hasLabel(labels: string[], name: string): boolean {
  return labels.some((label) => label.toLowerCase() === name)
}

function priorityRank(labels: string[]): number {
  const ranks = labels.map((label) => PRIORITIES.indexOf(label.toUpperCase())).filter((rank) => rank >= 0)
  return ranks.length > 0 ? Math.min(...ranks) : PRIORITIES.length
}

/**
 * Which developer action an issue needs, or null when it needs none from the developer right now
 * (the loop may take it, or it is not wanted). `needs-info` comes first: the loop handed it back
 * and waits for an answer. `risky` is checked before `ready-for-agent`, because the loop refuses a
 * risky issue whatever else it is labelled.
 */
function issueKind(labels: string[], stuck: boolean): NudgeKind | null {
  if (hasLabel(labels, 'wontfix')) return null
  if (hasLabel(labels, 'needs-info')) return 'answer-loop'
  if (hasLabel(labels, 'risky')) return 'risky'
  if (hasLabel(labels, 'needs-triage')) return 'triage'
  if (hasLabel(labels, 'ready-for-human')) return 'build-yourself'
  // ready-for-agent: the loop's own queue, so nothing for the developer unless the loop can never
  // take it (its loop PR was closed, or its approved plan lists risky areas).
  if (hasLabel(labels, 'ready-for-agent')) return stuck ? 'unstick' : null
  // No workflow label at all: never assessed.
  return WORKFLOW.some((name) => hasLabel(labels, name)) ? null : 'triage'
}

// Among issues of the same priority, the action that hands the loop work soonest comes first.
const KIND_ORDER: NudgeKind[] = ['answer-loop', 'unstick', 'triage', 'build-yourself', 'risky']

const TODO: Record<NudgeKind, string> = {
  'answer-plan':
    'Read the plan and reply on the issue: a comment starting "Approved" lets the next run build it; anything else makes the next run revise it.',
  'review-pr':
    'Review the pull request, then merge or close it. An open loop PR keeps its issue out of the queue, and at the limit it stops new builds.',
  'answer-loop':
    'Read the loop\'s "### loop —" comment, answer it in your own comment, then put ready-for-agent back and remove needs-info (or relabel it ready-for-human or wontfix).',
  unstick:
    'Decide what happens to it: close it if it is done, relabel it ready-for-human or wontfix, or file a smaller follow-up issue. If its approved plan lists risky areas, build it yourself or ask for a plan without them.',
  triage:
    'Triage it: decide whether it is wanted, set size: and a priority, and label it ready-for-agent (size:S builds straight away, larger sizes get a plan first), ready-for-human or wontfix.',
  'build-yourself':
    'It is labelled ready-for-human, so the loop will never take it: build it in a trunk-lane session, or relabel it ready-for-agent if the loop may do it after all.',
  risky:
    'It is labelled risky, so the loop will never take it: build it yourself in a trunk-lane session (risky tier: spec, plan, and confirm before pushing), or split off the parts that are not risky.',
}

const WHY: Record<NudgeKind, string> = {
  'answer-plan': 'The loop wrote a plan for this issue and cannot build it until you answer.',
  'review-pr': 'This loop pull request is waiting for your review.',
  'answer-loop': 'The loop handed this issue back to you (needs-info) and will not retry it until you answer.',
  unstick: 'This issue is in the loop\'s queue, but the loop will never take it: its loop PR was closed, or its approved plan lists risky areas.',
  triage: 'This issue has not been triaged, so the loop cannot take it.',
  'build-yourself': 'This is the most urgent issue only you can build.',
  risky: 'This is the most urgent issue in the risky tier, which the loop may not touch.',
}

/**
 * The one item to nudge the developer about when the loop is stuck, or null when nothing at all
 * waits on them. Plans waiting for an answer come first (one reply unblocks a build), then open
 * loop PRs, oldest first (merging frees a slot under the open-PR limit). Then issues, most urgent
 * priority first, and within one priority: handed back, stuck in the loop's queue, untriaged,
 * ready-for-human, risky; then the lowest number. `stuck` holds the numbers of ready-for-agent issues
 * the loop will never take (next-item.ts works them out); any other ready-for-agent issue is the
 * loop's own work and is not nudged. Only the owner's issues count, as in the picker: anyone can open an issue on a
 * public repository, and its text must not reach the developer's phone as a suggestion.
 */
export function selectNudge(
  waitingPlans: { id: string; url: string; title?: string }[],
  openPrs: NudgePr[],
  issues: NudgeIssue[],
  owner: string,
  stuck: Set<number> = new Set(),
): Nudge | null {
  const candidates: Omit<Nudge, 'why' | 'todo' | 'alsoWaiting'>[] = []

  for (const plan of waitingPlans) {
    const number = Number(plan.id.replace(/^#/, ''))
    const title = plan.title ?? issues.find((i) => i.number === number)?.title ?? ''
    candidates.push({ kind: 'answer-plan', id: plan.id, number, title: title.trim(), url: plan.url })
  }

  for (const pr of [...openPrs].sort((a, b) => a.number - b.number)) {
    candidates.push({ kind: 'review-pr', id: `#${pr.number}`, number: pr.number, title: pr.title.trim(), url: pr.url })
  }

  const waitingIds = new Set(waitingPlans.map((p) => p.id))
  const ranked = issues
    .filter((issue) => !issue.isPullRequest && issue.authorLogin.toLowerCase() === owner.toLowerCase())
    .filter((issue) => !waitingIds.has(`#${issue.number}`))
    .flatMap((issue) => {
      const kind = issueKind(issue.labels, stuck.has(issue.number))
      return kind ? [{ issue, kind }] : []
    })
    .sort(
      (a, b) =>
        priorityRank(a.issue.labels) - priorityRank(b.issue.labels) ||
        KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind) ||
        a.issue.number - b.issue.number,
    )
  for (const { issue, kind } of ranked) {
    candidates.push({ kind, id: `#${issue.number}`, number: issue.number, title: issue.title.trim(), url: issue.url })
  }

  const first = candidates[0]
  if (!first) return null
  return { ...first, why: WHY[first.kind], todo: TODO[first.kind], alsoWaiting: candidates.length - 1 }
}
