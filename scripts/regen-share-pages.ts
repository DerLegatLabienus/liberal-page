import { LettersRepository } from '../server/repositories/letters-repository'
import { syncShareForLetter } from '../server/services/share-publisher'
import { isConfigured } from '../server/services/r2-client'

const repo = new LettersRepository()

async function main() {
  if (!isConfigured()) { console.error('R2 not configured — pass R2_* env inline'); process.exit(1) }

  const all = await repo.listAll()
  const published = all.filter((l) => l.status === 'published')
  console.log('regenerating share pages for ' + published.length + ' published letters...')
  for (const l of published) {
    await syncShareForLetter(l.id)
    console.log('  ✓ #' + l.id + ' ' + l.title)
  }
  console.log('done.')
  process.exit(0)
}

main().catch((e) => { console.error(e); process.exit(1) })
