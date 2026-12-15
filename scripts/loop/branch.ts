// CLI for the loop: gives a loop PR's branch its proper name, `<type>/<number>-slug`, built from
// the PR's title. The cloud session the loop runs in hands it a branch named by the harness
// (`claude/<random-words>`), which says nothing about the work and is not recognised as a loop
// branch. This renames it through GitHub's REST API; GitHub moves the open PR along with it.
// Usage: npm run -s loop:branch -- <pr-number> [--dry-run]
// Prints the branch's name after the step (renamed or already right) on stdout.
// Exit codes: 0 = renamed, or already named right; 1 = gh failed, GitHub refused the rename, or
//             every free variant of the name is taken;
//             2 = not applicable (not an open loop PR from this repo, or a title without a
//             conventional type and a trailing `(#<number>)`).
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { isLoopBranch } from './select-item'

const REPO = process.env.LOOP_REPO ?? 'DerLegatLabienus/liberal-page'

const TYPES = ['feat', 'fix', 'docs', 'refactor', 'perf', 'test', 'chore', 'style'] as const
// `fix(auth): use the primary token (#123)` or `fix!: …`. Only at the end, like TITLE_NUMBER in
// select-item.ts: the trailing `(#123)` is the issue the PR is for.
const TITLE = /^\s*([a-z]+)(?:\([^)]*\))?!?:\s*(.*?)\s*\(#(\d+)\)\s*$/i
// Words that carry no meaning in a branch name.
const FILLER = new Set(['a', 'an', 'the', 'of', 'in', 'on', 'to', 'for', 'and', 'or', 'from', 'with', 'into', 'by', 'at', 'as'])
const MAX_WORDS = 4

/**
 * The name a loop PR's branch should have, from its title, or null when the title does not
 * have the loop's shape (a conventional type from the allowed list, then a subject, then
 * `(#<number>)`). The slug is the subject's first four meaningful words, ASCII only.
 * A `-blocked` suffix on the current branch is kept: the review pass skips such branches.
 */
export function loopBranchName(title: string, currentBranch = ''): string | null {
  const match = TITLE.exec(title)
  if (!match) return null
  const type = match[1].toLowerCase()
  if (!(TYPES as readonly string[]).includes(type)) return null
  const words = match[2]
    .toLowerCase()
    .replace(/libpage-\d+/g, ' ')
    .split(/[^a-z0-9]+/)
    .filter((w) => w !== '' && !FILLER.has(w))
    .slice(0, MAX_WORDS)
  const blocked = /-blocked$/i.test(currentBranch) ? '-blocked' : ''
  const slug = words.length > 0 ? `-${words.join('-')}` : ''
  return `${type}/${match[3]}${slug}${blocked}`
}

/** `name`, or `name-2` … `name-9` when an earlier one is taken. Null when all are taken. */
export function freeName(name: string, exists: (candidate: string) => boolean): string | null {
  for (let n = 1; n <= 9; n++) {
    const candidate = n === 1 ? name : `${name}-${n}`
    if (!exists(candidate)) return candidate
  }
  return null
}

export interface RestPr {
  number: number
  state: string
  title: string
  user: { login: string } | null
  head: { ref: string; repo: { full_name: string } | null }
  base: { repo: { default_branch: string } }
}

export type RenamePlan =
  | { kind: 'keep'; branch: string }
  | { kind: 'rename'; from: string; to: string }
  | { kind: 'not-applicable'; reason: string }

/**
 * What to do with a PR's branch, before checking whether the new name is free. Only the loop's
 * own PRs qualify: open, by the owner (the loop posts as the owner), from a branch in this
 * repository, and never the default branch.
 */
export function planRename(pr: RestPr, repo: string): RenamePlan {
  const owner = repo.split('/')[0]
  const branch = pr.head.ref
  const no = (reason: string): RenamePlan => ({ kind: 'not-applicable', reason: `#${pr.number} ${reason}` })
  if (pr.state !== 'open') return no('is not open')
  if (pr.user?.login.toLowerCase() !== owner.toLowerCase()) return no(`was not opened by ${owner}`)
  if (pr.head.repo?.full_name.toLowerCase() !== repo.toLowerCase()) return no('comes from another repository')
  if (branch === pr.base.repo.default_branch) return no('comes from the default branch')
  if (isLoopBranch(branch)) return { kind: 'keep', branch }
  const to = loopBranchName(pr.title, branch)
  if (!to) return no(`has a title that is not "<type>(<scope>): <subject> (#<issue>)": ${JSON.stringify(pr.title)}`)
  return { kind: 'rename', from: branch, to }
}

function gh(args: string[]): string {
  return execFileSync('gh', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
}

// True when the branch exists, false only on a 404; any other failure (auth, rate limit, 5xx)
// is thrown, so a lookup that did not work is never read as "the name is free".
function branchExists(name: string): boolean {
  try {
    gh(['api', `repos/${REPO}/branches/${encodeURIComponent(name)}`, '--jq', '.name'])
    return true
  } catch (err) {
    const stderr = String((err as { stderr?: unknown }).stderr ?? '')
    if (/HTTP 404/.test(stderr)) return false
    throw err
  }
}

class NotApplicable extends Error {}

function main(): void {
  const args = process.argv.slice(2)
  const dryRun = args.includes('--dry-run')
  const number = Number(args.find((a) => !a.startsWith('--'))?.replace(/^#/, ''))
  if (!Number.isInteger(number) || number <= 0) {
    throw new NotApplicable('usage: npm run -s loop:branch -- <pr-number> [--dry-run]')
  }

  const pr = JSON.parse(gh(['api', `repos/${REPO}/pulls/${number}`])) as RestPr
  const plan = planRename(pr, REPO)
  if (plan.kind === 'not-applicable') throw new NotApplicable(plan.reason)
  if (plan.kind === 'keep') {
    console.log(plan.branch)
    return
  }
  const target = freeName(plan.to, branchExists)
  if (!target) throw new Error(`${plan.to} and its numbered variants are all taken`)

  if (dryRun) {
    console.error(`would rename ${plan.from} → ${target}`)
    console.log(target)
    return
  }
  gh(['api', '-X', 'POST', `repos/${REPO}/branches/${encodeURIComponent(plan.from)}/rename`, '-f', `new_name=${target}`, '--jq', '.name'])
  console.error(`renamed ${plan.from} → ${target}`)
  console.log(target)
}

// Run only as a script, so the pure functions above can be imported by tests.
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main()
  } catch (err) {
    console.error(`loop:branch failed: ${err instanceof Error ? err.message : String(err)}`)
    process.exit(err instanceof NotApplicable ? 2 : 1)
  }
}
