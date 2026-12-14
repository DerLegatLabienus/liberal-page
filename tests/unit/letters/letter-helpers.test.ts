import { describe, it, expect } from 'vitest'
import { buildLetterPreviewDoc } from '@/lib/letter-preview'
import { splitSends } from '@/lib/letter-sends'
import { buildWhatsappUrl, buildSmsUrl } from '@/lib/letter-urls'

describe('letter-preview', () => {
  describe('buildLetterPreviewDoc', () => {
    it('wraps a bare (untemplated) body in an RTL utf-8 document', () => {
      const doc = buildLetterPreviewDoc('שלום עולם')
      expect(doc).toContain('<!doctype html>')
      expect(doc).toContain('dir="rtl"')
      expect(doc).toContain('charset="utf-8"')
      expect(doc).toContain('text-align: right')
      expect(doc).toContain('שלום עולם')
    })

    it('preserves templated HTML verbatim inside the shell', () => {
      const templated = '<div dir="rtl" style="font-family:Heebo">תוכן</div>'
      const doc = buildLetterPreviewDoc(templated)
      expect(doc).toContain(templated)
    })

    it('does not escape or mangle the supplied html', () => {
      const doc = buildLetterPreviewDoc('<p>a &amp; b</p>')
      expect(doc).toContain('<p>a &amp; b</p>')
    })
  })
})

describe('letter-sends', () => {
  describe('splitSends', () => {
    it('sums member vs public buckets', () => {
      expect(splitSends({ mailto: 3, copy: 2, public_mailto: 5, public_gmail: 1, public_copy: 4 }))
        .toEqual({ member: 5, public: 10, total: 15 })
    })
    it('handles missing buckets', () => {
      expect(splitSends({ public_mailto: 2 })).toEqual({ member: 0, public: 2, total: 2 })
      expect(splitSends({})).toEqual({ member: 0, public: 0, total: 0 })
    })
  })
})

describe('letter-urls-deeplinks', () => {
  describe('buildWhatsappUrl', () => {
    it('uses wa.me with digits-only phone and encoded text', () => {
      expect(buildWhatsappUrl('+972521234567', 'שלום עולם')).toBe(
        'https://wa.me/972521234567?text=' + encodeURIComponent('שלום עולם'),
      )
    })
  })

  describe('buildSmsUrl', () => {
    it('uses the cross-platform sms:<phone>?&body= form with the + kept', () => {
      expect(buildSmsUrl('+972521234567', 'hi there')).toBe(
        'sms:+972521234567?&body=' + encodeURIComponent('hi there'),
      )
    })
  })
})
