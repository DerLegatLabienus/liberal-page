import { describe, it, expect, afterEach, beforeAll, beforeEach, vi } from 'vitest'
import { getShareConfig, isShareConfigured } from '../../../server/services/share-config'
import { renderShareImage, type ShareLetterView } from '../../../server/services/share-renderer'
import { createTestApp } from '../../support/test-app'
import request from 'supertest'
import { setupTestDb } from '../db-harness'
import { db } from '../../../server/db/client'
import { users, refreshTokens, letters, letterChannels } from '../../../server/db/schema'
import { issueAccessToken } from '../../../server/services/auth-service'
import { FeatureFlagsRepository } from '../../../server/repositories/feature-flags-repository'
import lettersRouter from '../../../server/routes/letters'

describe('share-config', () => {
  const KEYS = ['R2_ACCOUNT_ID', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'R2_BUCKET', 'R2_PUBLIC_BASE_URL', 'APP_PUBLIC_URL']
  const saved: Record<string, string | undefined> = {}
  for (const k of KEYS) saved[k] = process.env[k]
  afterEach(() => { for (const k of KEYS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k] } })

  describe('share-config', () => {
    it('is not configured when R2 env vars are missing', () => {
      for (const k of KEYS) delete process.env[k]
      expect(isShareConfigured()).toBe(false)
      expect(getShareConfig().r2).toBeNull()
    })

    it('is configured when all R2 vars + public base url are set', () => {
      process.env.R2_ACCOUNT_ID = 'acct'
      process.env.R2_ACCESS_KEY_ID = 'akid'
      process.env.R2_SECRET_ACCESS_KEY = 'secret'
      process.env.R2_BUCKET = 'share'
      process.env.R2_PUBLIC_BASE_URL = 'https://share.example.org/'
      const cfg = getShareConfig()
      expect(isShareConfigured()).toBe(true)
      expect(cfg.r2).toEqual({ accountId: 'acct', accessKeyId: 'akid', secretAccessKey: 'secret', bucket: 'share' })
      expect(cfg.publicBaseUrl).toBe('https://share.example.org') // trailing slash trimmed
    })

    it('defaults appBaseUrl to the GitHub Pages URL', () => {
      delete process.env.APP_PUBLIC_URL
      expect(getShareConfig().appBaseUrl).toBe('https://derlegatlabienus.github.io/liberal-page')
    })
  })
})

describe('share-image', () => {
  const view: ShareLetterView = {
    id: 7, title: 'עצרו את חוק X', recipientNames: ['ח"כ פלוני'], issueTags: ['חירות'],
  }

  describe('renderShareImage', () => {
    it('produces a non-empty PNG buffer', async () => {
      const png = await renderShareImage(view)
      expect(Buffer.isBuffer(png)).toBe(true)
      expect(png.length).toBeGreaterThan(1000)
      // PNG magic number
      expect(png[0]).toBe(0x89); expect(png[1]).toBe(0x50); expect(png[2]).toBe(0x4e); expect(png[3]).toBe(0x47)
    })
  })
})

describe('letters-shareurl', () => {
  const app = createTestApp('/api/letters', lettersRouter)
  const flags = new FeatureFlagsRepository()
  let token: string
  let letterId: number
  let letterSlug: string

  function configureR2() {
    vi.stubEnv('R2_ACCOUNT_ID', 'a')
    vi.stubEnv('R2_ACCESS_KEY_ID', 'b')
    vi.stubEnv('R2_SECRET_ACCESS_KEY', 'c')
    vi.stubEnv('R2_BUCKET', 'd')
    vi.stubEnv('R2_PUBLIC_BASE_URL', 'https://cdn.example')
  }

  describe('member letters endpoints expose shareUrl', () => {
    beforeAll(async () => { await setupTestDb() })

    beforeEach(async () => {
      await db.delete(refreshTokens); await db.delete(users)
      const [u] = await db.insert(users).values({ label: 'm@x.com', email: 'm@x.com', role: 'member', createdAt: new Date() }).returning({ id: users.id })
      token = issueAccessToken({ id: u.id, email: 'm@x.com', name: 'M', role: 'member' })
      await flags.setFlag('lettersEnabled', true, '')

      await db.delete(letterChannels); await db.delete(letters)
      const [l] = await db.insert(letters).values({
        title: 'Shareable', status: 'published', priority: 'normal', publishedAt: new Date(),
      }).returning()
      letterId = l.id
      letterSlug = l.shareSlug
    })

    afterEach(() => { vi.unstubAllEnvs() })

    it('list + detail return the share URL when R2 is configured and publicSharePages is on', async () => {
      configureR2()
      await flags.setFlag('publicSharePages', true, '')

      const list = await request(app).get('/api/letters').set('Authorization', `Bearer ${token}`)
      expect(list.status).toBe(200)
      expect(list.body.letters.find((l: { id: number }) => l.id === letterId).shareUrl)
        .toBe(`https://cdn.example/letter/${letterSlug}.html`)

      const detail = await request(app).get(`/api/letters/${letterId}`).set('Authorization', `Bearer ${token}`)
      expect(detail.status).toBe(200)
      expect(detail.body.letter.shareUrl).toBe(`https://cdn.example/letter/${letterSlug}.html`)
    })

    it('returns null when the publicSharePages flag is off (no R2 object is ever written)', async () => {
      configureR2()
      await flags.setFlag('publicSharePages', false, '')

      const list = await request(app).get('/api/letters').set('Authorization', `Bearer ${token}`)
      expect(list.body.letters.find((l: { id: number }) => l.id === letterId).shareUrl).toBeNull()

      const detail = await request(app).get(`/api/letters/${letterId}`).set('Authorization', `Bearer ${token}`)
      expect(detail.body.letter.shareUrl).toBeNull()
    })

    it('returns null when R2 is not configured, even with the flag on', async () => {
      vi.stubEnv('R2_ACCOUNT_ID', ''); vi.stubEnv('R2_PUBLIC_BASE_URL', '')
      await flags.setFlag('publicSharePages', true, '')

      const list = await request(app).get('/api/letters').set('Authorization', `Bearer ${token}`)
      expect(list.body.letters.find((l: { id: number }) => l.id === letterId).shareUrl).toBeNull()

      const detail = await request(app).get(`/api/letters/${letterId}`).set('Authorization', `Bearer ${token}`)
      expect(detail.body.letter.shareUrl).toBeNull()
    })
  })
})
