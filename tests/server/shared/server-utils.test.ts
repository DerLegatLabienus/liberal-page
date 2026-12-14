import { describe, it, expect } from 'vitest'
import { toVisualOrder } from '../../../server/services/bidi'
import { redactEmail } from '../../../server/services/email-redaction'
import { closeDb } from '../../../server/db/client'
import { stopPoller } from '../../../server/services/poller'

describe('bidi', () => {
  describe('toVisualOrder', () => {
    it('reverses pure Hebrew to visual order', () => {
      expect(toVisualOrder('שלום')).toBe('םולש')
    })
    it('flips Hebrew but keeps LTR digit runs intact', () => {
      expect(toVisualOrder('חוק 123 לישראל')).toBe('לארשיל 123 קוח')
    })
    it('returns an empty string unchanged', () => {
      expect(toVisualOrder('')).toBe('')
    })
  })
})

describe('email-redaction', () => {
  describe('redactEmail', () => {
    it('keeps the local part and drops the domain', () => {
      expect(redactEmail('avivavitan63@gmail.com')).toBe('avivavitan63@…')
    })
    it('returns the ellipsis when there is no @', () => {
      expect(redactEmail('notanemail')).toBe('…')
    })
    it('returns the ellipsis for an empty string', () => {
      expect(redactEmail('')).toBe('…')
    })
  })
})

describe('shutdown', () => {
  describe('graceful shutdown helpers', () => {
    it('closeDb resolves without throwing (no-op under pglite/tests)', async () => {
      await expect(closeDb()).resolves.toBeUndefined()
    })

    it('stopPoller is idempotent and safe when no poller is running', () => {
      expect(() => { stopPoller(); stopPoller() }).not.toThrow()
    })
  })
})
