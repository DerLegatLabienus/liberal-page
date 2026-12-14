import { render, screen, act, fireEvent } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import ChapterPdfLink from '@/components/constitution/ChapterPdfLink'
import ConstitutionIframe from '@/components/constitution/ConstitutionIframe'
import ErrorBoundary from '@/components/ErrorBoundary'
import { MemoryRouter } from 'react-router-dom'
import HeroSection from '@/components/sections/HeroSection'
import { FallbackTextarea } from '@/components/admin/HtmlCodeEditor'
import { Skeleton } from '@/components/ui/skeleton'
import PageSkeleton from '@/components/PageSkeleton'
import BackToHome from '@/components/BackToHome'
import TranslationDisclaimer from '@/components/constitution/TranslationDisclaimer'
import { ToastProvider } from '@/contexts/ToastContext'
import { useToast } from '@/hooks/useToast'

describe('ChapterPdfLink', () => {
  describe('ChapterPdfLink', () => {
    it('links to the hosted PDF at the chapter page', () => {
      render(<ChapterPdfLink page={17} lang="he" />)
      const link = screen.getByRole('link')
      expect(link.getAttribute('href')).toContain('constitution.pdf#page=17')
      expect(link).toHaveAttribute('target', '_blank')
    })

    it('shows a Hebrew-only note when lang is en', () => {
      render(<ChapterPdfLink page={3} lang="en" />)
      expect(screen.getByText(/Hebrew/i)).toBeInTheDocument()
    })
  })
})

describe('ConstitutionIframe', () => {
  describe('ConstitutionIframe', () => {
    it('builds the iframe src for the given language', () => {
      const { rerender } = render(<ConstitutionIframe lang="he" />)
      expect(screen.getByTitle(/organizational structure/i).getAttribute('src')).toMatch(/he\.html$/)
      rerender(<ConstitutionIframe lang="en" />)
      expect(screen.getByTitle(/organizational structure/i).getAttribute('src')).toMatch(/en\.html$/)
    })

    it('sizes to the height posted by the embedded page', () => {
      render(<ConstitutionIframe lang="he" />)
      act(() => {
        window.dispatchEvent(
          new MessageEvent('message', {
            data: { type: 'constitution-height', height: 1234 },
            origin: window.location.origin,
          }),
        )
      })
      expect(screen.getByTitle(/organizational structure/i)).toHaveStyle({ height: '1234px' })
    })
  })
})

describe('ErrorBoundary', () => {
  function Boom(): never { throw new Error('boom') }

  describe('ErrorBoundary', () => {
    it('renders children when nothing throws', () => {
      render(<ErrorBoundary><div>safe content</div></ErrorBoundary>)
      expect(screen.getByText('safe content')).toBeInTheDocument()
    })

    it('renders a recoverable fallback when a child throws', () => {
      const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
      render(<ErrorBoundary><Boom /></ErrorBoundary>)
      expect(screen.getByText('אירעה שגיאה בלתי צפויה')).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'רענון הדף' })).toBeInTheDocument()
      spy.mockRestore()
    })
  })
})

describe('HeroSection', () => {
  describe('HeroSection', () => {
    it('leads with join and keeps constitution as a secondary link, with no tracker CTA', () => {
      render(
        <MemoryRouter>
          <HeroSection />
        </MemoryRouter>,
      )

      expect(screen.getByRole('link', { name: /הצטרפו לליברלים בליכוד/ })).toHaveAttribute('href', '#join')
      expect(screen.getByRole('link', { name: /חוקת הליכוד/ })).toHaveAttribute('href', '/constitution')
      // The tracker CTA was removed from the hero (it still lives in the header).
      expect(screen.queryByRole('button', { name: /מעקב כנסת/ })).not.toBeInTheDocument()
    })
  })
})

describe('HtmlCodeEditor', () => {
  describe('HtmlCodeEditor / FallbackTextarea', () => {
    it('renders the value and forwards placeholder, aria-label, and edits', () => {
      const onChange = vi.fn()
      render(<FallbackTextarea value="<p>hi</p>" onChange={onChange} placeholder="<p>ph</p>" ariaLabel="Body HTML" />)
      const ta = screen.getByLabelText('Body HTML')
      expect(ta).toHaveValue('<p>hi</p>')
      expect(ta).toHaveAttribute('placeholder', '<p>ph</p>')
      fireEvent.change(ta, { target: { value: '<p>new</p>' } })
      expect(onChange).toHaveBeenCalledWith('<p>new</p>')
    })
  })
})

describe('PageState', () => {
  describe('loading + access primitives', () => {
    it('Skeleton is a decorative pulsing block', () => {
      const { container } = render(<Skeleton className="h-4 w-10" />)
      const el = container.firstElementChild!
      expect(el).toHaveAttribute('aria-hidden')
      expect(el.className).toMatch(/animate-pulse/)
    })

    it('PageSkeleton announces loading to screen readers', () => {
      render(<PageSkeleton />)
      expect(screen.getByRole('status')).toBeInTheDocument()
    })

    it('BackToHome links to / with a default and a custom label', () => {
      const { rerender } = render(<MemoryRouter><BackToHome /></MemoryRouter>)
      expect(screen.getByRole('link', { name: /back to home/i })).toHaveAttribute('href', '/')

      rerender(<MemoryRouter><BackToHome label="חזרה לדף הבית" /></MemoryRouter>)
      expect(screen.getByRole('link', { name: 'חזרה לדף הבית' })).toHaveAttribute('href', '/')
    })
  })
})

describe('TranslationDisclaimer', () => {
  describe('TranslationDisclaimer', () => {
    it('renders the unofficial-translation warning text', () => {
      render(<TranslationDisclaimer />)
      expect(screen.getByRole('note')).toHaveTextContent(/unofficial translation/i)
      expect(screen.getByRole('note')).toHaveTextContent(/Hebrew/i)
    })
  })
})

describe('ToastContext', () => {
  function Trigger() {
    const { toast } = useToast()
    return <button onClick={() => toast('nope, not invited', 'error')}>go</button>
  }

  describe('ToastProvider', () => {
    beforeEach(() => vi.useFakeTimers())
    afterEach(() => vi.useRealTimers())

    it('shows a toast message with alert role, then auto-dismisses', () => {
      render(<ToastProvider><Trigger /></ToastProvider>)
      expect(screen.queryByRole('alert')).toBeNull()

      act(() => { screen.getByText('go').click() })
      const alert = screen.getByRole('alert')
      expect(alert).toHaveTextContent('nope, not invited')
      expect(alert.style.background).toBe('#dc2626') // error red

      act(() => { vi.advanceTimersByTime(5000) })
      expect(screen.queryByRole('alert')).toBeNull()
    })
  })
})
