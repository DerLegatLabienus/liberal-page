import { describe, it, expect, beforeAll, beforeEach } from 'vitest'
import { setupTestDb } from '../db-harness'
import { db } from '../../../server/db/client'
import { bills, users, trackedBills, knessetConfig, mkAnnotations, knessetMembersCache, mks, mkKnessetTerms, mkRoles, mkActivity, mkVotes, summariesCache, trackedCommittees, committees, committeeSessions, trackedMks } from '../../../server/db/schema'
import { BillsRepository } from '../../../server/repositories/bills-repository'
import { TrackedBillsRepository } from '../../../server/repositories/tracked-bills-repository'
import { KnessetConfigRepository } from '../../../server/repositories/knesset-config-repository'
import { MkAnnotationsRepository } from '../../../server/repositories/mk-annotations-repository'
import { MkListRepository } from '../../../server/repositories/mk-list-repository'
import { MksRepository } from '../../../server/repositories/mks-repository'
import { SummariesRepository } from '../../../server/repositories/summaries-repository'
import { UsersRepository } from '../../../server/repositories/users-repository'
import { CommitteesRepository } from '../../../server/repositories/committees-repository'
import { TrackedCommitteesRepository } from '../../../server/repositories/tracked-committees-repository'
import { TrackedMksRepository } from '../../../server/repositories/tracked-mks-repository'

describe('bills-repository', () => {
  const ENTITY = {
    oknessetId: '', number: '1044632', title: 'הצעת חוק', status: 'בוועדה',
    committee: '', sourceUrl: 'https://example.gov.il/bill', documentUrl: null,
    knessetUrl: null, knessetNumber: 25, hasNewData: false, lastPolledAt: null,
  }

  describe('BillsRepository', () => {
    const repo = new BillsRepository()
    beforeAll(async () => { await setupTestDb() })
    beforeEach(async () => { await db.delete(bills) })

    it('upsert() then getById() round-trips entity fields', async () => {
      const id = await repo.upsert(ENTITY)
      const bill = await repo.getById(id, 25)
      expect(bill?.number).toBe('1044632')
      expect(bill?.status).toBe('בוועדה')
    })

    it('derives inactive=false for current Knesset, true for older', async () => {
      const id = await repo.upsert({ ...ENTITY, knessetNumber: 25 })
      expect((await repo.getById(id, 25))?.inactive).toBe(false)
      expect((await repo.getById(id, 26))?.inactive).toBe(true)
    })
  })
})

describe('find-alert-recipients', () => {
  const repo = new TrackedBillsRepository()

  async function addUser(email: string | null, role: string, emailAlerts: boolean) {
    const [u] = await db.insert(users).values({ label: email ?? role, email, role, emailAlerts, createdAt: new Date() }).returning({ id: users.id })
    return u.id
  }
  async function addBill(num: string) {
    const [b] = await db.insert(bills).values({ number: num, title: `b${num}`, status: 'בוועדה', sourceUrl: `https://x/${num}`, knessetNumber: 25 }).returning({ id: bills.id })
    return b.id
  }

  describe('findAlertRecipients', () => {
    beforeAll(async () => { await setupTestDb() })
    beforeEach(async () => { await db.delete(trackedBills); await db.delete(bills); await db.delete(users) })

    it('returns only personal trackers with an email and alerts on', async () => {
      const member = await addUser('m@x.com', 'member', true)
      const muted = await addUser('mute@x.com', 'member', false)
      const group = await addUser(null, 'group', true)
      const b1 = await addBill('1')
      for (const uid of [member, muted, group]) await db.insert(trackedBills).values({ userId: uid, billId: b1, createdAt: new Date() })

      const rows = await repo.findAlertRecipients([b1])
      expect(rows).toHaveLength(1)
      expect(rows[0]).toMatchObject({ userId: member, email: 'm@x.com', billId: b1 })
    })

    it('returns [] for empty input', async () => {
      expect(await repo.findAlertRecipients([])).toEqual([])
    })
  })
})

describe('knesset-config-repository', () => {
  describe('KnessetConfigRepository', () => {
    const repo = new KnessetConfigRepository()
    beforeAll(async () => { await setupTestDb() })
    beforeEach(async () => { await db.delete(knessetConfig) })

    it('get() returns null when unset', async () => {
      expect(await repo.get()).toBeNull()
    })

    it('set() then get() round-trips currentKnesset', async () => {
      await repo.set(25)
      const cfg = await repo.get()
      expect(cfg?.currentKnesset).toBe(25)
      expect(cfg?.detectedAt).toBeTruthy()
    })

    it('set() is upsert (single row id=1)', async () => {
      await repo.set(25)
      await repo.set(26)
      const rows = await db.select().from(knessetConfig)
      expect(rows).toHaveLength(1)
      expect(rows[0].currentKnesset).toBe(26)
    })
  })
})

