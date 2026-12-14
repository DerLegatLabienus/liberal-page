import { describe, it, expect, vi, beforeEach } from 'vitest'
import { searchBills } from '../../../server/services/knesset-bills'
import { fetchCommitteeDetail } from '../../../server/services/knesset-committees'

describe('knesset-bills-search', () => {
  function mockJson(body: unknown) {
    return { ok: true, status: 200, json: async () => body } as Response
  }

  describe('searchBills', () => {
    beforeEach(() => { vi.restoreAllMocks() })

    it('maps OData rows to BillSearchResult with a knessetUrl', async () => {
      const fetchMock = vi.spyOn(global, 'fetch').mockResolvedValue(
        mockJson({ value: [{ BillID: 123, Name: '  חוק חופש המידע  ', StatusID: 5 }] })
      )
      const results = await searchBills('חופש', 25)
      expect(results).toEqual([
        {
          billId: 123,
          name: 'חוק חופש המידע',
          knessetUrl: 'https://main.knesset.gov.il/Activity/Legislation/Laws/Pages/LawBill.aspx?t=lawsuggestionssearch&lawitemid=123',
        },
      ])
      // query went to KNS_Bill with the knesset filter
      expect(String(fetchMock.mock.calls[0][0])).toContain('KNS_Bill?$filter=KnessetNum%20eq%2025')
    })

    it('returns an empty array when there are no matches', async () => {
      vi.spyOn(global, 'fetch').mockResolvedValue(mockJson({ value: [] }))
      expect(await searchBills('zzz', 25)).toEqual([])
    })
  })
})

describe('knesset-committees', () => {
  function mockJson(body: unknown) {
    return { ok: true, status: 200, json: async () => body } as Response
  }

  describe('fetchCommitteeDetail', () => {
    beforeEach(() => { vi.restoreAllMocks() })

    it('returns committee info and sessions when the committee exists', async () => {
      vi.spyOn(global, 'fetch')
        .mockResolvedValueOnce(mockJson({ value: [{ CommitteeID: 7, Name: 'ועדת הכספים', KnessetNum: 25, CommitteeTypeDesc: 'קבועה', Email: null }] }))
        .mockResolvedValueOnce(mockJson({ value: [{ CommitteeSessionID: 1, StartDate: '2026-05-01', StatusDesc: 'הסתיימה', TypeDesc: 'דיון', SessionUrl: 'http://x' }] }))

      const detail = await fetchCommitteeDetail(7)
      expect(detail).not.toBeNull()
      expect(detail!.committee.Name).toBe('ועדת הכספים')
      expect(detail!.sessions).toHaveLength(1)
      expect(detail!.sessions[0].CommitteeSessionID).toBe(1)
    })

    it('returns null when the committee is not found', async () => {
      vi.spyOn(global, 'fetch')
        .mockResolvedValueOnce(mockJson({ value: [] }))
        .mockResolvedValueOnce(mockJson({ value: [] }))

      expect(await fetchCommitteeDetail(99999)).toBeNull()
    })
  })
})
