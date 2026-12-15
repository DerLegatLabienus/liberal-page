// CLI for the loop: prints the branch name a loop PR must be pushed under, `<type>/<number>-slug`,
// built from the PR title the agent is about to use. The cloud session the loop runs in puts it
// on a branch of the harness's naming (`claude/<random-words>`), which says nothing about the
// work and is not recognised as a loop branch. A branch cannot be renamed from there (GitHub's
// rename endpoint is refused by the session's proxy, and so is deleting a branch), so the name
// is chosen before the first push: `git push -u origin HEAD:<name>`, then the PR from <name>.
// Usage: npm run -s loop:branch -- "<pr title>"
// Prints the name on stdout: the one built from the title, or `-2` … `-9` when that is taken.
// Exit codes: 0 = printed; 1 = gh failed, or every variant is taken;
//             2 = the title is not "<type>(<scope>): <subject> (#<issue>)" with an allowed type.
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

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
 */
export function loopBranchName(title: string): string | null {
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
  const slug = words.length > 0 ? `-${words.join('-')}` : ''
  return `${type}/${match[3]}${slug}`
}

/** `name`, or `name-2` … `name-9` when an earlier one is taken. Null when all are taken. */
export function freeName(name: string, exists: (candidate: string) => boolean): string | null {
  for (let n = 1; n <= 9; n++) {
    const candidate = n === 1 ? name : `${name}-${n}`
    if (!exists(candidate)) return candidate
  }
  return null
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
  const title = process.argv.slice(2).join(' ').trim()
  if (!title) throw new NotApplicable('usage: npm run -s loop:branch -- "<pr title>"')
  const wanted = loopBranchName(title)
  if (!wanted) throw new NotApplicable(`the title is not "<type>(<scope>): <subject> (#<issue>)": ${JSON.stringify(title)}`)
  const name = freeName(wanted, branchExists)
  if (!name) throw new Error(`${wanted} and its numbered variants are all taken`)
  console.log(name)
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
