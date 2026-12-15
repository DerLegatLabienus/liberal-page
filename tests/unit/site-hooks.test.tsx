import { describe, it, expect, vi, afterEach } from 'vitest'
import { IMAGE_FALLBACK, onImageError } from '@/lib/image-fallback'
import { renderHook, render } from '@testing-library/react'
import { useDirection } from '@/hooks/useDirection'
import { useToast, useToastOptional } from '@/hooks/useToast'
import { MemoryRouter } from 'react-router-dom'
import { useScrollToHash } from '@/hooks/useScrollToHash'

describe('image-fallback', () => {
  describe('image-fallback', () => {
    it('IMAGE_FALLBACK is an inline SVG data URI', () => {
      expect(IMAGE_FALLBACK.startsWith('data:image/svg+xml,')).toBe(true)
    })

    it('onImageError swaps the src to the fallback and clears the handler (no loop)', () => {
      const img = { src: 'https://broken/x.png', onerror: vi.fn() } as unknown as HTMLImageElement
      onImageError({ currentTarget: img } as unknown as React.SyntheticEvent<HTMLImageElement>)
      expect(img.src).toBe(IMAGE_FALLBACK)
      expect(img.onerror).toBeNull()
    })
  })
})

describe('useDirection', () => {
  describe('useDirection', () => {
    afterEach(() => {
      document.documentElement.removeAttribute('dir')
    })

    it('returns rtl when document dir is rtl', () => {
      document.documentElement.setAttribute('dir', 'rtl')
      const { result } = renderHook(() => useDirection())
      expect(result.current).toBe('rtl')
    })

    it('returns ltr when document dir is ltr', () => {
      document.documentElement.setAttribute('dir', 'ltr')
      const { result } = renderHook(() => useDirection())
      expect(result.current).toBe('ltr')
    })

    it('defaults to rtl when no dir attribute is set', () => {
      const { result } = renderHook(() => useDirection())
      expect(result.current).toBe('rtl')
    })
  })
})

describe('useToast', () => {
  describe('useToast / useToastOptional', () => {
    afterEach(() => vi.restoreAllMocks())

    it('useToast throws outside a provider', () => {
      vi.spyOn(console, 'error').mockImplementation(() => {})
      expect(() => renderHook(() => useToast())).toThrow('useToast must be used within ToastProvider')
    })

    it('useToastOptional returns null outside a provider', () => {
      const { result } = renderHook(() => useToastOptional())
      expect(result.current).toBeNull()
    })
  })
})

describe('useScrollToHash', () => {
  function Page() {
    useScrollToHash()
    return <section id="join">join</section>
  }

  describe('useScrollToHash', () => {
    afterEach(() => vi.restoreAllMocks())

    it('scrolls to the element named by the URL hash once the page has rendered', () => {
      const spy = vi.fn()
      Element.prototype.scrollIntoView = spy
      render(
        <MemoryRouter initialEntries={['/#join']}>
          <Page />
        </MemoryRouter>,
      )
      expect(spy).toHaveBeenCalled()
      expect((spy.mock.contexts[0] as Element).id).toBe('join')
    })

    it('does nothing without a hash, or when no element matches', () => {
      const spy = vi.fn()
      Element.prototype.scrollIntoView = spy
      render(
        <MemoryRouter initialEntries={['/']}>
          <Page />
        </MemoryRouter>,
      )
      render(
        <MemoryRouter initialEntries={['/#nope']}>
          <Page />
        </MemoryRouter>,
      )
      expect(spy).not.toHaveBeenCalled()
    })
  })
})