describe('mk-annotations-repository', () => {
  describe('MkAnnotationsRepository', () => {
    const repo = new MkAnnotationsRepository()
    beforeAll(async () => { await setupTestDb() })
    beforeEach(async () => { await db.delete(mkAnnotations) })

    it('set() then getAll() round-trips', async () => {
      await repo.set('1116', { isLiberal: true, isSupporter: false })
      expect(await repo.getAll()).toEqual({ '1116': { isLiberal: true, isSupporter: false } })
    })

    it('set() upserts existing site id', async () => {
      await repo.set('1116', { isLiberal: true, isSupporter: false })
      await repo.set('1116', { isLiberal: false, isSupporter: true })
      expect((await repo.getAll())['1116']).toEqual({ isLiberal: false, isSupporter: true })
    })
  })
})

describe('mk-list-repository', () => {
  const MEMBER = { siteId: 1116, name: 'דן אילוז', party: 'הליכוד', photoUrl: null, isLiberal: true, isSupporter: false }

  describe('MkListRepository', () => {
    const repo = new MkListRepository()
    beforeAll(async () => { await setupTestDb() })
    beforeEach(async () => { await db.delete(knessetMembersCache) })

    it('get() returns null when cache empty', async () => {
      expect(await repo.get()).toBeNull()
    })

    it('set() then get() round-trips members', async () => {
      await repo.set([MEMBER])
      const result = await repo.get()
      expect(result).toHaveLength(1)
      expect(result![0].siteId).toBe(1116)
    })

    it('set() replaces previous members wholesale', async () => {
      await repo.set([MEMBER])
      await repo.set([{ ...MEMBER, siteId: 1117, name: 'אחר' }])
      const result = await repo.get()
      expect(result).toHaveLength(1)
      expect(result![0].siteId).toBe(1117)
    })
  })
})

describe('mks-repository-addterm', () => {
  const MK = {
    oknesset_id: '4395', knesset_site_id: '771', name: 'אבי דיכטר', email: null,
    photoUrl: null, votingSummary: null, sourceUrl: 'https://x', hasNewData: false,
    lastPolledAt: null, terms: [{ knessetNumber: 25, faction: 'הליכוד' }],
    currentRoles: [], activity: [], recentVotes: [],
  }

  describe('MksRepository.addTerm', () => {
    const repo = new MksRepository()
    beforeAll(async () => { await setupTestDb() })
    beforeEach(async () => {
      await db.delete(mkVotes); await db.delete(mkActivity); await db.delete(mkRoles)
      await db.delete(mkKnessetTerms); await db.delete(mks)
    })

    it('addTerm makes an MK current for the new Knesset (inactive=false, party=faction)', async () => {
      const id = await repo.upsert(MK)
      expect((await repo.getById(id, 26))?.inactive).toBe(true)   // no term for 26 yet
      await repo.addTerm(id, 26, 'הליכוד')
      const mk = await repo.getById(id, 26)
      expect(mk?.inactive).toBe(false)
      expect(mk?.party).toBe('הליכוד')
    })

    it('addTerm is idempotent on (mk, knesset)', async () => {
      const id = await repo.upsert(MK)
      await repo.addTerm(id, 26, 'הליכוד')
      await repo.addTerm(id, 26, 'אחר')  // conflict → do nothing
      // assert exactly one term row for knesset 26
      const all = await db.select().from(mkKnessetTerms)
      expect(all.filter((t) => t.knessetNumber === 26)).toHaveLength(1)
      expect((await repo.getById(id, 26))?.party).toBe('הליכוד')
    })
  })
})

describe('summaries-repository', () => {
  describe('SummariesRepository', () => {
    const repo = new SummariesRepository()
    beforeAll(async () => { await setupTestDb() })
    beforeEach(async () => { await db.delete(summariesCache) })

    it('get() returns null for a missing md5', async () => {
      expect(await repo.get('abc')).toBeNull()
    })

    it('set() then get() round-trips, including attendees', async () => {
      await repo.set('abc', { summary: 'תקציר', createdAt: '2026-05-01T00:00:00.000Z', sourceUrl: 'https://x', attendees: ['1116'] })
      const e = await repo.get('abc')
      expect(e?.summary).toBe('תקציר')
      expect(e?.attendees).toEqual(['1116'])
    })

    it('deleteOlderThan() removes rows older than the cutoff and keeps newer ones', async () => {
      await repo.set('old', { summary: 's', createdAt: '2025-01-01T00:00:00.000Z', sourceUrl: 'https://a' })
      await repo.set('new', { summary: 's', createdAt: '2026-06-01T00:00:00.000Z', sourceUrl: 'https://b' })
      const removed = await repo.deleteOlderThan(new Date('2026-01-01T00:00:00.000Z'))
      expect(removed).toBe(1)
      expect((await db.select().from(summariesCache)).map((r) => r.md5)).toEqual(['new'])
    })
  })
})

