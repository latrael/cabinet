import { useEffect, useState, type RefObject } from 'react';

/**
 * Up to this width of the sheet, the library drawer and the panels lie over the canvas instead of
 * beside it. The css says the same: `@container sheet (max-width: 700px)`.
 */
const NARROW = 700;

const pageOf = (el: Element | null) => el?.closest('.cv-shell') ?? el?.closest('.cv-root') ?? null;

export function isNarrow(el: Element | null): boolean {
  const page = pageOf(el);
  return !!page && page.clientWidth > 0 && page.clientWidth <= NARROW;
}

/** `isNarrow`, kept up to date. */
export function useNarrow(ref: RefObject<Element | null>): boolean {
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    const page = pageOf(ref.current);
    if (!page) return;
    const check = () => setNarrow(isNarrow(page));
    check();
    const ro = new ResizeObserver(check);
    ro.observe(page);
    return () => ro.disconnect();
  }, [ref]);
  return narrow;
}
