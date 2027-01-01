import type { How } from '../lib/go.tsx';

/** Search next to the page. `how`: where what is picked opens; the main sheet when left out. */
export function SearchPanel({ how }: { how?: How }) {
  return <input className="field" aria-label="Search" placeholder={how === 'beside' ? 'Which page?' : 'Search everything'} />;
}
