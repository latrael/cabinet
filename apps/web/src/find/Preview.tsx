import { useQuery } from '@tanstack/react-query';
import { findMarks, plainLine } from '@cabinet/core/find';
import { fieldList, linkTarget } from '@cabinet/core/kinds';
import type { ItemSummary } from '@cabinet/core/types';
import { CanvasTilePreview } from '../canvas/CanvasTilePreview.tsx';
import { api, type ItemDetail } from '../lib/api.ts';
import { useKinds, useToday } from '../lib/base.ts';
import { itemInfo } from '../lib/go.tsx';
import { host } from '../lib/meta.ts';
import { dueLabel } from '../tasks/TaskRow.tsx';
import { ItemChip, KindPill, Picture, Pill, Tag, Tile } from '../ui/ui.tsx';
import { Marked } from './Results.tsx';
import type { Row } from './rows.ts';
import '../canvas/canvases-list.css';

/** The first part of a text, or the part around the words when those come later. */
export function paragraphs(body: string, words: readonly string[], titleOf: (slug: string) => string | undefined = () => undefined, most = 1500): string[] {
  const all = body
    .slice(0, 60_000)
    .replace(/^<!--.*?-->$/gms, '')
    .split(/\n[\s>]*\n|\n(?=[\s>]*(?:[-*+]|\d+\.|#{1,6})\s)|(?<=^[ \t]*>[ \t]*\[!.*)\n/m)
    .map((p) => plainLine(p, titleOf))
    .filter(Boolean);
  const at = all.findIndex((p) => findMarks(p, words).length > 0);
  const before = all.slice(0, at).reduce((n, p) => n + p.length, 0);
  const from = at > 0 && before > 500 ? at : 0;
  const out: string[] = [];
  let length = 0;
  for (const p of all.slice(from)) {
    if (length > most) break;
    out.push(p.length > 900 ? `${p.slice(0, 900).trimEnd()}…` : p);
    length += p.length;
  }
  return from ? [`…${out[0]}`, ...out.slice(1)] : out;
}

function ItemPreview({ item, line, words, onGo }: { item: ItemSummary; line?: string; words: readonly string[]; onGo: () => void }) {
  const kinds = useKinds();
  const now = useToday();
  const info = itemInfo(item, kinds);
  // Without `open`: looking at it here isn't opening it.
  const detail = useQuery({ queryKey: ['find-preview', item.id] as const, queryFn: () => api<ItemDetail>(`/api/items/${encodeURIComponent(item.id)}`), staleTime: 30_000 }).data;
  const linked = [...(detail?.outgoing ?? []), ...(detail?.backlinks ?? [])].flatMap((l) => (l.item && l.item.id !== item.id ? [l.item] : []));
  const near = linked.filter((i, n) => linked.findIndex((x) => x.id === i.id) === n).slice(0, 4);
  const titleOf = (slug: string) => linked.find((i) => i.slug === slug || i.id === slug)?.title;
  const stages = fieldList(item.fields?.[info.kind?.groupBy ?? 'stage']);
  const group = info.kind?.fields.find((f) => f.id === info.kind?.groupBy);
  const fields = (info.kind?.fields ?? []).flatMap((f) => {
    const values = f.id === group?.id ? [] : fieldList(item.fields?.[f.id]);
    if (!values.length) return [];
    const say = (v: string) => {
      const target = linkTarget(v);
      if (target) return titleOf(target) ?? target;
      return f.type === 'date' ? dueLabel(v.slice(0, 10), now) : f.type === 'url' ? (host(v) ?? v) : v;
    };
    return [{ id: f.id, label: f.label, text: values.map(say).join(', ') }];
  });
  const text = detail ? paragraphs(detail.item.body ?? '', words, titleOf) : line ? [line] : [];
  return (
    <>
      {info.cover && <Picture key={info.cover} src={info.cover} w={720} className="fd-cover" />}
      <div className="fd-about">
        <div className="fd-labels">
          {info.kind && <KindPill kind={info.kind} />}
          {stages.map((s) => (
            <Pill key={s} name={s} color={group?.options?.find((o) => o.name.toLowerCase() === s.toLowerCase())?.color} />
          ))}
        </div>
        <h2>
          <Marked text={info.title} words={words} inside />
        </h2>
        {(item.site || item.url) && <p className="fd-site">{item.site ?? host(item.url)}</p>}
        {item.tags.length > 0 && (
          <div className="fd-labels">
            {item.tags.slice(0, 6).map((t) => (
              <Tag key={t} tag={t} plain />
            ))}
          </div>
        )}
        {fields.length > 0 && (
          <dl>
            {fields.map((f) => (
              <div key={f.id}>
                <dt>{f.label}</dt>
                <dd>
                  <Marked text={f.text} words={words} />
                </dd>
              </div>
            ))}
          </dl>
        )}
        <div className="fd-text">
          {text.map((p, i) => (
            <p key={i}>
              <Marked text={p} words={words} />
            </p>
          ))}
        </div>
        {near.length > 0 && (
          <div className="fd-labels fd-near">
            {near.map((i) => (
              <ItemChip key={i.id} item={i} onGo={onGo} />
            ))}
          </div>
        )}
      </div>
    </>
  );
}

/** The line that is chosen, up close. */
export function Preview({ row, words, onGo }: { row: Row | undefined; words: readonly string[]; onGo: () => void }) {
  if (!row) return <div className="fd-preview" />;
  const Sign = row.sign;
  return (
    <div className="fd-preview" aria-live="off" data-testid="find-preview">
      {row.item ? (
        <ItemPreview key={row.item.id} item={row.item} line={row.line} words={words} onGo={onGo} />
      ) : (
        <div className="fd-about">
          {row.canvas && <CanvasTilePreview preview={row.canvas.preview} />}
          <div className="fd-plain">
            {!row.canvas &&
              (Sign ? (
                <span className="ui-tile c-gray" data-size="lg" aria-hidden>
                  <Sign strokeWidth={1.8} />
                </span>
              ) : (
                <Tile icon={row.face.icon} color={row.face.color} size="lg" />
              ))}
            <h2>{row.title}</h2>
          </div>
          {row.canvas ? <p className="fd-site">{row.line}, last changed {row.date}</p> : row.about && <p className="fd-site">{row.about}</p>}
        </div>
      )}
    </div>
  );
}
