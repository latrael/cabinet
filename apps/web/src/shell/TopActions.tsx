import { useEffect, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

/** A page's own buttons, shown at the end of the top bar. */
export function TopActions({ children }: { children: ReactNode }) {
  const [el, setEl] = useState<HTMLElement | null>(null);
  useEffect(() => setEl(document.getElementById('top-actions')), []);
  return el && createPortal(children, el);
}
