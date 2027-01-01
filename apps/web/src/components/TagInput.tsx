import { useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Tag as TagIcon, X } from 'lucide-react';
import { api } from '../lib/api.ts';
import { Tag } from '../ui/ui.tsx';
import './tags.css';

const norm = (t: string) => t.trim().replace(/^#/, '').toLowerCase().replace(/\s+/g, '-');

interface TagsProps {
  value: string[];
  onChange: (v: string[]) => void;
}

/** What is being typed, and the tags that are in use already and could be meant. */
function useTagDraft({ value, onChange }: TagsProps) {
  const [draft, setDraft] = useState('');
  const tags = useQuery({ queryKey: ['tags'], queryFn: () => api<{ tags: Array<{ tag: string; count: number }> }>('/api/tags'), staleTime: 30_000 });
  const add = (t: string) => {
    const n = norm(t);
    if (n && !value.includes(n)) onChange([...value, n]);
    setDraft('');
  };
  const q = norm(draft);
  return {
    draft,
    add,
    found: (tags.data?.tags ?? []).filter((t) => !value.includes(t.tag) && (!q || t.tag.includes(q))).slice(0, 6),
    /** A comma or a space ends a tag. */
    type: (v: string) => (/[,\s]$/.test(v) && v.trim() ? add(v.slice(0, -1)) : setDraft(v)),
  };
}

function Found({ found, add }: { found: Array<{ tag: string; count: number }>; add: (tag: string) => void }) {
  if (!found.length) return null;
  return (
    <div className="tg-found">
      {found.map((s) => (
        <button key={s.tag} type="button" className="ui-menu-item" onMouseDown={(e) => e.preventDefault()} onClick={() => add(s.tag)}>
          {s.tag}
          <small>{s.count}</small>
        </button>
      ))}
    </div>
  );
}

/** Tags in a field of a form. */
export function TagInput({ value, onChange, placeholder = 'Add a tag' }: TagsProps & { placeholder?: string }) {
  const [focus, setFocus] = useState(false);
  const { draft, add, found, type } = useTagDraft({ value, onChange });
  return (
    <div className="relative">
      <div className="field flex min-h-[36px] flex-wrap items-center gap-1 !py-1">
        {value.map((t) => (
          <span key={t} className="tg-tag">
            <Tag tag={t} plain />
            <button type="button" aria-label={`Remove ${t}`} onClick={() => onChange(value.filter((x) => x !== t))}>
              <X aria-hidden />
            </button>
          </span>
        ))}
        <input
          className="min-w-[80px] flex-1 bg-transparent text-[14px] focus:outline-none"
          value={draft}
          placeholder={value.length ? '' : placeholder}
          aria-label="Tags"
          data-no-submit=""
          onFocus={() => setFocus(true)}
          onBlur={() => setTimeout(() => setFocus(false), 150)}
          onChange={(e) => type(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && draft.trim()) {
              e.preventDefault();
              e.stopPropagation();
              add(draft);
            } else if (e.key === 'Backspace' && !draft && value.length) onChange(value.slice(0, -1));
          }}
        />
      </div>
      {focus && <Found found={found} add={add} />}
    </div>
  );
}

/** Tags under a title: each opens everything that has it. The button at the end adds one. */
export function TagLine({ value, onChange }: TagsProps) {
  const [adding, setAdding] = useState(false);
  const dropped = useRef(false);
  const { draft, add, found, type } = useTagDraft({ value, onChange });
  return (
    <div className="tg-line" role="group" aria-label="Tags">
      {value.map((t) => (
        <span key={t} className="tg-tag">
          <Tag tag={t} />
          <button type="button" aria-label={`Remove ${t}`} title={`Remove ${t}`} onClick={() => onChange(value.filter((x) => x !== t))}>
            <X aria-hidden />
          </button>
        </span>
      ))}
      {adding ? (
        <span className="tg-adding">
          <input
            autoFocus
            value={draft}
            placeholder="Tag"
            aria-label="Add a tag"
            onChange={(e) => type(e.target.value)}
            onBlur={() => {
              if (!dropped.current) add(draft);
              dropped.current = false;
              setAdding(false);
            }}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return;
              if (e.key === 'Enter') {
                e.preventDefault();
                if (draft.trim()) add(draft);
                else setAdding(false);
              } else if (e.key === 'Escape') {
                dropped.current = true;
                type('');
                e.currentTarget.blur();
              } else if (e.key === 'Backspace' && !draft && value.length) onChange(value.slice(0, -1));
            }}
          />
          <Found found={found} add={add} />
        </span>
      ) : (
        <button type="button" className="tg-add" onClick={() => setAdding(true)} aria-label="Add a tag" title="Add a tag">
          <TagIcon strokeWidth={1.8} aria-hidden />
          {!value.length && 'Add a tag'}
        </button>
      )}
    </div>
  );
}
