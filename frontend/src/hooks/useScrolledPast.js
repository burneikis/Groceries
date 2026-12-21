import { useEffect, useState } from 'react'

/**
 * True once the window has scrolled further than `offset` pixels.
 * @param {number} offset
 * @returns {boolean}
 */
export default function useScrolledPast(offset) {
  const [past, setPast] = useState(() => typeof window !== 'undefined' && window.scrollY > offset)

  useEffect(() => {
    const onScroll = () => setPast(window.scrollY > offset)
    onScroll()
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [offset])

  return past
}
