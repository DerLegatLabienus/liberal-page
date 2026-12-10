import { useEffect } from 'react'
import { useLocation } from 'react-router-dom'

/**
 * Scroll to the element named by the URL hash (e.g. `/#join`) after the page renders.
 *
 * The browser's own fragment scroll runs before React has committed the page, so on a
 * cold load of `/#join` there is no `#join` yet and it stays at the top. This redoes the
 * scroll once the section exists, and once more on `load` if images were still arriving
 * (they change the height of the sections above and would leave the scroll short).
 */
export function useScrollToHash() {
  const { hash } = useLocation()

  useEffect(() => {
    if (!hash) return
    const id = decodeURIComponent(hash.slice(1))
    const scroll = () => document.getElementById(id)?.scrollIntoView()

    scroll()
    if (document.readyState === 'complete') return
    window.addEventListener('load', scroll, { once: true })
    return () => window.removeEventListener('load', scroll)
  }, [hash])
}
