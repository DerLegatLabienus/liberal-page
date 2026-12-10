import { describe, it, expect, vi, afterEach } from 'vitest'
import { render } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { useScrollToHash } from '@/hooks/useScrollToHash'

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
