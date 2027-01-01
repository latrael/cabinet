import { useEffect, useState, type RefObject } from 'react';
import { useToday } from '../lib/base.ts';

/** The cursor is somewhere you type: letters and arrows belong to it. */
export function isTyping(el: Element | null = document.activeElement): boolean {
  return el instanceof HTMLElement && (el.isContentEditable || el.matches('input, textarea, select') || !!el.closest('.cm-editor'));
}

/**
 * Today, except that after midnight the day you are writing in `box` stays until the cursor leaves it, so a
 * sentence begun on Thursday ends up in Thursday's note.
 */
export function useWritingToday(box: RefObject<HTMLElement | null>): { day: string; leave: () => void } {
  const now = useToday();
  const [day, setDay] = useState(now);
  useEffect(() => {
    if (day === now) return;
    const writing = () => isTyping() && !!box.current?.contains(document.activeElement);
    if (!writing()) return setDay(now);
    // Another window in front is not leaving. The next element has the focus only after this event.
    const left = () => void setTimeout(() => document.hasFocus() && !writing() && setDay(now));
    document.addEventListener('focusout', left);
    return () => document.removeEventListener('focusout', left);
  }, [box, day, now]);
  return { day, leave: () => setDay(now) };
}
