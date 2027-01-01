import { useSearch } from '@tanstack/react-router';

/** `/find?q=`: a search kept as a page, so it can be pinned. */
export function FindPage() {
  const { q } = useSearch({ from: '/find' });
  return (
    <div className="sh-scroll" data-scroll-restoration-id="find">
      <div className="sh-page">
        <h1 className="page-title">{q}</h1>
      </div>
    </div>
  );
}
