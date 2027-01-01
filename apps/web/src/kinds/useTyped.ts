import { useEffect, useRef, useState } from 'react';

/** What is typed in the list's field. The address follows a moment later, and the field follows the address when that changes by itself. */
export function useTyped(inAddress: string, save: (q: string) => void) {
  const [typed, setTyped] = useState(inAddress);
  const [seen, setSeen] = useState(inAddress);
  const sent = useRef(inAddress);
  if (seen !== inAddress) {
    setSeen(inAddress);
    if (sent.current !== inAddress) setTyped(inAddress);
  }
  useEffect(() => {
    if (typed === inAddress) return;
    const t = setTimeout(() => {
      sent.current = typed;
      save(typed);
    }, 250);
    return () => clearTimeout(t);
  }, [inAddress, save, typed]);
  return [typed, setTyped] as const;
}