describe('tracked-bills-repository', () => {
  const ENTITY = {
    oknessetId: '', number: '1044632', title: 'הצעת חוק', status: 'בוועדה',
    committee: '', sourceUrl: 'https://x', documentUrl: null, knessetUrl: null,
    knessetNumber: 25, hasNewData: false, lastPolledAt: null,
  }

  describe('TrackedBillsRepository', () => {
    const usersRepo = new UsersRepository()
    const billsRepo = new BillsRepository()
    const repo = new TrackedBillsRepository()
    let userId: number
    beforeAll(async () => { await setupTestDb() })
    beforeEach(async () => {
      await db.delete(trackedBills); await db.delete(bills); await db.delete(users)
      usersRepo['cachedId'] = null
      userId = await usersRepo.getGroupUserId()
    })

    it('track() then getAll() returns the bill with position/notes', async () => {
      const billId = await billsRepo.upsert(ENTITY)
      await repo.track(userId, billId, 'תומכים', 'my note', 25)
      const list = await repo.getAll(userId, 25)
      expect(list).toHaveLength(1)
      expect(list[0].id).toBe(billId)
      expect(list[0].position).toBe('תומכים')
      expect(list[0].notes).toBe('my note')
    })

    it('track() is idempotent on (user, bill)', async () => {
      const billId = await billsRepo.upsert(ENTITY)
      await repo.track(userId, billId, 'עוקבים', '', 25)
      await repo.track(userId, billId, 'מתנגדים', 'changed', 25)
      const list = await repo.getAll(userId, 25)
      expect(list).toHaveLength(1)
      expect(list[0].position).toBe('מתנגדים')
    })

    it('untrack() removes the tracking row but keeps the bill entity', async () => {
      const billId = await billsRepo.upsert(ENTITY)
      await repo.track(userId, billId, 'עוקבים', '', 25)
      await repo.untrack(userId, billId)
      expect(await repo.getAll(userId, 25)).toHaveLength(0)
      expect(await db.select().from(bills)).toHaveLength(1)
    })
  })
})

describe('tracked-committees-repository', () => {
  const C = {
    oknesset_id: '', name: 'ועדת הכספים', chair: '', lastSessionDate: null,
    lastSessionSummary: null, lastSessionDocumentUrl: null, sourceUrl: 'https://x',
    hasNewData: false, lastPolledAt: null, recentSessions: [],
  }

  describe('TrackedCommitteesRepository', () => {
    const usersRepo = new UsersRepository()
    const cRepo = new CommitteesRepository()
    const repo = new TrackedCommitteesRepository()
    let userId: number
    beforeAll(async () => { await setupTestDb() })
    beforeEach(async () => {
      await db.delete(trackedCommittees); await db.delete(committeeSessions)
      await db.delete(committees); await db.delete(users)
      usersRepo['cachedId'] = null
      userId = await usersRepo.getGroupUserId()
    })

    it('track/getAll/untrack round-trips; entity persists after untrack', async () => {
      const id = await cRepo.upsert(C)
      await repo.track(userId, id)
      const list = await repo.getAll(userId)
      expect(list).toHaveLength(1)
      expect(list[0].name).toBe('ועדת הכספים')
      await repo.untrack(userId, id)
      expect(await repo.getAll(userId)).toHaveLength(0)
      expect(await db.select().from(committees)).toHaveLength(1)
    })
  })
})

describe('tracked-mks-repository', () => {
  const MK = {
    oknesset_id: '4395', knesset_site_id: '771', name: 'אבי דיכטר', email: null,
    photoUrl: null, votingSummary: null, sourceUrl: 'https://x', hasNewData: false,
    lastPolledAt: null, terms: [{ knessetNumber: 25, faction: 'הליכוד' }],
    currentRoles: [], activity: [], recentVotes: [],
  }

  describe('TrackedMksRepository', () => {
    const usersRepo = new UsersRepository()
    const mksRepo = new MksRepository()
    const repo = new TrackedMksRepository()
    let userId: number
    beforeAll(async () => { await setupTestDb() })
    beforeEach(async () => {
      await db.delete(trackedMks); await db.delete(mkVotes); await db.delete(mkActivity)
      await db.delete(mkRoles); await db.delete(mkKnessetTerms); await db.delete(mks); await db.delete(users)
      usersRepo['cachedId'] = null
      userId = await usersRepo.getGroupUserId()
    })

    it('track/getAll/untrack round-trips; derives party; entity persists', async () => {
      const id = await mksRepo.upsert(MK)
      await repo.track(userId, id)
      const list = await repo.getAll(userId, 25)
      expect(list).toHaveLength(1)
      expect(list[0].party).toBe('הליכוד')
      await repo.untrack(userId, id)
      expect(await repo.getAll(userId, 25)).toHaveLength(0)
      expect(await db.select().from(mks)).toHaveLength(1)
    })
  })
})
