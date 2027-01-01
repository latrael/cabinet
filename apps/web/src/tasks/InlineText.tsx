import { useEffect, useReducer, type ReactNode } from 'react';
import type { ItemSummary } from '@cabinet/core/types';
import { linkResolver } from '../editor/resolver.ts';
import { itemInfo, RefLink } from '../lib/go.tsx';
import { useKinds } from '../lib/base.ts';

/** Looks up what `[[links]]` point at. Undefined while it is asked, and for what isn't there. */
export function useLinked(): (target: string) => ItemSummary | undefined {
  const [, again] = useReducer((n: number) => n + 1, 0);
  useEffect(() => linkResolver.subscribe(again), []);
  return (target) => {
    const to = linkResolver.get(target);
    return to?.kind === 'item' ? to.item : undefined;
  };
}

/** `[[slug|label]]`, `[label](https://…)`, `**bold**`, `` `code` `` and `*italic*`, in that order. */
const MARKS = /\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|([^\]]+))?\]\]|\[([^\]]+)\]\((https?:[^)\s]+)\)|\*\*(.+?)\*\*|`([^`]+)`|(?<![\w*])[*_](\S(?:.*?\S)?)[*_](?![\w*])/g;

function Link({ target, label, plain }: { target: string; label?: string; plain?: boolean }) {
  const item = useLinked()(target);
  const kinds = useKinds();
  const info = item && itemInfo(item, kinds);
  const name = label ?? info?.title ?? target.slice(target.lastIndexOf('/') + 1).replace(/-/g, ' ');
  if (!info || plain) return <>{name}</>;
  return (
    <RefLink to={info.ref} item={item} className="tk-link">
      {name}
    </RefLink>
  );
}

/** One line of Markdown, such as a task, with its links and marks but without the signs. `plain`: links are only words, inside something that is a link already. */
export function InlineText({ text, plain }: { text: string; plain?: boolean }) {
  if (!/[[*_`]/.test(text)) return <>{text}</>;
  const out: ReactNode[] = [];
  let at = 0;
  for (const m of text.matchAll(MARKS)) {
    const [all, target, label, name, url, bold, code, italic] = m;
    if (m.index > at) out.push(text.slice(at, m.index));
    at = m.index + all.length;
    if (target) out.push(<Link key={at} target={target.trim()} label={label} plain={plain} />);
    else if (url)
      out.push(
        plain ? (
          name
        ) : (
          <a key={at} className="tk-link" href={url} target="_blank" rel="noopener noreferrer">
            {name}
          </a>
        ),
      );
    else if (bold) out.push(<b key={at}>{bold}</b>);
    else if (code) out.push(<code key={at}>{code}</code>);
    else out.push(<em key={at}>{italic}</em>);
  }
  out.push(text.slice(at));
  return <>{out}</>;
}
