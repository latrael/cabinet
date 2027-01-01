import { useId } from 'react';
import type { How } from '../lib/go.tsx';
import { Field } from './Field.tsx';
import { Results } from './Results.tsx';
import { useOpenRow, useSearch } from './search.ts';
import { NOTHING, type Typed } from './typed.ts';
import './find.css';

/** What was typed stays while the panel shows something else. */
let kept: Typed = NOTHING;

/** Search next to the page. `how`: where what is picked opens; the main sheet when left out, and then the panel stays. */
export function SearchPanel({ how }: { how?: How }) {
  const list = useId();
  const pages = how === 'beside';
  const openRow = useOpenRow();
  const search = useSearch({
    initial: () => (pages ? NOTHING : kept),
    only: pages,
    onOpen: openRow,
    onTyped: (t) => {
      if (!pages) kept = t;
    },
  });
  return (
    <div className="fd-panel">
      <Field search={search} list={list} how={how} label={pages ? 'Which page?' : 'Search'} placeholder={pages ? 'Which page?' : 'Search everything'} />
      <Results search={search} id={list} how={how} />
    </div>
  );
}
