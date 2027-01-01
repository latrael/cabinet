// How the fields of an item look in a list, by their type.
import { isDay } from '@cabinet/core/days';
import { fieldList, linkTarget, NOTE_KIND, parseProgress, type FieldValue, type Kind, type KindField } from '@cabinet/core/kinds';
import { isSourceType, type ItemSummary, type ItemType } from '@cabinet/core/types';
import { useToday } from '../lib/base.ts';
import { host, TYPE_LABEL } from '../lib/meta.ts';
import { InlineText, useLinked } from '../tasks/InlineText.tsx';
import { dueLabel } from '../tasks/TaskRow.tsx';
import { ItemChip, optionColor, Pill } from '../ui/ui.tsx';

const TYPE_ICONS: Partial<Record<ItemType, string>> = { article: 'newspaper', link: 'link', quote: 'quote', text: 'file-text', video: 'film', image: 'image', pdf: 'file-text', audio: 'headphones' };

/** What the small line over a card's name says it is: its kind, or for something saved what it was: an article, a video. */
export function sortOfThing(item: ItemSummary, kind: Kind): { icon: string; label: string } {
  if (!isSourceType(item.type) || (item.type === 'text' && kind.id === NOTE_KIND)) return { icon: kind.icon, label: kind.name };
  const label = TYPE_LABEL[item.type];
  return { icon: TYPE_ICONS[item.type] ?? kind.icon, label: label[0].toUpperCase() + label.slice(1) };
}

export const siteOf = (item: ItemSummary) => item.site ?? host(item.url);

function Links({ values }: { values: string[] }) {
  const linked = useLinked();
  return (
    <span className="kd-links">
      {values.map((v) => {
        const target = linkTarget(v);
        const item = target ? linked(target) : undefined;
        return item ? <ItemChip key={v} item={item} /> : <span key={v}>{target?.replace(/-/g, ' ') ?? v}</span>;
      })}
    </span>
  );
}

export function Progress({ value }: { value: FieldValue | undefined }) {
  const p = parseProgress(value);
  if (!p) return <>{fieldList(value).join(', ')}</>;
  return (
    <span className="kd-progress">
      <i aria-hidden style={{ '--part': p[0] / p[1] } as React.CSSProperties} />
      {p[0]} of {p[1]}
    </span>
  );
}

function When({ value }: { value: string }) {
  const now = useToday();
  return <>{isDay(value) || /^\d{4}-(0[1-9]|1[0-2])$/.test(value) ? dueLabel(value, now) : value}</>;
}

/** A field's value the way its type looks: a pill, a date in words, links, a bar. */
export function FieldText({ field, value }: { field: KindField; value: FieldValue | undefined }) {
  const list = fieldList(value);
  if (!list.length) return null;
  switch (field.type) {
    case 'select':
      return list.map((v) => <Pill key={v} name={v} color={optionColor(field, v)} size="sm" />);
    case 'date':
      return <When value={list[0].slice(0, 10)} />;
    case 'progress':
      return <Progress value={value} />;
    case 'items':
      return <Links values={list} />;
    case 'url':
      return (
        <a className="kd-url" href={/^https?:/i.test(list[0]) ? list[0] : undefined} target="_blank" rel="noopener noreferrer">
          {host(list[0]) ?? list[0]}
        </a>
      );
    default:
      // Written as text, but it is a link all the same.
      return list.some(linkTarget) ? <Links values={list} /> : typeof value === 'boolean' ? value ? 'Yes' : 'No' : <InlineText text={list.join(', ')} />;
  }
}
