import { useQuery, useQueryClient } from '@tanstack/react-query';
import { answerFind, findsQuery } from '../lib/base.ts';
import { Mention } from '../ui/ui.tsx';
import './found.css';

export const useFinds = () => (useQuery(findsQuery).data ?? []).filter((f) => f.status === 'new');

/** What was found for you, each with the two things you can do about it. On Home, behind the bell and beside. */
export function FoundList({ onGo }: { onGo?: () => void }) {
  const qc = useQueryClient();
  const finds = useFinds();
  if (!finds.length) return <p className="fo-none">Nothing waiting. New ones arrive overnight.</p>;
  return (
    <ul className="fo-list">
      {finds.map((f) => (
        <li key={f.id}>
          <p>{f.text}</p>
          {f.items.map((i) => (
            <Mention key={i.id} item={i} onGo={onGo} />
          ))}
          <div className="fo-acts">
            <button type="button" onClick={() => void answerFind(qc, f, 'kept')}>
              {f.type === 'link' && f.items.length > 1 ? 'Link them' : 'Keep'}
            </button>
            <button type="button" onClick={() => void answerFind(qc, f, 'dismissed')}>
              Dismiss
            </button>
            {f.by.startsWith('agent:') && <span>from {f.by.slice('agent:'.length)}</span>}
          </div>
        </li>
      ))}
    </ul>
  );
}
