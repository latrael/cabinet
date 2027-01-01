import type { Ref } from '@cabinet/core/layout';
import { useRef1 } from '../lib/go.tsx';

/** A page beside the one in the main sheet. */
export function PagePanel({ page }: { page: Ref }) {
  return <h3 className="font-serif text-[22px] font-semibold">{useRef1(page).title}</h3>;
}
